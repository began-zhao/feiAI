import { and, canvases, eq, getDb, inArray, sql, tasks, users, voiceEvents, voiceGrants } from "@feiai/db";
import { decryptSecret, encryptSecret } from "./secrets";
import { speechConfig } from "./speech";
import sharp from "sharp";
import { bounded, inspectWav, speechEndpoint, type SpeechChannel } from "./providers/speech";
import { failTask, type DbTx } from "./tasks";

export async function protectMaterials(file: File, doc: File) {
  const audio = Buffer.from(await file.arrayBuffer());
  const wav = inspectWav(audio);
  if (wav.durationMs < 10000 || wav.durationMs > 20000) throw Error();
  const input = sharp(Buffer.from(await doc.arrayBuffer()), { limitInputPixels: 16000000 });
  if (!["jpeg", "png"].includes((await input.metadata()).format)) throw Error();
  const image = await input
    .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer();
  return { sample: encryptSecret(audio.toString("base64")), proof: encryptSecret(image.toString("base64")) };
}

type Actor = { id: string; role: string };
type Scope = { voice: string; brand?: string; purpose?: string };
export const grantId = (voice: string) => /^managed:([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(voice)?.[1];

export async function availableVoices(user: string, canvas: string, channel: SpeechChannel & { endpoint: string }) {
  return getDb()
    .select({
      id: voiceGrants.id,
      name: voiceGrants.name,
      brand: voiceGrants.brand,
      purpose: voiceGrants.purpose,
      expires: voiceGrants.expires,
      kind: voiceGrants.kind,
    })
    .from(voiceGrants)
    .where(
      and(
        eq(voiceGrants.owner, user),
        eq(voiceGrants.status, "可用"),
        eq(voiceGrants.endpoint, channel.endpoint),
        eq(voiceGrants.model, channel.model),
        sql`${voiceGrants.expires} > now() and (${voiceGrants.kind} = '设计' or ${voiceGrants.canvas} = ${canvas})`,
      ),
    );
}

export async function authorizedVoice(
  tx: DbTx,
  ch: SpeechChannel & { endpoint: string },
  user: string,
  canvas: string | null,
  scope: Scope,
  taskId?: string,
) {
  const id = grantId(scope.voice);
  if (!id || !canvas) return;
  const [v] = await tx
    .select({ brand: voiceGrants.brand, purpose: voiceGrants.purpose, remote: voiceGrants.remote })
    .from(voiceGrants)
    .innerJoin(users, eq(users.id, voiceGrants.owner))
    .innerJoin(canvases, and(eq(canvases.userId, users.id), eq(canvases.id, canvas)))
    .where(
      and(
        eq(voiceGrants.id, id),
        eq(voiceGrants.owner, user),
        eq(users.disabled, false),
        eq(voiceGrants.status, "可用"),
        eq(voiceGrants.model, ch.model),
        eq(voiceGrants.endpoint, ch.endpoint),
        sql`${voiceGrants.expires} > now() and (${voiceGrants.kind} = '设计' or ${voiceGrants.canvas} = ${canvas})`,
      ),
    )
    .for("share", { of: voiceGrants });
  if (!v?.remote || v.brand !== scope.brand || v.purpose !== scope.purpose) return;
  const remote = decryptSecret(v.remote);
  if (!remote) return;
  if (taskId) await tx.insert(voiceEvents).values({ grant: id, actor: user, action: "调用配音", task: taskId });
  return remote;
}

export async function changeGrant(me: Actor, id: string, action: "通过" | "驳回" | "撤回" | "停用" | "重试清理") {
  const updated = await getDb().transaction(async (tx) => {
    const [v] = await tx.select().from(voiceGrants).where(eq(voiceGrants.id, id)).for("update");
    if (!v || (action === "撤回" ? v.owner !== me.id : me.role !== "admin")) return false;
    const review = action === "通过" || action === "驳回";
    if (review && (v.status !== "待审核" || v.owner === me.id || v.expires <= new Date())) return false;
    if (
      action === "重试清理"
        ? v.status !== "清理失败" || !v.remote
        : ["已清理", "驳回", "待清理", "清理失败", "创建异常"].includes(v.status)
    )
      return false;
    const approve = action === "通过";
    const status = approve ? "待创建" : action === "驳回" ? "驳回" : v.remote || v.status === "创建中" ? "待清理" : "已清理";
    await tx
      .update(voiceGrants)
      .set({
        status,
        nextCheck: v.status === "创建中" ? v.nextCheck : new Date(),
        ...(!approve && { sample: null, proof: null, prompt: null }),
      })
      .where(eq(voiceGrants.id, id));
    await tx
      .insert(voiceEvents)
      .values({
        grant: id,
        actor: me.id,
        action: approve ? "审核通过" : action === "撤回" || action === "停用" ? action + "授权" : action,
      });
    return true;
  });
  if (updated && action !== "通过") await cancelQueued(id);
  return updated;
}

async function cancelQueued(id: string) {
  const queued = await getDb()
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(inArray(tasks.status, ["blocked", "queued"]), sql`${tasks.input}->'speech'->>'voice' = ${"managed:" + id}`));
  for (const job of queued) await failTask(job.id, "音色授权已失效，已退回点数", "invalid_request");
}

async function customize(ch: SpeechChannel, input: Record<string, unknown>) {
  const url = speechEndpoint(ch).replace(/SpeechSynthesizer$/, "customization");
  const res = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    headers: { Authorization: "Bearer " + ch.apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "voice-enrollment", input }),
  });
  const json = JSON.parse((await bounded(res, 6 * 1024 * 1024)).toString());
  if (json.code || !json.output) throw Error("音色服务请求失败");
  return json.output;
}

export async function processVoiceGrant() {
  const db = getDb();
  const job = await db.transaction(async (tx) => {
    const [v] = await tx
      .select()
      .from(voiceGrants)
      .where(
        sql`
      (status in ('待创建','待生效','待清理','创建中') and next_check <= now())
      or (status in ('待审核','待创建','待生效','可用') and expires <= now())`,
      )
      .orderBy(voiceGrants.nextCheck)
      .limit(1)
      .for("update", { skipLocked: true });
    if (!v) return;
    if (v.expires <= new Date() && v.status !== "待清理" && v.status !== "创建中") {
      await tx
        .update(voiceGrants)
        .set({ status: v.remote ? "待清理" : "已清理", sample: null, proof: null, prompt: null, nextCheck: new Date() })
        .where(eq(voiceGrants.id, v.id));
      await tx.insert(voiceEvents).values({ grant: v.id, action: "到期停用并清除本地材料" });
      return { expired: v.id };
    }
    if (v.status === "待生效") {
      const [recent] = await tx
        .select({ id: voiceEvents.id })
        .from(voiceEvents)
        .where(and(eq(voiceEvents.grant, v.id), sql`created_at > now() - interval '10 minutes'`))
        .limit(1);
      if (!recent) {
        await tx
          .update(voiceGrants)
          .set({ status: "待清理", proof: null, nextCheck: new Date() })
          .where(eq(voiceGrants.id, v.id));
        await tx.insert(voiceEvents).values({ grant: v.id, action: "生效超时，停止使用并申请删除" });
        return;
      }
    }
    await tx
      .update(voiceGrants)
      .set({ status: v.status === "待创建" ? "创建中" : v.status, nextCheck: new Date(Date.now() + 120000) })
      .where(eq(voiceGrants.id, v.id));
    return { v };
  });
  if (!job) return;
  if (job.expired) return cancelQueued(job.expired);
  const v = job.v!;
  const creating = v.status === "待创建";
  const deleting = v.status === "待清理";
  let remote = v.remote;
  let status: string, action: string;
  try {
    const ch = await speechConfig("定制音色");
    if (deleting && !remote) throw Error();
    if (!ch || ch.endpoint !== v.endpoint || ch.model !== v.model || v.status === "创建中") throw Error();
    if (creating) {
      const sample = v.sample && decryptSecret(v.sample);
      if (v.kind === "复刻" && !sample) throw Error();
      const out = await customize(ch, {
        action: "create_voice",
        target_model: v.model,
        prefix: "fei" + v.id.slice(0, 7),
        ...(sample
          ? { audio: "data:audio/wav;base64," + sample }
          : { voice_prompt: decryptSecret(v.prompt!), preview_text: "这是一段商品介绍的试听，欢迎选择适合品牌的声音。" }),
      });
      if (typeof out.voice_id !== "string" || !out.voice_id) throw Error();
      remote = encryptSecret(out.voice_id);
      status = "待生效";
      action = "已创建，已清除本地样本";
    } else {
      const voice_id = remote && decryptSecret(remote);
      if (!voice_id) throw Error();
      if (deleting) {
        await customize(ch, { action: "delete_voice", voice_id });
        remote = null;
        status = "已清理";
        action = "服务端音色已删除";
      } else {
        const out = await customize(ch, { action: "query_voice", voice_id });
        if (out.status === "DEPLOYING") status = "待生效";
        else if (out.status === "OK" && out.target_model === v.model) status = "可用";
        else status = "待清理";
        action = status === "可用" ? "百炼审核通过" : "百炼未通过，停止使用";
      }
    }
  } catch {
    status = deleting && remote ? "清理失败" : v.status === "待生效" ? "待生效" : "创建异常";
    action = status === "清理失败" ? "远端删除未确认，请核对原渠道后重试" : "创建未确认，请按前缀核对百炼控制台";
  }
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: voiceGrants.status })
      .from(voiceGrants)
      .where(eq(voiceGrants.id, v.id))
      .for("update");
    if (!current) return;
    // 创建期间撤回时，只保留删除所需的远端标识，不能重新激活授权。
    if (current.status !== (creating ? "创建中" : v.status)) {
      if (!creating || current.status !== "待清理") return;
      status = remote ? "待清理" : "创建异常";
      if (remote) action = "创建期间已撤回，申请删除远端音色";
    }
    await tx
      .update(voiceGrants)
      .set({
        status,
        remote,
        sample: null,
        prompt: null,
        ...(["待清理", "创建异常", "已清理"].includes(status) && { proof: null }),
        nextCheck: new Date(Date.now() + (status === "待生效" ? 15000 : 0)),
      })
      .where(eq(voiceGrants.id, v.id));
    if (v.status !== status || current.status !== status) await tx.insert(voiceEvents).values({ grant: v.id, action });
  });
}
