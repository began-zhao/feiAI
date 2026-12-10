import { eq, getDb, tasks } from "@feiai/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addModels, channelStats, createChannel, createTask, testChannel } from "../../src";
import { drain, seed, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("测试渠道", () => {
  it("调用免费的模型列表接口，核对已配置的模型名", async () => {
    const ch = await createChannel({ name: "百炼", protocol: "dashscope", baseUrl: "https://dashscope.example.com/api/v1", apiKey: "sk-test" });
    await addModels(ch.id, [
      { model: "qwen-image-2.0", name: "千问", tools: ["scene"], creditsPerImage: 4, supportsReference: true },
      { model: "wan2.6-i2v", name: "万相视频", tools: ["video"], creditsPerImage: 10, supportsReference: true },
    ]);
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(String(url));
      return json({ data: [{ id: "qwen-plus" }, { id: "qwen-image-2.0" }, { id: "wan2.7-image" }] });
    });
    const r = await testChannel(ch.id);
    expect(urls).toEqual(["https://dashscope.example.com/compatible-mode/v1/models"]);
    expect(r.ok).toBe(true);
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.models).toEqual([
      { model: "qwen-image-2.0", listed: true },
      { model: "wan2.6-i2v", listed: false },
    ]);
    expect(r.message).toContain("1 个模型不在");
  });

  it("Key 无效时说明可能的原因；没填 Key、协议没有测试接口时不发请求", async () => {
    const ch = await createChannel({ name: "百炼", protocol: "dashscope", baseUrl: "https://dashscope.example.com/api/v1", apiKey: "sk-bad" });
    vi.stubGlobal("fetch", async () => json({ code: "InvalidApiKey", message: "Invalid API-key provided." }, 401));
    const bad = await testChannel(ch.id);
    expect(bad.ok).toBe(false);
    expect(bad.message).toBe("连接失败：Invalid API-key provided.（Key 无效，或者 Key 和服务地址不在同一地域）");

    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const noKey = await createChannel({ name: "空", protocol: "openai-images", baseUrl: "https://api.example.com/v1", apiKey: "" });
    expect(await testChannel(noKey.id)).toEqual({ ok: false, message: "还没有填写 API Key" });
    const ark = await createChannel({ name: "方舟", protocol: "ark", baseUrl: "https://ark.example.com/api/v3", apiKey: "k" });
    expect((await testChannel(ark.id)).ok).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("渠道统计", () => {
  it("按渠道和模型统计最近 7 天的任务数、成功率、平均耗时和失败原因", async () => {
    const make = () => createTask({ userId: s.member.id, tool: "free", ...s.image, userPrompt: "杯子", aspectRatio: "1:1", count: 1 });
    const [a, b, c, d] = [await make(), await make(), await make(), await make()];
    await drain();
    const db = getDb();
    const now = Date.now();
    await db.update(tasks).set({ startedAt: new Date(now - 20_000), finishedAt: new Date(now - 10_000) }).where(eq(tasks.id, a.id));
    await db.update(tasks).set({ startedAt: new Date(now - 30_000), finishedAt: new Date(now) }).where(eq(tasks.id, b.id));
    await db.update(tasks).set({ status: "failed", error: "输出图片可能包含敏感内容", errorCode: "content_policy" }).where(eq(tasks.id, c.id));
    // 8 天前的任务不算
    await db.update(tasks).set({ createdAt: new Date(now - 8 * 86_400_000) }).where(eq(tasks.id, d.id));

    const stats = await channelStats();
    expect(stats).toEqual([
      {
        provider: "mock",
        model: "mock-image",
        total: 3,
        succeeded: 2,
        failed: 1,
        avgSeconds: 20,
        errors: [{ code: "content_policy", message: "输出图片可能包含敏感内容", count: 1 }],
      },
    ]);
  });
});
