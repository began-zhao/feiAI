import { afterEach, expect, it, vi } from "vitest";
import { apiUser, apiAdmin } from "@/lib/session";
import { GET, POST } from "@/app/api/audio/route";
import { POST as saveLibrary } from "@/app/api/library/route";
import { PUT } from "@/app/api/admin/audio/route";
import { getDb, results, eq } from "@feiai/db";
import { POST as submitPublic } from "@/app/api/v1/audio/route";
import { createApiToken, createChannel, updateChannel, getStorage, listTasks } from "@feiai/core";
import { seed, balance, drain, taskRow } from "../../../../packages/core/test/integration/helpers";

vi.mock("@/lib/session", () => ({ apiUser: vi.fn(), apiAdmin: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it("管理员设置兼容音频协议后立即生效，用户不能绕过音色、额度和渠道开关", async () => {
  const { admin, member } = await seed();
  vi.mocked(apiAdmin).mockResolvedValue(admin);
  vi.mocked(apiUser).mockResolvedValue(member);
  vi.stubEnv("FEIAI_SECRET", "test-only-secret-for-audio-routes");
  const ch = await createChannel({
    name: "音频测试",
    baseUrl: "https://example.test/v1",
    protocol: "openai-images",
    apiKey: "test",
  });
  const settings = {
    role: "配音",
    model: "voice-a",
    price: 3,
    channelId: ch.id,
    protocol: "speech",
    voices: ["test"],
    enabled: true,
  };
  const save = (data: object) =>
    PUT(new Request("http://localhost/api/admin/audio", { method: "PUT", body: JSON.stringify(data) }));
  const say = (extra: object = {}) =>
    POST(
      new Request("http://localhost/api/audio", {
        method: "POST",
        body: JSON.stringify({ text: "清晨", model: "voice-a", cost: 3, voice: "test", language: "Auto", ...extra }),
      }),
    );
  expect((await save(settings)).status).toBe(200);
  expect(await (await GET()).json()).toEqual({ model: "voice-a", price: 3, voices: ["test"], sounds: {} });
  const brand = (voice: string, remove = false) =>
    saveLibrary(
      new Request("http://localhost/api/library", {
        method: "POST",
        body: JSON.stringify({ type: "brandVoice", preset: { name: "香氛", tone: "重点先行", voice }, remove }),
      }),
    );
  expect((await brand("test")).status).toBe(400);
  vi.mocked(apiUser).mockResolvedValue(admin);
  expect((await brand("unlisted")).status).toBe(400);
  expect((await brand("test")).status).toBe(200);
  expect((await save({ ...settings, enabled: false })).status).toBe(200);
  expect((await brand("test", true)).status).toBe(200);
  expect((await save(settings)).status).toBe(200);
  vi.mocked(apiUser).mockResolvedValue(member);
  expect((await say({ voice: "unlisted" })).status).toBe(409);
  expect((await say({ cost: 1 })).status).toBe(409);
  const requestId = crypto.randomUUID();
  const repeated = await Promise.all([say({ requestId }), say({ requestId })]);
  for (const response of repeated) {
    expect(response.status).toBe(201);
    expect((await response.json()).id).toBe(requestId);
  }
  expect((await say({ requestId, text: "修改后的请求" })).status).toBe(409);
  expect(await balance(member.id)).toBe(497);
  expect(
    (
      await save([
        { ...settings, enabled: false },
        { ...settings, role: "音效" },
      ])
    ).status,
  ).toBe(400);
  expect((await (await GET()).json()).model).toBe("voice-a");
  expect(
    (await save([settings, { ...settings, role: "音效", protocol: "sound", voices: [], model: "effects-a" }])).status,
  ).toBe(200);
  expect((await say({ role: "音效", seconds: 3, model: "effects-a" })).status).toBe(201);
  expect(await balance(member.id)).toBe(494);
  const send = vi.fn().mockImplementation(() => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", send);
  await drain();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls.map(([url]) => url).sort()).toEqual([
    "https://example.test/v1/audio/generations",
    "https://example.test/v1/audio/speech",
  ]);
  const requests = send.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(requests).toContainEqual({
    model: "effects-a",
    type: "sound_effect",
    prompt: "清晨",
    duration: 3,
    response_format: "wav",
  });
  expect(requests).toContainEqual({ model: "voice-a", voice: "test", input: "清晨", response_format: "wav" });
  expect(await balance(member.id)).toBe(500);
  const [source] = await listTasks(member.id, 1, { includeAll: true });
  const [video] = await getDb()
    .insert(results)
    .values({
      taskId: source!.id,
      index: 0,
      type: "video",
      durationMs: 5000,
      mime: "video/webm",
      storageKey: "clip.webm",
    })
    .returning();
  await getStorage().put("clip.webm", Buffer.from("video"), "video/webm");
  expect((await save({ ...settings, role: "字幕", protocol: "transcription", voices: [], model: "asr" })).status).toBe(
    200,
  );
  send.mockResolvedValueOnce(Response.json({ segments: [{ text: "示例", start: 1, end: 3 }] }));
  const asr = await say({ role: "字幕", source: video!.id, model: "asr" });
  expect(asr.status).toBe(201);
  await drain();
  const [captions] = await getDb()
    .select()
    .from(results)
    .where(eq(results.taskId, (await asr.json()).id));
  expect(JSON.parse(captions!.text!)).toEqual([{ text: "示例", start: 1, end: 3 }]);
  expect(send.mock.calls.at(-1)![0]).toBe("https://example.test/v1/audio/transcriptions");
  await updateChannel(ch.id, { enabled: false });
  expect((await say()).status).toBe(400);
});

it("百炼字幕与指令配音独立报价，API Token 记录来源，重试不可改变音高和情绪", async () => {
  const { member, admin } = await seed();
  vi.mocked(apiAdmin).mockResolvedValue(admin);
  vi.mocked(apiUser).mockResolvedValue(member);
  const ch = await createChannel({
    name: "音频",
    baseUrl: "https://dashscope.aliyuncs.com",
    protocol: "dashscope",
    apiKey: "test",
  });
  const settings = {
    role: "配音",
    model: "qwen-audio-3.1-tts-flash",
    voices: ["longanlingxin_v3.1"],
    channelId: ch.id,
    price: 2,
    enabled: true,
    protocol: "dashscope",
  };
  const save = (body: object) =>
    PUT(new Request("https://local.test/api/admin/audio", { method: "PUT", body: JSON.stringify(body) }));
  expect((await save({ ...settings, role: "字幕" })).status).toBe(400);
  expect(
    (await save([settings, { ...settings, role: "字幕", model: "qwen-audio-3.1-asr-flash", voices: [] }])).status,
  ).toBe(200);
  expect(await (await GET()).json()).toMatchObject({ expressive: true, asr: { audioOnly: true, price: 2 } });
  const { token, row } = await createApiToken(member.id, { name: "audio", expiresInDays: null });
  const id = crypto.randomUUID();
  const send = (extra: object) =>
    submitPublic(
      new Request("https://local.test/api/v1/audio", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: id,
          role: "配音",
          model: settings.model,
          voice: settings.voices[0],
          language: "Chinese",
          text: "清晨",
          cost: 2,
          mood: "舒缓",
          pitch: 2,
          ...extra,
        }),
      }),
    );
  expect((await send({})).status).toBe(201);
  expect((await send({})).status).toBe(201);
  expect((await send({ pitch: -1 })).status).toBe(409);
  expect((await send({ mood: "活泼" })).status).toBe(409);
  expect((await taskRow(id)).apiTokenId).toBe(row.id);
  expect(await balance(member.id)).toBe(498);
  const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetchMock);
  await drain();
  expect(JSON.parse(fetchMock.mock.calls[0]![1].body).input.instruction).toContain("舒缓");
  expect(await balance(member.id)).toBe(500);
});
