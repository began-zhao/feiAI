import { z } from "zod";
import { and, canvases, desc, eq, getDb, inArray, sql, users, voiceEvents, voiceGrants } from "@feiai/db";
import { changeGrant, decryptSecret, encryptSecret, protectMaterials, speechConfig } from "@feiai/core";
import { apiAdmin, apiUser } from "@/lib/session";
import { HttpError, route } from "@/lib/http";

export const GET = route(async (req: Request) => {
  const db = getDb();
  const query = new URL(req.url).searchParams;
  if (query.has("material")) {
    const admin = await apiAdmin();
    const id = z.uuid().parse(query.get("id"));
    const proof = z.enum(["proof", "sample"]).parse(query.get("material")) === "proof";
    const [v] = await db
      .select({ data: proof ? voiceGrants.proof : voiceGrants.sample })
      .from(voiceGrants)
      .where(and(eq(voiceGrants.id, id), eq(voiceGrants.status, "待审核"), sql`expires > now()`));
    const data = v?.data && decryptSecret(v.data);
    if (!data) throw new HttpError(404, "材料已清理或不可用");
    await db.insert(voiceEvents).values({ grant: id, actor: admin.id, action: proof ? "查看授权证明" : "试听审核样本" });
    return new Response(new Uint8Array(Buffer.from(data, "base64")), {
      headers: {
        "Content-Type": proof ? "image/jpeg" : "audio/wav",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const review = query.has("review");
  const me = review ? await apiAdmin() : await apiUser();
  const list = await db
    .select({
      id: voiceGrants.id,
      name: voiceGrants.name,
      kind: voiceGrants.kind,
      owner: voiceGrants.owner,
      member: users.name,
      brand: voiceGrants.brand,
      purpose: voiceGrants.purpose,
      expires: voiceGrants.expires,
      status: voiceGrants.status,
      model: voiceGrants.model,
      canvas: voiceGrants.canvas,
      created: voiceGrants.createdAt,
    })
    .from(voiceGrants)
    .innerJoin(users, eq(users.id, voiceGrants.owner))
    .where(review ? undefined : eq(voiceGrants.owner, me.id))
    .orderBy(desc(voiceGrants.createdAt));
  const events = list.length
    ? await db
        .select({
          grant: voiceEvents.grant,
          action: voiceEvents.action,
          at: voiceEvents.createdAt,
          actor: users.name,
          task: voiceEvents.task,
        })
        .from(voiceEvents)
        .leftJoin(users, eq(voiceEvents.actor, users.id))
        .where(
          inArray(
            voiceEvents.grant,
            list.map((v) => v.id),
          ),
        )
        .orderBy(desc(voiceEvents.createdAt))
    : [];
  return Response.json({ me: me.id, list, events }, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = route(async (req: Request) => {
  const me = await apiUser();
  const ch = await speechConfig("定制音色");
  if (!ch) throw new HttpError(409, "请管理员先启用百炼定制音色");
  if (Number(req.headers.get("content-length")) > 8 * 1024 * 1024) throw new HttpError(413, "申请材料过大");
  const form = await req.formData();
  const title = z.string().trim().min(1).max(60);
  const body = z
    .object({
      canvas: z.uuid(),
      name: title,
      kind: z.enum(["设计", "复刻"]),
      consent: z.literal("yes"),
      model: z.literal(ch.model),
      endpoint: z.literal(ch.endpoint),
    })
    .parse(Object.fromEntries(form));
  const db = getDb();
  const [own] = await db
    .select({ id: canvases.id })
    .from(canvases)
    .where(and(eq(canvases.id, body.canvas), eq(canvases.userId, me.id)));
  if (!own) throw new HttpError(404, "请先保存自己的画布");
  let sample: string | undefined,
    proof: string | undefined,
    prompt: string | undefined,
    brand = "",
    purpose = "商品配音";
  let expires = new Date("9999-12-31T00:00:00Z");
  if (body.kind === "复刻") {
    brand = title.parse(form.get("brand"));
    purpose = z.enum(["商品配音", "成片旁白"]).parse(form.get("purpose"));
    expires = new Date(z.iso.datetime().parse(form.get("expires")));
    if (expires <= new Date()) throw new HttpError(400, "请选择有效的授权期限");
    const file = form.get("sample"),
      doc = form.get("proof");
    if (!(file instanceof File) || file.size > 4 * 1024 * 1024 || !(doc instanceof File) || doc.size > 3 * 1024 * 1024)
      throw new HttpError(400, "请提供 4 MB 内的 WAV 录音和 3 MB 内的图片证明");
    try {
      ({ sample, proof } = await protectMaterials(file, doc));
    } catch {
      throw new HttpError(400, "请检查服务密钥和申请材料。录音需为 10–20 秒 PCM WAV，证明需为 JPG 或 PNG");
    }
  } else {
    prompt = z.string().trim().min(1).max(300).parse(form.get("prompt"));
    prompt = encryptSecret(prompt);
  }
  const created = await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, me.id)).for("update");
    const [exists] = await tx
      .select({ id: voiceGrants.id })
      .from(voiceGrants)
      .where(and(eq(voiceGrants.owner, me.id), eq(voiceGrants.name, body.name), sql`status not in ('驳回','已清理')`));
    if (exists) throw new HttpError(409, "已有同名音色，请在授权记录中查看");
    const [v] = await tx
      .insert(voiceGrants)
      .values({
        owner: me.id,
        kind: body.kind,
        name: body.name,
        canvas: body.canvas,
        brand,
        purpose,
        expires,
        sample,
        proof,
        prompt,
        model: ch.model,
        endpoint: ch.endpoint,
        status: sample ? "待审核" : "待创建",
      })
      .returning({ id: voiceGrants.id });
    await tx
      .insert(voiceEvents)
      .values({ grant: v!.id, actor: me.id, action: sample ? "提交录音及授权证明" : "提交音色设计" });
    return v;
  });
  return Response.json(created, { status: 201 });
});

export const PATCH = route(async (req: Request) => {
  const me = await apiUser();
  const { id, action } = z
    .object({ id: z.uuid(), action: z.enum(["通过", "驳回", "撤回", "停用", "重试清理"]) })
    .parse(await req.json());
  if (!(await changeGrant(me, id, action))) throw new HttpError(409, "无权执行该操作或授权状态已变更");
  return Response.json({ ok: true });
});
