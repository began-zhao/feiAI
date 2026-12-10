import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { MCP_TOOLS } from "../../src/catalog";
import { FeiaiApiError, FeiaiClient, type ApiTask, type Fetch } from "../../src/client";
import { createFeiaiServer, type LocalFiles } from "../../src/server";

const BASE = "https://feiai.example.com";

function task(over: Partial<ApiTask> = {}): ApiTask {
  return {
    id: "t1",
    status: "queued",
    tool: "free",
    provider: "p",
    model: "m",
    cost: 8,
    count: 1,
    aspectRatio: "1:1",
    duration: null,
    prompt: null,
    productId: null,
    templateId: null,
    batchId: null,
    edit: null,
    error: null,
    createdAt: "2026-12-10T00:00:00.000Z",
    startedAt: null,
    finishedAt: null,
    results: [],
    ...over,
  };
}

const done = task({
  status: "succeeded",
  results: [{ id: "r1", index: 0, type: "image", url: `${BASE}/api/v1/files/results/t1/0.png`, mime: "image/png", width: 1024, height: 1024, posterUrl: null, durationMs: null, text: null }],
});

/** 模拟的开放接口：记录收到的请求，按路径返回固定数据。 */
function fakeApi(over: Record<string, (init: RequestInit, url: URL) => Response> = {}) {
  const calls: { method: string; path: string; body: any; auth: string | null }[] = [];
  let polls = 0;
  const routes: Record<string, (init: RequestInit, url: URL) => Response> = {
    "GET /api/v1/me": () => Response.json({ user: { id: "u", name: "成员", email: "m@x", role: "member", credits: 100 } }),
    "GET /api/v1/models": (_i, url) =>
      Response.json({
        models: [
          { providerId: "p", modelId: "m", name: "M", tools: ["free", "scene", "edit"], creditsPerImage: 8, supportsReference: true, editOps: ["instruct"] },
          { providerId: "p2", modelId: "m2", name: "M2", tools: ["edit"], creditsPerImage: 8, supportsReference: true, editOps: ["outpaint", "upscale"] },
        ].filter((m) => !url.searchParams.get("tool") || m.tools.includes(url.searchParams.get("tool")!)),
      }),
    "POST /api/v1/tasks": () => Response.json({ task: task() }, { status: 201 }),
    "POST /api/v1/edits": () => Response.json({ task: task({ tool: "edit", edit: { op: "outpaint", sourceResultId: "r0", scale: null, expand: null } }) }, { status: 201 }),
    "GET /api/v1/tasks/t1": () => Response.json({ task: ++polls >= 2 ? done : task({ status: "running" }) }),
    "GET /api/v1/files/results/t1/0.png": () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } }),
    ...over,
  };
  const fetch: Fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const auth = new Headers(init.headers).get("authorization");
    calls.push({ method, path: url.pathname + url.search, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body, auth });
    const h = routes[`${method} ${url.pathname}`];
    return h ? h(init, url) : Response.json({ error: { code: "not_found", message: "没有这个接口" } }, { status: 404 });
  };
  return { fetch, calls };
}

async function connect(api: ReturnType<typeof fakeApi>, localFiles?: LocalFiles) {
  const server = createFeiaiServer({ client: new FeiaiClient({ baseUrl: BASE, token: "feiai_test", fetch: api.fetch }), localFiles, defaultWaitS: 5 });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const text = (r: any) => r.content[0].text as string;

describe("MCP 工具清单", () => {
  it("本机版注册全部工具，远程版不含读写本地文件的工具；和网页上的清单一致", async () => {
    const files: LocalFiles = { read: async () => ({ data: new Uint8Array(), name: "a.png" }), write: async (p) => p };
    const local = (await (await connect(fakeApi(), files)).listTools()).tools.map((t) => t.name).sort();
    const remote = (await (await connect(fakeApi())).listTools()).tools.map((t) => t.name).sort();
    expect(local).toEqual(MCP_TOOLS.map((t) => t.name).sort());
    expect(remote).toEqual(MCP_TOOLS.filter((t) => !t.localOnly).map((t) => t.name).sort());
  });

  it("查询类工具标记为只读", async () => {
    const tools = (await (await connect(fakeApi())).listTools()).tools;
    expect(tools.find((t) => t.name === "get_task")!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "generate")!.annotations?.readOnlyHint).toBeUndefined();
  });
});

describe("MCP 工具调用", () => {
  it("generate：不指定模型时自动选，提交后等到出图；请求带 Bearer token", async () => {
    const api = fakeApi();
    const client = await connect(api);
    const r = await client.callTool({ name: "generate", arguments: { tool: "free", prompt: "杯子" } });
    const out = JSON.parse(text(r));
    expect(out.task).toMatchObject({ id: "t1", status: "succeeded", results: [{ resultId: "r1", size: "1024×1024" }] });
    const post = api.calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ tool: "free", providerId: "p", modelId: "m", userPrompt: "杯子", aspectRatio: "1:1", count: 1 });
    expect(post.auth).toBe("Bearer feiai_test");
    expect(api.calls.some((c) => c.path === "/api/v1/tasks/t1?wait=5")).toBe(true);
  });

  it("wait_seconds=0 提交后立即返回", async () => {
    const api = fakeApi();
    const out = JSON.parse(text(await (await connect(api)).callTool({ name: "generate", arguments: { tool: "free", prompt: "x", wait_seconds: 0 } })));
    expect(out.task.status).toBe("queued");
    expect(api.calls.filter((c) => c.path.startsWith("/api/v1/tasks/t1"))).toHaveLength(0);
  });

  it("edit_image：按操作挑支持它的模型；消除、局部重绘提示去网页", async () => {
    const api = fakeApi();
    const client = await connect(api);
    await client.callTool({
      name: "edit_image",
      arguments: { source: { kind: "result", id: "r0" }, op: "outpaint", expand: { top: 0, bottom: 0, left: 0.25, right: 0.25 }, wait_seconds: 0 },
    });
    expect(api.calls.find((c) => c.method === "POST")!.body).toMatchObject({ op: "outpaint", providerId: "p2", modelId: "m2", count: 1 });

    const erase = await client.callTool({ name: "edit_image", arguments: { source: { kind: "result", id: "r0" }, op: "erase" } });
    expect(erase.isError).toBe(true);
    expect(text(erase)).toMatch(/网页/);

    const none = await client.callTool({ name: "edit_image", arguments: { source: { kind: "result", id: "r0" }, op: "remove_text" } });
    expect(none.isError).toBe(true);
    expect(text(none)).toMatch(/没有支持/);
  });

  it("接口错误转成说明，不会让客户端报协议错误", async () => {
    const api = fakeApi({
      "POST /api/v1/tasks": () => Response.json({ error: { code: "insufficient_credits", message: "额度不足，本次需要 8 点" } }, { status: 402 }),
    });
    const r = await (await connect(api)).callTool({ name: "generate", arguments: { tool: "free", prompt: "x" } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/insufficient_credits.*额度不足.*联系管理员/);
  });

  it("view_image 返回图片内容；只下载本站的文件地址", async () => {
    const client = await connect(fakeApi());
    const r = await client.callTool({ name: "view_image", arguments: { url: `${BASE}/api/v1/files/results/t1/0.png` } });
    expect(r.content).toEqual([{ type: "image", data: Buffer.from([1, 2, 3]).toString("base64"), mimeType: "image/png" }]);
    const evil = await client.callTool({ name: "view_image", arguments: { url: "https://evil.example.com/api/v1/files/x.png" } });
    expect(evil.isError).toBe(true);
  });

  it("本机版 download_file 写到指定目录", async () => {
    const writes: [string, string, number][] = [];
    const files: LocalFiles = {
      read: async () => ({ data: new Uint8Array(), name: "a.png" }),
      write: async (p, name, data) => {
        writes.push([p, name, data.length]);
        return `${p}/${name}`;
      },
    };
    const r = await (await connect(fakeApi(), files)).callTool({ name: "download_file", arguments: { url: `${BASE}/api/v1/files/results/t1/0.png`, path: "/tmp/out" } });
    expect(JSON.parse(text(r))).toEqual({ saved: "/tmp/out/t1-0.png", bytes: 3 });
    expect(writes).toEqual([["/tmp/out", "t1-0.png", 3]]);
  });
});

describe("FeiaiClient", () => {
  it("地址末尾的 /api/v1 和斜杠会被去掉；网络错误给出明确提示", async () => {
    const c = new FeiaiClient({ baseUrl: `${BASE}/api/v1/`, token: "t", fetch: async () => { throw new Error("ECONNREFUSED"); } });
    expect(c.baseUrl).toBe(BASE);
    await expect(c.me()).rejects.toMatchObject({ code: "network", message: expect.stringContaining("连不上 feiAI") });
  });

  it("非 JSON 的错误响应（如反向代理错误页）也能处理", async () => {
    const c = new FeiaiClient({ baseUrl: BASE, token: "t", fetch: async () => new Response("<html>502</html>", { status: 502 }) });
    const err = await c.me().catch((e) => e);
    expect(err).toBeInstanceOf(FeiaiApiError);
    expect(err).toMatchObject({ status: 502, code: "http_error" });
  });
});
