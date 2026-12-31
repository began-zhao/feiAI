/**
 * 开放接口 /api/v1 和远程 MCP（/api/mcp）：直接调用路由 handler，连真实数据库，用内置的 Mock 模型出图。
 */
import { createApiToken, revokeApiToken } from "@feiai/core";
import { MCP_TOOLS } from "@feiai/mcp/catalog";
import { apiTokens, eq, getDb, tasks, uploads, users } from "@feiai/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { drain, productImage, seed, type Seed } from "../../../../packages/core/test/integration/helpers";
import * as batchRoute from "@/app/api/v1/batches/[id]/route";
import * as batchesRoute from "@/app/api/v1/batches/route";
import * as editsRoute from "@/app/api/v1/edits/route";
import * as filesRoute from "@/app/api/v1/files/[...key]/route";
import * as meRoute from "@/app/api/v1/me/route";
import * as modelsRoute from "@/app/api/v1/models/route";
import * as publicAudio from "@/app/api/v1/audio/route";
import * as publicFilms from "@/app/api/v1/films/route";
import * as openapiRoute from "@/app/api/v1/openapi.json/route";
import * as productsRoute from "@/app/api/v1/products/route";
import * as taskRoute from "@/app/api/v1/tasks/[id]/route";
import * as tasksRoute from "@/app/api/v1/tasks/route";
import * as templatesRoute from "@/app/api/v1/templates/route";
import * as uploadsRoute from "@/app/api/v1/uploads/route";
import * as workflowsRoute from "@/app/api/v1/workflows/route";
import * as localImages from "@/app/api/v1/edits/local/route";
import * as localMedia from "@/app/api/v1/media/local/route";
import * as mcpRoute from "@/app/api/mcp/route";

const ORIGIN = "http://feiai.test";
let s: Seed;
let token: string;
let tokenId: string;

beforeEach(async () => {
  s = await seed();
  ({ token, row: { id: tokenId } } = await createApiToken(s.member.id, { name: "测试", expiresInDays: null }));
});
afterEach(() => {
  delete process.env.FEIAI_PUBLIC_URL;
});

type Init = { method?: string; json?: unknown; form?: FormData; token?: string | null; headers?: Record<string, string> };

function req(path: string, init: Init = {}): Request {
  const headers: Record<string, string> = { ...init.headers };
  const t = init.token === undefined ? token : init.token;
  if (t) headers.authorization = `Bearer ${t}`;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  return new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
    headers,
    body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
  });
}

const ctx = <P>(params: P) => ({ params: Promise.resolve(params) });

async function body(res: Response): Promise<any> {
  return res.json();
}

describe("认证与错误格式", () => {
  it("没带 Token、Token 无效、被吊销、账号停用都被拒绝，错误统一是 { error: { code, message } }", async () => {
    let res = await meRoute.GET(req("/api/v1/me", { token: null }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain("Bearer");
    expect(await body(res)).toMatchObject({ error: { code: "unauthorized" } });

    res = await meRoute.GET(req("/api/v1/me", { token: `feiai_${"x".repeat(32)}` }));
    expect(res.status).toBe(401);

    await getDb().update(users).set({ disabled: true }).where(eq(users.id, s.member.id));
    res = await meRoute.GET(req("/api/v1/me"));
    expect(res.status).toBe(403);
    expect(await body(res)).toMatchObject({ error: { code: "forbidden", message: "账号已停用" } });
    await getDb().update(users).set({ disabled: false }).where(eq(users.id, s.member.id));

    await revokeApiToken(s.member, tokenId);
    res = await meRoute.GET(req("/api/v1/me"));
    expect(res.status).toBe(401);
    expect((await body(res)).error.message).toBe("Token 已被吊销");
  });

  it("GET /me 返回主人和额度", async () => {
    const res = await meRoute.GET(req("/api/v1/me"));
    expect(res.status).toBe(200);
    expect(await body(res)).toEqual({ user: { id: s.member.id, name: "成员", email: "member@test.local", role: "member", credits: 500 } });
  });

  it("参数错误带字段路径；请求体不是 JSON 返回 415", async () => {
    let res = await tasksRoute.POST(req("/api/v1/tasks", { json: { tool: "scene", ...s.image, aspectRatio: "2:1", count: 1 } }));
    expect(res.status).toBe(400);
    expect(await body(res)).toMatchObject({ error: { code: "invalid_request", message: expect.stringMatching(/^aspectRatio: /) } });

    res = await tasksRoute.POST(req("/api/v1/tasks", { method: "POST", headers: { "content-type": "text/plain" } }));
    expect(res.status).toBe(415);
  });
});

describe("素材", () => {
  it("模型、模板、商品、工作流", async () => {
    const models = (await body(await modelsRoute.GET(req("/api/v1/models?tool=edit")))).models;
    expect(models.map((m: any) => m.modelId)).toContain("mock-image");
    expect(models.find((m: any) => m.modelId === "mock-image").editOps).toContain("upscale");
    expect((await modelsRoute.GET(req("/api/v1/models?tool=nope"))).status).toBe(400);

    const templates = (await body(await templatesRoute.GET(req("/api/v1/templates?tool=scene")))).templates;
    expect(templates.map((t: any) => t.name)).toEqual(["北欧暖木", "节日礼盒"]);

    const page = await body(await productsRoute.GET(req("/api/v1/products?q=CUP")));
    expect(page.products).toHaveLength(1);
    expect(page.products[0]).toMatchObject({ sku: "CUP-1", archived: false, cutoutStatus: "manual" });
    expect(page.products[0].imageUrl).toMatch(new RegExp(`^${ORIGIN}/api/v1/files/products/`));

    expect(await body(await workflowsRoute.GET(req("/api/v1/workflows")))).toEqual({ workflows: [] });
  });
});

describe("生成与任务", () => {
  it("提交 → 长轮询等到结果 → 用 Token 下载文件；任务记下 Token、扣主人的额度", async () => {
    const res = await tasksRoute.POST(
      req("/api/v1/tasks", { json: { tool: "scene", ...s.image, productId: s.p1.id, templateId: s.scene.id, aspectRatio: "3:4", count: 2 } }),
    );
    expect(res.status).toBe(201);
    const { task } = await body(res);
    expect(task).toMatchObject({ status: "queued", tool: "scene", count: 2, aspectRatio: "3:4", cost: 16, results: [] });
    const [row] = await getDb().select().from(tasks).where(eq(tasks.id, task.id));
    expect(row!.apiTokenId).toBe(tokenId);
    expect((await body(await meRoute.GET(req("/api/v1/me")))).user.credits).toBe(500 - 16);

    // 长轮询：一边等一边让 worker 处理
    const [polled] = await Promise.all([taskRoute.GET(req(`/api/v1/tasks/${task.id}?wait=10`), ctx({ id: task.id })), drain()]);
    const done = (await body(polled)).task;
    expect(done.status).toBe("succeeded");
    expect(done.results).toHaveLength(2);
    expect(done.results[0].url).toMatch(new RegExp(`^${ORIGIN}/api/v1/files/`));

    const key = done.results[0].url.slice(`${ORIGIN}/api/v1/files/`.length).split("/");
    const file = await filesRoute.GET(req(`/api/v1/files/${key.join("/")}`), ctx({ key }));
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toMatch(/^image\//);
    expect((await filesRoute.GET(req(`/api/v1/files/${key.join("/")}`, { token: null }), ctx({ key }))).status).toBe(401);
    expect((await filesRoute.GET(req("/api/v1/files/../secret"), ctx({ key: ["..", "secret"] }))).status).toBe(400);

    const list = await body(await tasksRoute.GET(req("/api/v1/tasks?status=succeeded&limit=5")));
    expect(list.tasks.map((t: any) => t.id)).toEqual([task.id]);
    expect(list.next).toBeNull();
  });

  it("wait=0 立即返回；看不到别人的任务；wait 超过 30 秒报错", async () => {
    const other = await createApiToken(s.admin.id, { name: "管理员", expiresInDays: null });
    const { task } = await body(await tasksRoute.POST(req("/api/v1/tasks", { json: { tool: "free", ...s.image, userPrompt: "杯子", aspectRatio: "1:1", count: 1 } })));
    const quick = await taskRoute.GET(req(`/api/v1/tasks/${task.id}`), ctx({ id: task.id }));
    expect((await body(quick)).task.status).toBe("queued");
    expect((await taskRoute.GET(req(`/api/v1/tasks/${task.id}`, { token: other.token }), ctx({ id: task.id }))).status).toBe(404);
    expect((await taskRoute.GET(req(`/api/v1/tasks/${task.id}?wait=31`), ctx({ id: task.id }))).status).toBe(400);
    expect((await taskRoute.GET(req("/api/v1/tasks/nope"), ctx({ id: "nope" }))).status).toBe(400);
  });

  it("额度不足返回 402，任务不会创建", async () => {
    await getDb().update(users).set({ creditBalance: 5 }).where(eq(users.id, s.member.id));
    const res = await tasksRoute.POST(req("/api/v1/tasks", { json: { tool: "free", ...s.image, userPrompt: "杯子", aspectRatio: "1:1", count: 1 } }));
    expect(res.status).toBe(402);
    expect((await body(res)).error.code).toBe("insufficient_credits");
    expect(await getDb().select().from(tasks)).toHaveLength(0);
  });

  it("个人素材只允许持有上传记录的用户读取，复制工作流后可复用同一文件", async () => {
    const form = new FormData();
    const bytes = await productImage("#336699", false);
    form.set("file", new Blob([new Uint8Array(bytes)]), "photo");
    const { upload } = await body(await uploadsRoute.POST(req("/api/v1/uploads", { form })));
    const path = new URL(upload.url).pathname;
    const key = path.slice("/api/v1/files/".length).split("/");
    const other = await createApiToken(s.admin.id, { name: "其他用户", expiresInDays: null });
    const read = (range?: string, as = token) =>
      filesRoute.GET(req(path, { token: as, headers: range ? { range } : {} }), ctx({ key }));
    expect((await read(undefined, other.token)).status).toBe(404);
    const part = await read("bytes=2-10");
    expect(part.status).toBe(206);
    expect(part.headers.get("cache-control")).toContain("no-store");
    expect(part.headers.get("content-range")).toBe(`bytes 2-10/${bytes.length}`);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes.subarray(2, 11));
    expect(Buffer.from(await (await read("bytes=-8")).arrayBuffer())).toEqual(bytes.subarray(-8));
    expect(Buffer.from(await (await read(`bytes=${bytes.length - 5}-`)).arrayBuffer())).toEqual(bytes.subarray(-5));
    expect((await read("bytes=7-5")).status).toBe(416);
    expect((await read(`bytes=${bytes.length}-`)).status).toBe(416);
    await getDb().insert(uploads).values({ userId: s.admin.id, storageKey: key.join("/"), mime: upload.mime, width: 256, height: 256 });
    expect((await read(undefined, other.token)).status).toBe(200);
  });

  it("上传图片后编辑（JSON）；消除没有蒙版时报错", async () => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(await productImage("#336699", false))]), "photo"); // 没有类型，靠文件头识别
    const up = await uploadsRoute.POST(req("/api/v1/uploads", { form }));
    expect(up.status).toBe(201);
    const { upload } = await body(up);
    expect(upload).toMatchObject({ mime: "image/jpeg", width: 256, height: 256 });

    const res = await editsRoute.POST(
      req("/api/v1/edits", { json: { source: { kind: "upload", id: upload.id }, op: "upscale", ...s.image, scale: 2 } }),
    );
    expect(res.status).toBe(201);
    const { task } = await body(res);
    expect(task).toMatchObject({ tool: "edit", aspectRatio: null, edit: { op: "upscale", scale: 2, sourceResultId: null } });
    await drain();
    const done = (await body(await taskRoute.GET(req(`/api/v1/tasks/${task.id}`), ctx({ id: task.id })))).task;
    expect(done.status).toBe("succeeded");
    // Mock 放大后的尺寸由 Mock 自己决定，这里只检查放大了、比例不变
    expect(done.results[0].width).toBeGreaterThan(256);
    expect(done.results[0].height).toBe(done.results[0].width);

    const erase = await editsRoute.POST(req("/api/v1/edits", { json: { source: { kind: "upload", id: upload.id }, op: "erase", ...s.image } }));
    expect(erase.status).toBe(400);
    const bad = await editsRoute.POST(
      req("/api/v1/edits", { json: { source: { kind: "upload", id: upload.id }, op: "erase", ...s.image, mask: "!!!" } }),
    );
    expect(bad.status).toBe(400);
  });

  it("批量：创建矩阵批次并查看进度", async () => {
    const res = await batchesRoute.POST(
      req("/api/v1/batches", {
        json: {
          name: "接口批次",
          tool: "scene",
          ...s.image,
          productIds: [s.p1.id, s.p2.id],
          templateIds: [s.scene.id],
          aspectRatio: "1:1",
          countPerItem: 1,
        },
      }),
    );
    expect(res.status).toBe(201);
    const { batch } = await body(res);
    expect(batch).toMatchObject({ name: "接口批次", kind: "matrix" });
    let detail = (await body(await batchRoute.GET(req(`/api/v1/batches/${batch.id}`), ctx({ id: batch.id })))).batch;
    expect(detail.progress).toMatchObject({ total: 2, done: false });
    await drain();
    detail = (await body(await batchRoute.GET(req(`/api/v1/batches/${batch.id}`), ctx({ id: batch.id })))).batch;
    expect(detail.progress).toEqual({ total: 2, waiting: 0, running: 0, succeeded: 2, failed: 0, done: true });
    const rows = await getDb().select().from(tasks).where(eq(tasks.batchId, batch.id));
    expect(rows.every((t) => t.apiTokenId === tokenId)).toBe(true);
  });

  it("文件地址优先用 FEIAI_PUBLIC_URL，其次反向代理头", async () => {
    const { task } = await body(await tasksRoute.POST(req("/api/v1/tasks", { json: { tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 1 } })));
    await drain();
    const viaProxy = await taskRoute.GET(
      req(`/api/v1/tasks/${task.id}`, { headers: { "x-forwarded-host": "img.example.com", "x-forwarded-proto": "https" } }),
      ctx({ id: task.id }),
    );
    expect((await body(viaProxy)).task.results[0].url).toMatch(/^https:\/\/img\.example\.com\/api\/v1\/files\//);
    process.env.FEIAI_PUBLIC_URL = "https://feiai.example.com/";
    const viaEnv = await taskRoute.GET(req(`/api/v1/tasks/${task.id}`), ctx({ id: task.id }));
    expect((await body(viaEnv)).task.results[0].url).toMatch(/^https:\/\/feiai\.example\.com\/api\/v1\/files\//);
  });

  it("OpenAPI 文档公开可读，地址指向本站", async () => {
    const res = openapiRoute.GET(req("/api/v1/openapi.json", { token: null }));
    expect(res.status).toBe(200);
    const doc = await body(res);
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers[0].url).toBe(`${ORIGIN}/api/v1`);
  });
});

describe("远程 MCP（/api/mcp）", () => {
  let id = 0;
  async function rpc(method: string, params: unknown = {}, t: string | null = token) {
    const res = await mcpRoute.POST(
      new Request(`${ORIGIN}/api/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-06-18",
          ...(t ? { authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
      }),
    );
    return { status: res.status, json: res.status === 200 ? await res.json() : null };
  }

  it("没有 Token 返回 401", async () => {
    expect((await rpc("tools/list", {}, null)).status).toBe(401);
    expect((await rpc("tools/list", {}, `feiai_${"y".repeat(32)}`)).status).toBe(401);
  });

  it("音频和成片接口强制认证，拒绝定制音色和未知授权字段，MCP 可查报价", async () => {
    expect((await publicAudio.GET(req("/api/v1/audio", { token: null }))).status).toBe(401);
    const options = await body(await publicAudio.GET(req("/api/v1/audio")));
    expect(options).not.toHaveProperty("managed");
    expect(options).not.toHaveProperty("custom");
    const call = await rpc("tools/call", { name: "list_audio_models", arguments: {} });
    expect(JSON.parse(call.json.result.content[0].text)).toEqual(options);
    const json = { model: "a", voice: "managed:" + crypto.randomUUID(), cost: 1, language: "Auto", text: "test" };
    expect((await publicAudio.POST(req("/api/v1/audio", { method: "POST", json }))).status).toBe(403);
    expect((await publicAudio.POST(req("/api/v1/audio", { method: "POST", json: { ...json, brand: "test" } }))).status).toBe(400);
    expect((await publicFilms.POST(req("/api/v1/films", { method: "POST", token: null, json: {} }))).status).toBe(401);
  });

  it("initialize 和 tools/list：远程版不提供读写本地文件的工具", async () => {
    const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.json.result.serverInfo.name).toBe("feiai");
    const list = await rpc("tools/list");
    const names = list.json.result.tools.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual(MCP_TOOLS.filter((t) => !t.localOnly).map((t) => t.name).sort());
  });

  it("保存本地精修结果后可通过 MCP 核对商品参考、移除并归入批次", async () => {
    const productId = s.p1.id;
    const form = new FormData();
    form.set("body", JSON.stringify({ source: { kind: "product", id: productId }, step: { tool: "adjust", brightness: 65 } }));
    form.set("file", new Blob([new Uint8Array(await productImage("#336699", false))], {type: "image/png"}), "adjust.png");
    const saved = await localImages.POST(req("/api/v1/edits/local", { form }));
    expect(saved.status).toBe(201);
    const { task } = await body(saved);
    expect(task).toMatchObject({ productId, cost: 0 });
    const call = async (name: string, args: object) => {
      const res = await rpc("tools/call", { name, arguments: args });
      expect(res.json.result.isError, res.json.result.content[0].text).not.toBe(true);
      return JSON.parse(res.json.result.content[0].text);
    };
    const result = task.results[0].id;
    await call("confirm_product_reference", { productId, result, confirmed: true, angle: "正面" });
    const { items } = await call("list_product_references", { productId });
    expect(items).toMatchObject([{ angle: "正面", result }]);
    await call("remove_product_reference", { productId, ref: items[0].id });
    expect((await call("list_product_references", { productId })).items).toEqual([]);
    const batch = await call("group_retouch_results", { name: "精修确认", ids: [task.id] });
    expect(batch.id).toBeTruthy();
  });

  it("本地视频保存拒绝错误轨道，返回零点版本并支持分段下载", async () => {
    const json = { tool: "video", ...s.video, productId: s.p1.id, templateId: s.push.id, aspectRatio: "3:4", count: 1, duration: 5 };
    const { task } = await body(await tasksRoute.POST(req("/api/v1/tasks", { json })));
    await drain();
    const result = (await body(await taskRoute.GET(req("/api/v1/tasks/" + task.id), ctx({id: task.id})))).task.results[0];
    const read = (url: string, headers?: Record<string, string>) => {
      const path = new URL(url).pathname;
      return filesRoute.GET(req(path, { headers }), ctx({key: path.slice("/api/v1/files/".length).split("/")}));
    };
    const file = await (await read(result.url)).arrayBuffer();
    const submit = (audio: boolean) => {
      const form = new FormData();
      form.set("body", JSON.stringify({source: result.id, operation: audio ? "提取原声" : "视频静音", from: 0, to: 5}));
      form.set("file", new Blob([file], { type: audio ? "audio/webm" : "video/webm" }), "clip.webm");
      return localMedia.POST(req("/api/v1/media/local", { form }));
    };
    expect((await submit(true)).status).toBe(400);
    const saved = await submit(false);
    expect(saved.status).toBe(201);
    const version = (await body(saved)).task;
    expect(version).toMatchObject({ cost: 0, sourceResultId: result.id, mediaEdit: {operation: "视频静音"} });
    expect((await read(version.results[0].url, { range: "bytes=0-50" })).status).toBe(206);
    const compose = (sources:string[])=>{
      const form=new FormData();
      form.set("body",JSON.stringify({operation:"成片合成",from:0,to:5,sources}));
      form.set("file",new Blob([file],{type:"video/webm"}),"movie.webm");
      return localMedia.POST(req("/api/v1/media/local",{form}));
    };
    expect((await compose([])).status).toBe(400);
    expect((await compose([crypto.randomUUID()])).status).toBe(404);
    const movie=await compose([result.id]);
    expect(movie.status).toBe(201);
    expect((await body(movie)).task).toMatchObject({cost:0,composition:{sources:[result.id]},mediaEdit:{operation:"成片合成"}});
  });

  it("工具调用走同一套接口：查额度、提交生成（记下 Token）", async () => {
    const acct = await rpc("tools/call", { name: "get_account", arguments: {} });
    expect(JSON.parse(acct.json.result.content[0].text)).toMatchObject({ email: "member@test.local", credits: 500 });

    const gen = await rpc("tools/call", { name: "generate", arguments: { tool: "free", prompt: "陶瓷杯", wait_seconds: 0 } });
    const out = JSON.parse(gen.json.result.content[0].text);
    expect(out.task).toMatchObject({ status: "queued", tool: "free", model: "mock/mock-image" });
    const [row] = await getDb().select().from(tasks).where(eq(tasks.id, out.task.id));
    expect(row!.apiTokenId).toBe(tokenId);

    const erase = await rpc("tools/call", { name: "edit_image", arguments: { source: { kind: "product", id: s.p1.id }, op: "erase" } });
    expect(erase.json.result.isError).toBe(true);

    // Token 被吊销后，工具也不能再用
    await getDb().update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, tokenId));
    expect((await rpc("tools/call", { name: "get_account", arguments: {} })).status).toBe(401);
  });
});
