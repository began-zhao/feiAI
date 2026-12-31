import { afterEach, expect, it, vi } from "vitest";
import { canvases, eq, getDb, tasks, voiceGrants, voiceEvents } from "@feiai/db";
import { claimTask, createChannel, processTask, processVoiceGrant, updateChannel } from "@feiai/core";
import { apiAdmin, apiUser } from "@/lib/session";
import { GET as audio, POST as submit } from "@/app/api/audio/route";
import { PUT } from "@/app/api/admin/audio/route";
import { GET, POST, PATCH } from "@/app/api/voices/route";
import { balance, productImage, seed, taskRow } from "../../../../packages/core/test/integration/helpers";

vi.mock("@/lib/session", () => ({ apiUser: vi.fn(), apiAdmin: vi.fn() }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const model = "qwen-audio-3.1-tts-flash";
const url = "http://localhost/api/voices";
const send = (body: object) => new Request(url, { method: "POST", body: JSON.stringify(body) });
function wav() {
  const data = Buffer.alloc(160044);
  data.write("RIFF");
  data.writeUInt32LE(0xffffffff, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(0xffffffff, 40);
  return new Uint8Array(data);
}
async function setup() {
  const { admin, member } = await seed();
  vi.mocked(apiAdmin).mockResolvedValue(admin);
  vi.mocked(apiUser).mockResolvedValue(member);
  vi.stubEnv("FEIAI_SECRET", "test-only-local-voice-grants");
  const db = getDb();
  const ch = await createChannel({
    name: "语音",
    protocol: "dashscope",
    baseUrl: "https://dashscope.aliyuncs.com",
    apiKey: "test",
  });
  const route = (role: string, model: string) => ({
    role,
    model,
    channelId: ch.id,
    protocol: "dashscope",
    voices: [],
    enabled: true,
    price: 2,
  });
  expect(
    (await PUT(send([route("定制音色", model), route("配乐", "happyshrimp-2.0"), route("音效", "qwen-audio-3.1-tts-next")])))
      .status,
  ).toBe(200);
  const [canvas, other] = await db
    .insert(canvases)
    .values(["A", "B"].map((name) => ({ name, userId: member.id, graph: { nodes: [], edges: [] } })))
    .returning();
  const read = async () => (await audio(new Request(url + "?canvas=" + canvas!.id))).json();
  const { custom } = await read();
  const form = new FormData();
  for (const [k, v] of Object.entries({
    canvas: canvas!.id,
    consent: "yes",
    name: "测试",
    kind: "复刻",
    brand: "香氛",
    purpose: "商品配音",
    expires: new Date(Date.now() + 3600000).toISOString(),
    model,
    endpoint: String(custom.endpoint),
  }))
    form.set(k, v);
  const create = () => POST(new Request(url, { method: "POST", body: form }));
  const apply = async () => {
    form.set("sample", new Blob([wav()]), "sample.wav");
    form.set("proof", new Blob([new Uint8Array(await productImage("#eee", false))]), "proof.jpg");
    const r = await create();
    expect(r.status).toBe(201);
    return String((await r.json()).id);
  };
  const say = (voice: string, opts: object = {}) =>
    submit(send({ canvasId: canvas!.id, text: "商品展示", voice, model, language: "Auto", cost: 2, role: "配音", ...opts }));
  const change = (id: string, action: string) => PATCH(send({ id, action }));
  const row = async (id: string) => (await db.select().from(voiceGrants).where(eq(voiceGrants.id, id)))[0]!;
  const tick = async (id: string) => {
    await db
      .update(voiceGrants)
      .set({ nextCheck: new Date(0) })
      .where(eq(voiceGrants.id, id));
    await processVoiceGrant();
  };
  return { member, admin, db, form, ch, route, canvas: canvas!, apply, change, read, say, other: other!, row, tick, create };
}
const oss = "https://dashscope-result-bj.oss-cn-beijing.aliyuncs.com/test.wav";
const ok = (output: object) => Response.json({ output });
it("授权复刻只向百炼发送已审核样本，拒绝转用，撤回拦截已领取和排队任务，清理失败可重试", async () => {
  const { member, admin, apply, change, read, say, other, row, tick, create } = await setup();
  const fn = vi.spyOn(globalThis, "fetch");
  expect((await create()).status).toBe(400);
  const id = await apply(),
    voice = "managed:" + id;
  expect((await row(id)).sample).toMatch(/^v1:/);
  expect((await row(id)).proof).toMatch(/^v1:/);
  expect((await change(id, "通过")).status).toBe(409);
  await processVoiceGrant();
  expect(fn).not.toHaveBeenCalled();
  expect((await read()).voices).not.toContain(voice);
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await GET(new Request(url + "?material=proof&id=" + id))).headers.get("cache-control")).toContain("no-store");
  expect((await change(id, "通过")).status).toBe(200);
  expect((await change(id, "通过")).status).toBe(409);
  fn.mockResolvedValueOnce(ok({ voice_id: "private-provider-id" })).mockResolvedValueOnce(
    ok({ status: "OK", target_model: model }),
  );
  await processVoiceGrant();
  expect((await row(id)).sample).toBeNull();
  expect((await row(id)).remote).toMatch(/^v1:/);
  const request = JSON.parse(String(fn.mock.calls[0]![1]!.body));
  expect(request.input.audio).toMatch(/^data:audio\/wav;base64,/);
  expect(request.input.proof).toBeUndefined();
  await tick(id);
  const scope = { brand: "香氛", purpose: "商品配音" };
  expect((await say(voice, scope)).status).toBe(403);
  vi.mocked(apiUser).mockResolvedValue(member);
  expect((await read()).voices).toContain(voice);
  expect(JSON.stringify(await read())).not.toContain("private-provider-id");
  expect(await (await GET(new Request(url))).text()).not.toContain("private-provider-id");
  for (const extra of [{ brand: "其他" }, { purpose: "成片旁白" }, { canvasId: other.id }])
    expect((await say(voice, { ...scope, ...extra })).status).toBe(403);
  const first = await (await say(voice, scope)).json();
  fn.mockResolvedValueOnce(ok({ audio: { url: oss } })).mockResolvedValueOnce(new Response(wav()));
  await processTask((await claimTask())!);
  expect((await taskRow(first.id)).status).toBe("succeeded");
  expect(fn.mock.calls[2]![0]).toContain("/audio/tts/SpeechSynthesizer");
  expect(JSON.parse(String(fn.mock.calls[2]![1]!.body)).input.voice).toBe("private-provider-id");
  expect(fn.mock.calls[3]![1]!.headers).toBeUndefined();
  await say(voice, scope);
  const claimed = (await claimTask())!;
  const waiting = await (await say(voice, scope)).json();
  expect(await balance(member.id)).toBe(494);
  expect((await change(id, "撤回")).status).toBe(200);
  expect((await taskRow(waiting.id)).status).toBe("failed");
  await processTask(claimed);
  expect(fn).toHaveBeenCalledTimes(4);
  expect(await balance(member.id)).toBe(498);
  expect((await say(voice, scope)).status).toBe(403);
  fn.mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(ok({}));
  await processVoiceGrant();
  expect(await row(id)).toMatchObject({ proof: null, status: "清理失败" });
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await change(id, "重试清理")).status).toBe(200);
  await processVoiceGrant();
  expect(await row(id)).toMatchObject({ sample: null, proof: null, remote: null, status: "已清理" });
});
it("音色设计走官方创建协议，服务审核生效前不能用，到期立即失效并退款", async () => {
  const { db, member, form, create, read, say, tick } = await setup();
  form.set("kind", "设计");
  form.set("prompt", "自然清亮，富有活力");
  const id = (await (await create()).json()).id;
  const voice = "managed:" + id;
  const fn = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok({ voice_id: "design" }))
    .mockResolvedValueOnce(ok({ status: "DEPLOYING" }))
    .mockResolvedValueOnce(ok({ status: "OK", target_model: model }))
    .mockResolvedValueOnce(ok({}));
  await tick(id);
  expect(JSON.parse(String(fn.mock.calls[0]![1]!.body)).input.voice_prompt).toBe("自然清亮，富有活力");
  await tick(id);
  expect((await read()).voices).not.toContain(voice);
  await tick(id);
  expect((await read()).voices).toContain(voice);
  const scope = { brand: "", purpose: "商品配音" };
  expect((await say(voice, scope)).status).toBe(201);
  await db
    .update(voiceGrants)
    .set({ expires: new Date(0) })
    .where(eq(voiceGrants.id, id));
  expect((await say(voice, scope)).status).toBe(403);
  await processVoiceGrant();
  await processVoiceGrant();
  expect(await balance(member.id)).toBe(500);
  expect(JSON.parse(String(fn.mock.calls.at(-1)![1]!.body)).input.action).toBe("delete_voice");
});
it("百炼音效和异步配乐按任务收费，403 明确提示并退款，轮询不重复提交", async () => {
  const { db, say, member } = await setup();
  const fn = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok({ audio: { url: oss } }))
    .mockResolvedValueOnce(new Response(wav()))
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(ok({ task_id: "song-1" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(ok({ task_status: "RUNNING" }))
    .mockResolvedValueOnce(ok({ task_status: "SUCCEEDED", raw_audio_url: oss }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(ok({ task_status: "SUCCEEDED", raw_audio_url: oss }))
    .mockResolvedValueOnce(new Response(wav()));
  const fx = await (await say("", { role: "音效", seconds: 1, model: "qwen-audio-3.1-tts-next" })).json();
  await processTask((await claimTask())!);
  expect((await taskRow(fx.id)).status).toBe("succeeded");
  expect(JSON.parse(String(fn.mock.calls[0]![1]!.body)).input.text_prompt).toContain("1秒");
  const music = { role: "配乐", seconds: 15, model: "happyshrimp-2.0" };
  const failed = await (await say("", music)).json();
  await processTask((await claimTask())!);
  expect((await taskRow(failed.id)).error).toContain("开通");
  expect(await balance(member.id)).toBe(498);
  const { id } = await (await say("", music)).json();
  for (let i = 0; i < 6; i++) {
    await db
      .update(tasks)
      .set({ runAfter: new Date(0) })
      .where(eq(tasks.id, id));
    await processTask((await claimTask())!);
  }
  expect(await taskRow(id)).toMatchObject({ status: "succeeded", attempts: 1 });
  expect(fn.mock.calls[4]![0]).toBe("https://dashscope.aliyuncs.com/api/v1/tasks/song-1");
  expect(fn.mock.calls.slice(4).every(([, opts]) => opts?.method !== "POST")).toBe(true);
  expect(await balance(member.id)).toBe(496);
});

it("成片旁白须与授权画布已保存的字幕一致", async () => {
  const { db, form, canvas, member, admin, apply, change, say, tick } = await setup();
  form.set("purpose", "成片旁白");
  const id = await apply(),
    voice = "managed:" + id;
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await change(id, "通过")).status).toBe(200);
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok({ voice_id: "dub" }))
    .mockResolvedValueOnce(ok({ status: "OK", target_model: model }));
  await tick(id);
  await tick(id);
  vi.mocked(apiUser).mockResolvedValue(member);
  const scope = { brand: "香氛", purpose: "成片旁白", movie: "m1", clip: "c1" };
  expect((await say(voice, scope)).status).toBe(403);
  await db
    .update(canvases)
    .set({
      graph: {
        nodes: [
          {
            id: "m1",
            type: "movie",
            position: { x: 0, y: 0 },
            data: { clips: [{ id: "c1", kind: "字幕", text: "商品展示" }] },
          },
        ],
        edges: [],
      },
    })
    .where(eq(canvases.id, canvas.id));
  for (const extra of [{ clip: "c2" }, { movie: "m2" }, { text: "其他内容" }])
    expect((await say(voice, { ...scope, ...extra })).status).toBe(403);
  expect(await balance(member.id)).toBe(500);
  expect((await say(voice, scope)).status).toBe(201);
});
it("渠道被替换时不外发录音，不将未确认的远端音色误记为已清理", async () => {
  const { ch, route, admin, apply, change, row, tick } = await setup();
  const id = await apply();
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await change(id, "通过")).status).toBe(200);
  await updateChannel(ch.id, { baseUrl: "https://dashscope.aliyuncs.com.example.org" });
  expect((await PUT(send(route("定制音色", model)))).status).toBe(400);
  const fn = vi.spyOn(globalThis, "fetch");
  await tick(id);
  expect(fn).not.toHaveBeenCalled();
  expect(await row(id)).toMatchObject({ status: "创建异常", proof: null, sample: null });
  expect((await change(id, "停用")).status).toBe(409);
  expect((await change(id, "重试清理")).status).toBe(409);
});
it("百炼持续不可用时超时结束生效轮询，清理已创建的音色", async () => {
  const { db, form, create, tick, row } = await setup();
  form.set("kind", "设计");
  form.set("prompt", "清亮");
  const id = (await (await create()).json()).id;
  const fn = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(ok({ voice_id: "pending" }))
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(ok({}));
  await tick(id);
  await tick(id);
  expect((await row(id)).status).toBe("待生效");
  await db
    .update(voiceEvents)
    .set({ createdAt: new Date(0) })
    .where(eq(voiceEvents.grant, id));
  await tick(id);
  expect((await row(id)).status).toBe("待清理");
  await tick(id);
  expect(JSON.parse(String(fn.mock.calls.at(-1)![1]!.body)).input.action).toBe("delete_voice");
  expect((await row(id)).status).toBe("已清理");
});
