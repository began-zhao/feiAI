import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProviderError } from "../../src/providers/errors";
import { apiUrl, classify, loadImage, loadVideo, requestJson, sniffImage } from "../../src/providers/http";
import { arkProtocol, editSize } from "../../src/providers/protocols/ark";
import { dashscopeProtocol } from "../../src/providers/protocols/dashscope";
import { openaiChatImageProtocol, openaiImagesProtocol } from "../../src/providers/protocols/openai";
import type { EditRequest, GenerateImageRequest } from "../../src/providers/types";

// ---------- 假的 fetch：按顺序匹配路由，记录每次请求 ----------

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  json?: any;
  form?: FormData;
}
type Route = [RegExp, (call: Call) => Response | Promise<Response>];

let calls: Call[] = [];
function serve(...routes: Route[]) {
  calls = [];
  vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input),
      method: init.method ?? "GET",
      headers: Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
      json: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      form: init.body instanceof FormData ? init.body : undefined,
    };
    calls.push(call);
    const route = routes.find(([re]) => re.test(call.url));
    if (!route) throw new Error(`没有匹配的路由：${call.url}`);
    return route[1](call);
  });
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let PNG: Buffer;
let MP4: Buffer;
beforeAll(async () => {
  PNG = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#ff0000" } }).png().toBuffer();
  MP4 = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from("ftypisom0000", "latin1"), Buffer.alloc(16)]);
});
afterEach(() => vi.unstubAllGlobals());

const cfg = { baseUrl: "https://api.example.com/v1/", apiKey: "sk-test" };
const req = (over: Partial<GenerateImageRequest> = {}): GenerateImageRequest => ({ model: "m", prompt: "一只杯子", aspectRatio: "3:4", count: 1, references: [], ...over });

async function caught(p: Promise<unknown>): Promise<ProviderError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ProviderError);
    return e as ProviderError;
  }
  throw new Error("应该抛出 ProviderError");
}

describe("http 工具", () => {
  it("apiUrl：没有版本号时补 /v1，已有的保留", () => {
    expect(apiUrl("https://x.com", "/models")).toBe("https://x.com/v1/models");
    expect(apiUrl("https://x.com/v1/", "models")).toBe("https://x.com/v1/models");
    expect(apiUrl("https://ark.example.com/api/v3", "/images/generations")).toBe("https://ark.example.com/api/v3/images/generations");
    expect(apiUrl("https://g.example.com/v1beta", "/x")).toBe("https://g.example.com/v1beta/x");
  });

  it("classify：审核 > 鉴权 > 限流 > 服务异常 > 参数错误", () => {
    expect(classify(400, "Input text may contain sensitive information").code).toBe("content_policy");
    expect(classify(500, "x", "content_filter").code).toBe("content_policy");
    expect(classify(401, "bad key").code).toBe("auth");
    expect(classify(403, "forbidden").code).toBe("auth");
    expect(classify(429, "slow down").code).toBe("rate_limited");
    expect(classify(502, "bad gateway").code).toBe("upstream");
    expect(classify(400, "bad size").code).toBe("invalid_request");
    expect(classify(429, "").retryable).toBe(true);
    expect(classify(400, "").retryable).toBe(false);
  });

  it("requestJson：带上 Key，200 里带 error 也算失败，非 JSON 的错误页能识别", async () => {
    serve(
      [/ok$/, () => json({ hello: 1 })],
      [/err200$/, () => json({ error: { message: "quota exceeded", code: "rate_limit" } })],
      [/html$/, () => new Response("<html>Bad Gateway</html>", { status: 502 })],
      [/garbage$/, () => new Response("not json", { status: 200 })],
    );
    expect(await requestJson("https://x/ok", { apiKey: "k" })).toEqual({ hello: 1 });
    expect(calls[0]!.headers.authorization).toBe("Bearer k");
    expect((await caught(requestJson("https://x/err200", {}))).message).toBe("quota exceeded");
    const html = await caught(requestJson("https://x/html", {}));
    expect(html.code).toBe("upstream");
    expect(html.message).toContain("HTTP 502");
    expect((await caught(requestJson("https://x/garbage", {}))).message).toBe("供应商返回的不是 JSON");
  });

  it("requestJson：网络错误归为 upstream（会重试）", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    const e = await caught(requestJson("https://x", {}));
    expect(e.code).toBe("upstream");
    expect(e.message).toContain("fetch failed");
  });

  it("sniffImage / loadImage：base64、data URL、链接，非图片报错", async () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(Buffer.from("GIF89a....."))).toBeNull();
    expect((await loadImage({ b64: PNG.toString("base64") })).mime).toBe("image/png");
    expect((await loadImage({ url: `data:image/png;base64,${PNG.toString("base64")}` })).data.equals(PNG)).toBe(true);
    serve([/img\.png$/, () => new Response(new Uint8Array(PNG))], [/text$/, () => new Response("hello")], [/gone$/, () => new Response("", { status: 404 })]);
    expect((await loadImage({ url: "https://cdn/img.png" })).mime).toBe("image/png");
    expect((await caught(loadImage({ url: "https://cdn/text" }))).message).toContain("不是 PNG");
    expect((await caught(loadImage({ url: "https://cdn/gone" }))).message).toContain("HTTP 404");
    expect((await caught(loadImage({}))).message).toBe("供应商没有返回图片");
  });

  it("下载结果时读响应体超时，报成可重试的 upstream 错误并说明原因", async () => {
    // 响应头很快回来，但响应体读到一半超时（实测百炼的结果存储有时只有十几 KB/s）
    serve([/slow\.png$/, () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")) }) as unknown as Response]);
    const e = await caught(loadImage({ url: "https://cdn/slow.png" }));
    expect(e.code).toBe("upstream");
    expect(e.retryable).toBe(true);
    expect(e.message).toBe("下载生成结果失败：180 秒内没有下载完，供应商的存储可能太慢");
  });

  it("loadVideo：只接受 MP4", async () => {
    serve([/v\.mp4$/, () => new Response(new Uint8Array(MP4))], [/x\.webm$/, () => new Response(new Uint8Array(PNG))]);
    expect((await loadVideo("https://cdn/v.mp4")).mime).toBe("video/mp4");
    expect((await caught(loadVideo("https://cdn/x.webm"))).message).toContain("不是 MP4");
    expect((await caught(loadVideo(undefined))).message).toBe("供应商没有返回视频");
  });
});

describe("方舟", () => {
  const ark = { baseUrl: "https://ark.example.com/api/v3", apiKey: "ak" };

  it("出图：每张一个请求，参考图转 data URL，seed 逐张加一，尺寸按比例", async () => {
    serve([/images\/generations$/, () => json({ data: [{ b64_json: PNG.toString("base64"), size: "1728x2304" }] })]);
    const out = await arkProtocol.submit(ark, req({ count: 2, seed: 7, references: [{ data: PNG, mime: "image/png" }] }));
    expect(out.kind).toBe("done");
    if (out.kind !== "done") return;
    expect(out.files).toHaveLength(2);
    expect(out.files[0]).toMatchObject({ mime: "image/png", width: 1728, height: 2304 });
    expect(calls.map((c) => c.json.seed).sort()).toEqual([7, 8]);
    expect(calls[0]!.json).toMatchObject({ model: "m", size: "1728x2304", response_format: "b64_json", watermark: false });
    expect(calls[0]!.json.image).toMatch(/^data:image\/png;base64,/);
  });

  it("视频：每条一个任务，首帧 role 为 first_frame，轮询全部成功后下载", async () => {
    let n = 0;
    serve(
      [/tasks$/, () => json({ id: `cgt-${++n}` })],
      [/tasks\/cgt-1$/, () => json({ id: "cgt-1", status: "succeeded", content: { video_url: "https://cdn/a.mp4" } })],
      [/tasks\/cgt-2$/, () => json({ id: "cgt-2", status: "running" })],
      [/tasks\/cgt-3$/, () => json({ id: "cgt-3", status: "failed" })],
      [/\.mp4$/, () => new Response(new Uint8Array(MP4))],
    );
    const video = { duration: 10, audio: true };
    const sub = await arkProtocol.submit(ark, req({ count: 2, video, references: [{ data: PNG, mime: "image/png" }] }));
    expect(sub).toEqual({ kind: "pending", providerTaskId: "cgt-1,cgt-2", pollAfterMs: 8000 });
    expect(calls[0]!.json).toMatchObject({ ratio: "adaptive", duration: 10, generate_audio: true });
    expect(calls[0]!.json.content[1]).toMatchObject({ type: "image_url", role: "first_frame" });

    const pending = await arkProtocol.poll!(ark, "cgt-1,cgt-2", req({ video }));
    expect(pending.kind).toBe("pending");
    const done = await arkProtocol.poll!(ark, "cgt-1,cgt-3", req({ video }));
    expect(done.kind === "done" && done.files[0]!.mime).toBe("video/mp4");
  });

  it("视频任务失败：审核类错误不重试", async () => {
    serve([/tasks\/x$/, () => json({ id: "x", status: "failed", error: { code: "OutputVideoSensitiveContentDetected", message: "视频审核未通过" } })]);
    const e = await caught(arkProtocol.poll!(ark, "x", req({ video: { duration: 5, audio: false } })));
    expect(e.code).toBe("content_policy");
  });

  it("视频没有首帧直接报参数错误", async () => {
    const e = await caught(arkProtocol.submit(ark, req({ video: { duration: 5, audio: false } })));
    expect(e.code).toBe("invalid_request");
  });
});

describe("OpenAI 兼容 · Images", () => {
  it("没有参考图走 generations；gpt-image 用它支持的尺寸，不传 response_format", async () => {
    serve([/generations$/, () => json({ data: [{ b64_json: PNG.toString("base64") }] })]);
    await openaiImagesProtocol.submit(cfg, req({ model: "gpt-image-1", aspectRatio: "16:9" }));
    expect(calls[0]!.url).toBe("https://api.example.com/v1/images/generations");
    expect(calls[0]!.json).toEqual({ model: "gpt-image-1", prompt: "一只杯子", n: 1, size: "1536x1024" });
  });

  it("有参考图走 edits（multipart），多张时字段名是 image[]", async () => {
    serve([/edits$/, () => json({ data: [{ url: `data:image/png;base64,${PNG.toString("base64")}` }] })]);
    const refs = [
      { data: PNG, mime: "image/png" },
      { data: PNG, mime: "image/png" },
    ];
    const out = await openaiImagesProtocol.submit(cfg, req({ model: "flux-kontext", references: refs, count: 2 }));
    expect(out.kind === "done" && out.files).toHaveLength(2);
    const form = calls[0]!.form!;
    expect(form.getAll("image[]")).toHaveLength(2);
    expect(form.get("size")).toBe("1728x2304");
    expect(form.get("response_format")).toBe("b64_json");
  });

  it("discover：去重排序", async () => {
    serve([/models$/, () => json({ data: [{ id: "b" }, { id: "a" }, { id: "b" }, {}] })]);
    expect(await openaiImagesProtocol.discover!(cfg)).toEqual(["a", "b"]);
  });
});

describe("OpenAI 兼容 · Chat 出图", () => {
  const b64 = () => `data:image/png;base64,${PNG.toString("base64")}`;

  it("从 message.images、image_url 内容块、Markdown 链接里取图", async () => {
    for (const message of [
      { images: [{ type: "image_url", image_url: { url: b64() } }] },
      { content: [{ type: "image_url", image_url: { url: b64() } }] },
      { content: `好的：![result](${b64()})` },
    ]) {
      serve([/chat\/completions$/, () => json({ choices: [{ message }] })]);
      const out = await openaiChatImageProtocol.submit(cfg, req());
      expect(out.kind === "done" && out.files[0]!.mime).toBe("image/png");
      expect(calls[0]!.json).toMatchObject({ modalities: ["image", "text"], image_config: { aspect_ratio: "3:4" } });
    }
  });

  it("模型拒绝时归为审核失败；没给图时报 upstream", async () => {
    serve([/chat/, () => json({ choices: [{ finish_reason: "content_filter", message: { content: null } }] })]);
    expect((await caught(openaiChatImageProtocol.submit(cfg, req()))).code).toBe("content_policy");
    serve([/chat/, () => json({ choices: [{ message: { content: "我画不了" } }] })]);
    expect((await caught(openaiChatImageProtocol.submit(cfg, req()))).code).toBe("upstream");
  });
});

describe("百炼万相视频", () => {
  const dash = { baseUrl: "https://dashscope.example.com", apiKey: "dk" };
  const video = { duration: 5, audio: false };
  const frame = () => [{ data: PNG, mime: "image/png" }];

  it("新模型用 input.media，旧模型用 input.img_url；异步请求头；只填域名时补 /api/v1", async () => {
    serve([/video-synthesis$/, () => json({ output: { task_id: "t1", task_status: "PENDING" } })]);
    await dashscopeProtocol.submit(dash, req({ model: "wan2.7-i2v", video, references: frame(), seed: 2147483646, count: 2 }));
    expect(calls[0]!.url).toBe("https://dashscope.example.com/api/v1/services/aigc/video-generation/video-synthesis");
    expect(calls[0]!.headers["x-dashscope-async"]).toBe("enable");
    expect(calls[0]!.json.input.media[0]).toMatchObject({ type: "first_frame" });
    // seed 不超过 int32
    expect(calls.map((c) => c.json.parameters.seed).sort()).toEqual([0, 2147483646]);

    serve([/video-synthesis$/, () => json({ output: { task_id: "t2" } })]);
    await dashscopeProtocol.submit(dash, req({ model: "wan2.2-i2v-flash", video, references: frame() }));
    expect(calls[0]!.json.input.img_url).toMatch(/^data:image\/png/);
    expect(calls[0]!.json.parameters.audio).toBeUndefined();

    serve([/video-synthesis$/, () => json({ output: { task_id: "t3" } })]);
    await dashscopeProtocol.submit(dash, req({ model: "wan2.6-i2v-flash", video, references: frame() }));
    expect(calls[0]!.json.parameters.audio).toBe(false);
  });

  it("轮询：全部成功才下载；失败带上百炼的错误", async () => {
    serve(
      [/tasks\/ok$/, () => json({ output: { task_status: "SUCCEEDED", video_url: "https://oss/v.mp4" } })],
      [/tasks\/run$/, () => json({ output: { task_status: "RUNNING" } })],
      [/tasks\/bad$/, () => json({ output: { task_status: "FAILED", code: "InvalidParameter", message: "图片尺寸不符合要求" } })],
      [/v\.mp4$/, () => new Response(new Uint8Array(MP4))],
    );
    expect((await dashscopeProtocol.poll!(dash, "ok,run", req({ video }))).kind).toBe("pending");
    expect((await dashscopeProtocol.poll!(dash, "bad,run", req({ video }))).kind).toBe("pending");
    const done = await dashscopeProtocol.poll!(dash, "bad,ok", req({ video }));
    expect(done.kind === "done" && done.files).toHaveLength(1);
    const e = await caught(dashscopeProtocol.poll!(dash, "bad", req({ video })));
    expect([e.code, e.message]).toEqual(["invalid_request", "图片尺寸不符合要求"]);
  });

  it("不是出图模型时不能出图", async () => {
    const e = await caught(dashscopeProtocol.submit(dash, req({ model: "wan2.6-i2v" })));
    expect([e.code, e.message]).toEqual(["invalid_request", "wan2.6-i2v 不是百炼的出图模型（支持 qwen-image、wan2.6-image、wan2.7-image）"]);
  });
});

describe("百炼千问 / 万相出图", () => {
  const dash = { baseUrl: "https://dashscope.example.com/api/v1", apiKey: "dk" };
  const choices = (...urls: string[]) => ({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: urls.map((image) => ({ type: "image", image })) } }] });
  let TRANSPARENT: Buffer;
  beforeAll(async () => {
    TRANSPARENT = await sharp({ create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0 } } }).png().toBuffer();
  });

  it("异步模型：商品图铺白底转 JPEG，按比例传像素尺寸，n 等于张数", async () => {
    serve([/image-generation\/generation$/, () => json({ output: { task_id: "g1", task_status: "PENDING" }, request_id: "r" })]);
    const out = await dashscopeProtocol.submit(
      dash,
      req({ model: "wan2.7-image", prompt: "木桌上的杯子", count: 3, seed: 2147483650, references: [{ data: TRANSPARENT, mime: "image/png" }, { data: PNG, mime: "image/png" }] }),
    );
    expect(out).toEqual({ kind: "pending", providerTaskId: "gen:1248*1664:g1", pollAfterMs: 5000 });
    expect(calls[0]!.url).toBe("https://dashscope.example.com/api/v1/services/aigc/image-generation/generation");
    expect(calls[0]!.headers["x-dashscope-async"]).toBe("enable");
    const content = calls[0]!.json.input.messages[0].content;
    expect(calls[0]!.json.input.messages[0].role).toBe("user");
    expect(content).toHaveLength(3);
    expect(content[0].image).toMatch(/^data:image\/jpeg;base64,/);
    expect(content[2]).toEqual({ text: "木桌上的杯子" });
    expect(calls[0]!.json.parameters).toEqual({ n: 3, size: "1248*1664", watermark: false, seed: 3 });
    // 透明处铺成了白色
    const flat = await sharp(Buffer.from(content[0].image.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
    expect(flat.info.channels).toBe(3);
    expect([...flat.data.subarray(0, 3)].every((v) => v > 245)).toBe(true);
  });

  it("轮询：下载所有图片；审核失败归为 content_policy；还在跑时继续等", async () => {
    serve(
      [/tasks\/run$/, () => json({ output: { task_id: "run", task_status: "RUNNING" } })],
      [/tasks\/ok$/, () => json({ output: { task_id: "ok", task_status: "SUCCEEDED", finished: true, ...choices("https://oss/a.png", "https://oss/a.png") }, usage: { image_count: 2 } })],
      [/tasks\/bad$/, () => json({ output: { task_id: "bad", task_status: "FAILED", code: "DataInspectionFailed", message: "Input data may contain inappropriate content." } })],
      [/a\.png$/, () => new Response(new Uint8Array(PNG))],
    );
    expect(await dashscopeProtocol.poll!(dash, "gen:1472*1472:run", req())).toEqual({ kind: "pending", providerTaskId: "gen:1472*1472:run", pollAfterMs: 3000 });
    const done = await dashscopeProtocol.poll!(dash, "gen:1472*1472:ok", req());
    expect(done.kind === "done" && done.files.map((f) => f.mime)).toEqual(["image/png", "image/png"]);
    expect((await caught(dashscopeProtocol.poll!(dash, "gen:1472*1472:bad", req()))).code).toBe("content_policy");
  });

  it("qwen-image-2.0 走同步接口，直接返回图片；支持 data URL 结果", async () => {
    serve([/multimodal-generation\/generation$/, () => json({ output: choices(`data:image/png;base64,${PNG.toString("base64")}`), usage: { image_count: 1 } })]);
    const out = await dashscopeProtocol.submit(dash, req({ model: "qwen-image-2.0-pro", aspectRatio: "16:9" }));
    expect(out.kind === "done" && out.files).toHaveLength(1);
    expect(calls[0]!.headers["x-dashscope-async"]).toBeUndefined();
    expect(calls[0]!.json.parameters.size).toBe("1968*1104");
    // 没有参考图时 content 只有文字
    expect(calls[0]!.json.input.messages[0].content).toEqual([{ text: "一只杯子" }]);
  });

  it("qwen-image-3.0 走异步；同步接口报错时带上百炼的错误码", async () => {
    serve([/image-generation\/generation$/, () => json({ output: { task_id: "g3" } })]);
    await dashscopeProtocol.submit(dash, req({ model: "qwen-image-3.0-pro" }));
    expect(calls[0]!.url).toMatch(/image-generation\/generation$/);

    serve([/multimodal-generation/, () => json({ code: "InvalidApiKey", message: "Invalid API-key provided.", request_id: "r" }, 401)]);
    const e = await caught(dashscopeProtocol.submit(dash, req({ model: "qwen-image-2.0" })));
    expect([e.code, e.message]).toEqual(["auth", "Invalid API-key provided."]);
  });

  it("张数超过模型上限时直接报错", async () => {
    const e = await caught(dashscopeProtocol.submit(dash, req({ model: "wan2.7-image-pro", count: 5 })));
    expect(e.message).toBe("wan2.7-image-pro 一次最多生成 4 张");
  });

  it("多张独立请求部分失败时保留成功的结果，不整组重提", async () => {
    serve([/images\/generations$/, () => calls.length === 1
      ? json({ data: [{ b64_json: PNG.toString("base64") }] })
      : json({ error: "限流" }, 429)]);
    const out = await openaiImagesProtocol.submit(cfg, req({ count: 2 }));
    expect(out).toMatchObject({ kind: "done", files: [{ mime: "image/png" }] });
    expect(calls).toHaveLength(2);
  });

  it("指令编辑：传原图和指令，输出按原图比例和所选张数；不支持涂抹类编辑", async () => {
    serve([/image-generation\/generation$/, () => json({ output: { task_id: "e" } })]);
    await dashscopeProtocol.submit(dash, editReq({ op: "instruct", width: 2000, height: 1000 }, { model: "qwen-image-3.0", prompt: "把背景换成海边", count: 2 }));
    const body = calls[0]!.json;
    expect(body.input.messages[0].content).toEqual([{ image: expect.stringMatching(/^data:image\/png;base64,/) }, { text: "把背景换成海边" }]);
    expect(body.parameters).toMatchObject({ n: 2, size: "2080*1040" });

    serve([/image-generation\/generation$/, () => json({ output: { task_id: "e" } })]);
    await dashscopeProtocol.submit(dash, editReq({ op: "remove_text" }, { model: "wan2.7-image", prompt: "", count: 3 }));
    expect(calls[0]!.json.parameters.n).toBe(3);
    expect(calls[0]!.json.input.messages[0].content[1].text).toContain("文字");

    expect((await caught(dashscopeProtocol.submit(dash, editReq({ op: "erase", mask: PNG }, { model: "wan2.7-image" })))).code).toBe("invalid_request");
  });

  it("拉取模型列表：走 OpenAI 兼容接口，只保留出图、出视频相关的模型", async () => {
    serve([/compatible-mode\/v1\/models$/, () => json({ data: [{ id: "qwen-plus" }, { id: "wan2.7-image" }, { id: "qwen-image-2.0" }, { id: "wan2.6-i2v" }] })]);
    expect(await dashscopeProtocol.discover!(dash)).toEqual(["qwen-image-2.0", "wan2.6-i2v", "wan2.7-image"]);
    expect(calls[0]!.url).toBe("https://dashscope.example.com/compatible-mode/v1/models");
    expect(calls[0]!.headers.authorization).toBe("Bearer dk");
  });
});

// ---------- 图片编辑 ----------

const editReq = (edit: Partial<EditRequest> & Pick<EditRequest, "op">, over: Partial<GenerateImageRequest> = {}): GenerateImageRequest => {
  const e: EditRequest = { image: { data: PNG, mime: "image/png" }, width: 4, height: 4, ...edit };
  return req({ references: [e.image], edit: e, ...over });
};

describe("百炼万相图像编辑", () => {
  const dash = { baseUrl: "https://dashscope.example.com/api/v1", apiKey: "dk" };

  it("各操作对应的 function 和参数；蒙版和原图都是 data URL", async () => {
    serve([/image-synthesis$/, () => json({ output: { task_id: "e1", task_status: "PENDING" } })]);
    const out = await dashscopeProtocol.submit(dash, editReq({ op: "erase", mask: PNG }, { model: "wanx2.1-imageedit", prompt: "移除", count: 2 }));
    expect(out).toEqual({ kind: "pending", providerTaskId: "img:e1", pollAfterMs: 5000 });
    expect(calls[0]!.url).toBe("https://dashscope.example.com/api/v1/services/aigc/image2image/image-synthesis");
    expect(calls[0]!.headers["x-dashscope-async"]).toBe("enable");
    expect(calls[0]!.json).toMatchObject({
      model: "wanx2.1-imageedit",
      input: { function: "description_edit_with_mask", prompt: "移除" },
      parameters: { n: 2, watermark: false },
    });
    expect(calls[0]!.json.input.base_image_url).toMatch(/^data:image\/png;base64,/);
    expect(calls[0]!.json.input.mask_image_url).toMatch(/^data:image\/png;base64,/);

    serve([/image-synthesis$/, () => json({ output: { task_id: "e2" } })]);
    await dashscopeProtocol.submit(dash, editReq({ op: "outpaint", expand: { top: 0.5, bottom: 0, left: 0.25, right: 1.5 } }));
    expect(calls[0]!.json.input.function).toBe("expand");
    expect(calls[0]!.json.parameters).toMatchObject({ top_scale: 1.5, bottom_scale: 1, left_scale: 1.25, right_scale: 2 });

    serve([/image-synthesis$/, () => json({ output: { task_id: "e3" } })]);
    await dashscopeProtocol.submit(dash, editReq({ op: "upscale", scale: 4 }, { count: 3 }));
    expect(calls[0]!.json.input.function).toBe("super_resolution");
    expect(calls[0]!.json.parameters).toMatchObject({ upscale_factor: 4, n: 1 });

    serve([/image-synthesis$/, () => json({ output: { task_id: "e4" } })]);
    await dashscopeProtocol.submit(dash, editReq({ op: "remove_text" }, { prompt: "" }));
    expect(calls[0]!.json.input).toMatchObject({ function: "remove_watermark" });
    expect(calls[0]!.json.input.prompt.length).toBeGreaterThan(0);

    expect((await caught(dashscopeProtocol.submit(dash, editReq({ op: "cutout" })))).code).toBe("invalid_request");
  });

  it("轮询图片任务：下载成功的图；全部失败时带上百炼的原因", async () => {
    serve(
      [/tasks\/run$/, () => json({ output: { task_status: "RUNNING" } })],
      [/tasks\/ok$/, () => json({ output: { task_status: "SUCCEEDED", results: [{ url: "https://oss/a.png" }, { code: "DataInspectionFailed", message: "x" }] } })],
      [/tasks\/bad$/, () => json({ output: { task_status: "SUCCEEDED", results: [{ code: "DataInspectionFailed", message: "输出图片可能包含敏感内容" }] } })],
      [/a\.png$/, () => new Response(new Uint8Array(PNG))],
    );
    const r = editReq({ op: "instruct" });
    expect((await dashscopeProtocol.poll!(dash, "img:run", r)).kind).toBe("pending");
    const done = await dashscopeProtocol.poll!(dash, "img:ok", r);
    expect(done.kind === "done" && done.files.length).toBe(1);
    expect((await caught(dashscopeProtocol.poll!(dash, "img:bad", r))).code).toBe("content_policy");
  });
});

describe("OpenAI 兼容的编辑", () => {
  it("gpt-image：带蒙版走 edits，蒙版转成透明格式，尺寸 auto", async () => {
    serve([/images\/edits$/, () => json({ data: [{ b64_json: PNG.toString("base64") }] })]);
    const mask = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#ffffff" } }).png().toBuffer();
    const out = await openaiImagesProtocol.submit(cfg, editReq({ op: "inpaint", mask }, { model: "gpt-image-1", count: 2 }));
    expect(out.kind === "done" && out.files).toHaveLength(2);
    const form = calls[0]!.form!;
    expect([form.get("size"), form.get("response_format"), form.get("n")]).toEqual(["auto", null, "1"]);
    const sent = Buffer.from(await (form.get("mask") as Blob).arrayBuffer());
    const { data } = await sharp(sent).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });

  it("扩图：原图放进扩大的画布再当局部重绘；不是 gpt-image 时不支持带蒙版的操作", async () => {
    serve([/images\/edits$/, () => json({ data: [{ b64_json: PNG.toString("base64") }] })]);
    await openaiImagesProtocol.submit(cfg, editReq({ op: "outpaint", expand: { top: 0, bottom: 0, left: 0.5, right: 0.5 } }, { model: "gpt-image-1" }));
    const img = Buffer.from(await (calls[0]!.form!.get("image") as Blob).arrayBuffer());
    expect((await sharp(img).metadata()).width).toBe(8);
    expect(calls[0]!.form!.get("mask")).toBeInstanceOf(Blob);
    expect((await caught(openaiImagesProtocol.submit(cfg, editReq({ op: "erase", mask: PNG }, { model: "flux-kontext" })))).code).toBe("invalid_request");
    // 指令编辑：只传原图，按原图比例传像素尺寸
    serve([/images\/edits$/, () => json({ data: [{ b64_json: PNG.toString("base64") }] })]);
    await openaiImagesProtocol.submit(cfg, editReq({ op: "instruct", width: 1600, height: 900 }, { model: "flux-kontext" }));
    expect([calls[0]!.form!.get("size"), calls[0]!.form!.get("mask")]).toEqual(["2560x1440", null]);
  });

  it("Chat 出图：指令编辑带上原图，比例跟随原图；带蒙版的操作拒绝", async () => {
    serve([/chat\/completions$/, () => json({ choices: [{ message: { images: [{ image_url: { url: `data:image/png;base64,${PNG.toString("base64")}` } }] } }] })]);
    await openaiChatImageProtocol.submit(cfg, editReq({ op: "instruct", width: 900, height: 1600 }));
    expect(calls[0]!.json.image_config).toEqual({ aspect_ratio: "9:16" });
    expect(calls[0]!.json.messages[0].content[1].image_url.url).toMatch(/^data:image\/png/);
    expect((await caught(openaiChatImageProtocol.submit(cfg, editReq({ op: "erase", mask: PNG }))))).toBeInstanceOf(ProviderError);
  });
});

describe("方舟的编辑", () => {
  it("指令编辑：原图作为参考图，尺寸按原图比例（总像素约 2048²）", async () => {
    serve([/images\/generations$/, () => json({ data: [{ b64_json: PNG.toString("base64") }] })]);
    await arkProtocol.submit({ baseUrl: "https://ark.example.com/api/v3", apiKey: "k" }, editReq({ op: "remove_text", width: 1000, height: 1500 }));
    expect(calls[0]!.json.size).toBe(editSize(1000, 1500));
    expect(editSize(1000, 1500)).toBe("1680x2512");
    expect(calls[0]!.json.image).toMatch(/^data:image\/png/);
    expect((await caught(arkProtocol.submit({ baseUrl: "https://ark.example.com", apiKey: "k" }, editReq({ op: "upscale" }))))).toBeInstanceOf(ProviderError);
  });
});

// ---------- 回放真实百炼响应（test/recorded/dashscope.json，2026-12-10 用真实 Key 录制） ----------

describe("百炼契约：回放真实响应", () => {
  const rec = JSON.parse(readFileSync(new URL("../recorded/dashscope.json", import.meta.url), "utf8")) as Record<string, { status: number; body: unknown }>;
  const reply = (name: string) => () => json(rec[name]!.body, rec[name]!.status);
  const oss = [/dashscope-result\.oss\.example\.com/, () => new Response(new Uint8Array(PNG))] as Route;
  const dash = { baseUrl: "https://dashscope.aliyuncs.com/api/v1", apiKey: "dk" };

  it("模型列表：只留下出图、出视频的模型", async () => {
    serve([/compatible-mode\/v1\/models$/, reply("models")]);
    const models = await dashscopeProtocol.discover!(dash);
    expect(models).toContain("qwen-image-2.0");
    expect(models).toContain("wan2.7-image-pro");
    expect(models.some((m) => /MiniMax|qwen-plus|deepseek/i.test(m))).toBe(false);
  });

  it("Key 无效：两种错误格式都归为 auth；模型不存在归为参数错误", async () => {
    serve([/models$/, reply("badKeyCompat")]);
    expect((await caught(dashscopeProtocol.discover!(dash))).code).toBe("auth");
    serve([/multimodal-generation/, reply("badKeyNative")]);
    expect((await caught(dashscopeProtocol.submit(dash, req({ model: "qwen-image-2.0" })))).code).toBe("auth");
    serve([/multimodal-generation/, reply("modelNotExist")]);
    const e = await caught(dashscopeProtocol.submit(dash, req({ model: "qwen-image-0.0-nope" })));
    expect(e.code).toBe("invalid_request");
    expect(e.message).toContain("Model not exist");
  });

  it("qwen-image-2.0 同步出图", async () => {
    serve([/multimodal-generation\/generation$/, reply("qwenSyncSucceeded")], oss);
    const out = await dashscopeProtocol.submit(dash, req({ model: "qwen-image-2.0", references: [{ data: PNG, mime: "image/png" }] }));
    expect(out.kind === "done" && out.files.map((f) => f.mime)).toEqual(["image/png"]);
  });

  it("wan2.7-image 异步：创建 → 运行中 → 成功", async () => {
    serve([/image-generation\/generation$/, reply("imageAsyncCreated")]);
    const sub = await dashscopeProtocol.submit(dash, req({ model: "wan2.7-image", aspectRatio: "1:1" }));
    expect(sub).toEqual({ kind: "pending", providerTaskId: "gen:1472*1472:63008f1f-815c-44a5-ac47-965c02e69bd2", pollAfterMs: 5000 });
    serve([/tasks\//, reply("imageAsyncRunning")]);
    expect((await dashscopeProtocol.poll!(dash, "gen:1472*1472:x", req())).kind).toBe("pending");
    serve([/tasks\//, reply("imageAsyncSucceeded")], oss);
    const done = await dashscopeProtocol.poll!(dash, "gen:1472*1472:x", req());
    expect(done.kind === "done" && done.files).toHaveLength(1);
  });

  it("万相图像编辑：创建 → 运行中 → 成功（结果在 output.results）", async () => {
    serve([/image-synthesis$/, reply("imageEditCreated")]);
    const sub = await dashscopeProtocol.submit(dash, editReq({ op: "erase", mask: PNG }, { model: "wanx2.1-imageedit" }));
    expect(sub).toEqual({ kind: "pending", providerTaskId: "img:5eaca0a7-4d74-4ee4-8f5e-b46d917a638e", pollAfterMs: 5000 });
    serve([/tasks\//, reply("imageEditRunning")]);
    expect((await dashscopeProtocol.poll!(dash, "img:x", req())).kind).toBe("pending");
    serve([/tasks\//, reply("imageEditSucceeded")], oss);
    const done = await dashscopeProtocol.poll!(dash, "img:x", req());
    expect(done.kind === "done" && done.files).toHaveLength(1);
  });

  it("图生视频：创建 → 运行中 → 成功（视频在 output.video_url）", async () => {
    const video = { duration: 5, audio: false };
    serve([/video-synthesis$/, reply("videoCreated")]);
    const sub = await dashscopeProtocol.submit(dash, req({ model: "wan2.2-i2v-flash", video, references: [{ data: PNG, mime: "image/png" }] }));
    expect(sub.kind === "pending" && sub.providerTaskId).toBe("6a6b6929-0e45-44b0-a6f2-cbfe2a04c338");
    serve([/tasks\//, reply("videoRunning")]);
    expect((await dashscopeProtocol.poll!(dash, "v", req({ video }))).kind).toBe("pending");
    serve([/tasks\//, reply("videoSucceeded")], [/dashscope-result\.oss\.example\.com/, () => new Response(new Uint8Array(MP4))]);
    const done = await dashscopeProtocol.poll!(dash, "v", req({ video }));
    expect(done.kind === "done" && done.files[0]!.mime).toBe("video/mp4");
  });
});
