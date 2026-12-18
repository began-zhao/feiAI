import sharp from "sharp";
import { ProviderError } from "../errors";
import { editPrompt } from "../../edit/ops";
import { classify, collectOutputs, loadImage, loadVideo, requestJson, toDataUrl } from "../http";
import type { AspectRatio, ChannelConfig, EditRequest, GenerateImageRequest, GeneratedFile, Protocol, ReferenceImage, SubmitOutcome } from "../types";

/**
 * 阿里云百炼（DashScope）。
 *
 * 出图 · 千问 qwen-image（2.0 / 2.1 / 3.0）和万相 wan2.6-image / wan2.7-image：
 * 同一种请求格式，input.messages[0].content 里放 0～N 张 {image}（商品图、参考图）和一段 {text}，
 * 结果在 output.choices[].message.content[].image（PNG 链接，24 小时有效，完成后立即转存）。
 * - 支持异步的模型（qwen-image-2.1 / 3.0、wan2.6 / 2.7-image）走 POST {base}/services/aigc/image-generation/generation
 *   （X-DashScope-Async: enable），GET {base}/tasks/{task_id} 查询。异步不怕 worker 重启，也不会因为超时重试而重复扣费。
 * - qwen-image-2.0 只有同步接口：POST {base}/services/aigc/multimodal-generation/generation，直接返回结果。
 * 有参考图时输出比例默认跟随最后一张图，所以这里总是传像素尺寸（宽*高）按所选比例出图。
 * 参考图不能带透明通道（万相会报错），先铺白底转成 JPEG。指令编辑、去文字也用这两个系列（传原图 + 指令）。
 *
 * 图片编辑 · 万相通用图像编辑（wanx2.1-imageedit）：
 * POST {base}/services/aigc/image2image/image-synthesis（异步），input.function 选功能：
 * description_edit_with_mask（消除、局部重绘，mask 白色是要改的区域，和原图同尺寸）、expand（扩图，四边 1～2 倍）、
 * super_resolution（高清放大 upscale_factor 1～4）、description_edit（指令编辑）、remove_watermark（去文字水印）。
 * 图片以 data URL 传入，边长 512～4096，10MB 以内（worker 已经缩放好）。结果链接 24 小时内有效，完成后立即转存。
 *
 * 图生视频 · 通义万相（基于首帧）。
 * POST {base}/services/aigc/video-generation/video-synthesis（请求头 X-DashScope-Async: enable）创建任务，
 * GET {base}/tasks/{task_id} 查询，video_url 24 小时内有效，完成后立即转存。
 *
 * 两种请求格式：wan2.7 及以后用 input.media（[{ type: "first_frame", url }]），
 * wan2.6 及更早用 input.img_url。首帧以 data URL 传入，已经裁成所选比例并铺了白底。
 * 输出比例跟随首帧，边长会被模型取整到 16 的倍数。
 */

/** 用户可能只填域名（含工作空间域名 xxx.cn-beijing.maas.aliyuncs.com），补上 /api/v1。 */
function base(cfg: ChannelConfig): string {
  const b = cfg.baseUrl.trim().replace(/\/+$/, "");
  return /\/api\/v\d+$/.test(b) ? b : `${b}/api/v1`;
}

const isLegacy = (model: string) => /^wanx?2\.[0-6](?!\d)/i.test(model);

/** 千问 / 万相的多模态出图模型（参考图 + 文字）。 */
export const isImageModel = (model: string) => /^(qwen-image|wan2\.[6-9]-image)/i.test(model);
/** 支持异步接口的出图模型；其余（qwen-image-2.0）走同步接口。 */
const supportsAsync = (model: string) => /^(qwen-image-(2\.[1-9]|[3-9])|wan2\.[6-9]-image)/i.test(model);
/** 一次请求最多出几张：万相 4 张，千问 6 张 */
const maxN = (model: string) => (/^wan/i.test(model) ? 4 : 6);

/**
 * 出图尺寸：总像素约 210 万（千问 3.0 的 1k 档上限是 225 万，按 1k 计费），边长取 16 的倍数，
 * 落在两个系列共同的范围里（768×768～2048×2048，比例 1:8～8:1）。
 */
const SIZES: Record<AspectRatio, string> = {
  "1:1": "1472*1472",
  "3:4": "1248*1664",
  "9:16": "1104*1968",
  "16:9": "1968*1104",
};

/** 编辑：按原图比例算尺寸，规则同上。 */
export function imageSize(width: number, height: number): string {
  const r = Math.min(8, Math.max(1 / 8, width / height));
  const area = 2_160_000;
  const w = Math.round(Math.sqrt(area * r) / 16) * 16;
  const h = Math.round(Math.sqrt(area / r) / 16) * 16;
  return `${w}*${h}`;
}

/** 参考图铺白底、转 JPEG、长边不超过 2048（请求体更小，也避开透明 PNG 的限制）。 */
async function flatten(img: ReferenceImage): Promise<string> {
  const data = await sharp(img.data)
    .rotate()
    .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92 })
    .toBuffer();
  return toDataUrl({ data, mime: "image/jpeg" });
}

interface ImageResult {
  request_id?: string;
  output?: {
    task_id?: string;
    task_status?: string;
    code?: string;
    message?: string;
    choices?: { message?: { content?: { image?: string; text?: string }[] } }[];
  };
}

/** 出图任务的 id 前缀，轮询时据此区分 */
const GEN_PREFIX = "gen:";

async function imageFiles(out: ImageResult["output"], size: string): Promise<GeneratedFile[]> {
  const urls = (out?.choices ?? []).flatMap((c) => c.message?.content ?? []).flatMap((c) => (c.image ? [c.image] : []));
  if (urls.length === 0) throw classify(400, out?.message || "百炼没有返回图片", out?.code ?? "");
  const [w, h] = size.split("*").map(Number);
  const files: GeneratedFile[] = [];
  for (const url of urls) {
    const file = await loadImage(url.startsWith("data:") ? { b64: url.slice(url.indexOf(",") + 1) } : { url });
    files.push({ ...file, width: file.width ?? w, height: file.height ?? h });
  }
  return files;
}

async function submitImage(cfg: ChannelConfig, req: GenerateImageRequest): Promise<SubmitOutcome> {
  const n = req.count;
  if (n > maxN(req.model)) throw new ProviderError("invalid_request", `${req.model} 一次最多生成 ${maxN(req.model)} 张`);
  const size = req.edit ? imageSize(req.edit.width, req.edit.height) : SIZES[req.aspectRatio];
  const images = req.edit ? [toDataUrl(req.edit.image)] : await Promise.all(req.references.map(flatten));
  const prompt = req.edit ? req.prompt || editPrompt(req.edit.op, "") : req.prompt;
  const json = {
    model: req.model,
    input: { messages: [{ role: "user", content: [...images.map((image) => ({ image })), { text: prompt }] }] },
    parameters: {
      n,
      size,
      watermark: cfg.watermark ?? false,
      ...(req.seed !== undefined ? { seed: req.seed % 2147483647 } : {}),
    },
  };
  if (supportsAsync(req.model)) {
    const body = await requestJson<ImageResult>(`${base(cfg)}/services/aigc/image-generation/generation`, {
      apiKey: cfg.apiKey,
      headers: { "X-DashScope-Async": "enable" },
      json,
      timeoutMs: 60_000,
    });
    const id = body.output?.task_id;
    if (!id) throw new ProviderError("upstream", "百炼没有返回任务 id");
    return { kind: "pending", providerTaskId: `${GEN_PREFIX}${size}:${id}`, pollAfterMs: 5000 };
  }
  // 同步接口：千问 2.0 出一张图通常十几秒
  const body = await requestJson<ImageResult>(`${base(cfg)}/services/aigc/multimodal-generation/generation`, { apiKey: cfg.apiKey, json, timeoutMs: 180_000 });
  return { kind: "done", files: await imageFiles(body.output, size) };
}

async function pollImage(cfg: ChannelConfig, providerTaskId: string): Promise<SubmitOutcome> {
  const rest = providerTaskId.slice(GEN_PREFIX.length);
  const size = rest.slice(0, rest.indexOf(":"));
  const id = rest.slice(rest.indexOf(":") + 1);
  const t = await requestJson<ImageResult>(`${base(cfg)}/tasks/${encodeURIComponent(id)}`, { apiKey: cfg.apiKey, timeoutMs: 30_000 });
  const st = t.output?.task_status;
  if (st === "FAILED" || st === "CANCELED" || st === "UNKNOWN") {
    throw classify(400, t.output?.message || (st === "UNKNOWN" ? "百炼任务已过期或不存在" : "百炼任务失败"), t.output?.code ?? "");
  }
  if (st !== "SUCCEEDED") return { kind: "pending", providerTaskId, pollAfterMs: 3000 };
  return { kind: "done", files: await imageFiles(t.output, size) };
}

/** 渠道的地址根（去掉 /api/v1），用来拼 OpenAI 兼容接口的地址。 */
function origin(cfg: ChannelConfig): string {
  return base(cfg).replace(/\/api\/v\d+$/, "");
}

/** 百炼上和出图、出视频有关的模型名（模型列表里还有大量文本模型，不显示）。 */
const MEDIA_MODEL = /image|wan|i2v|t2v|t2i|video/i;

/**
 * 拉取模型列表（免费，不产生费用），同时验证 Key 和地域是否匹配。
 * 用的是 OpenAI 兼容接口 GET {域名}/compatible-mode/v1/models；视频和旧版编辑模型可能不在列表里，需要手动添加。
 */
async function discover(cfg: ChannelConfig): Promise<string[]> {
  const body = await requestJson<{ data?: { id?: string }[] }>(`${origin(cfg)}/compatible-mode/v1/models`, { apiKey: cfg.apiKey, timeoutMs: 20_000 });
  return (body.data ?? []).flatMap((m) => (m.id && MEDIA_MODEL.test(m.id) ? [m.id] : [])).sort();
}

interface DashTask {
  output?: {
    task_id?: string;
    task_status?: string;
    video_url?: string;
    code?: string;
    message?: string;
    results?: { url?: string; code?: string; message?: string }[];
  };
}

/** 一次生成几条就建几个任务，id 用逗号拼起来。 */
const SEP = ",";

/** 图片编辑任务的 id 前缀，轮询时据此区分 */
const IMAGE_PREFIX = "img:";

const FUNCTIONS: Partial<Record<EditRequest["op"], string>> = {
  erase: "description_edit_with_mask",
  inpaint: "description_edit_with_mask",
  outpaint: "expand",
  upscale: "super_resolution",
  instruct: "description_edit",
  remove_text: "remove_watermark",
};

async function submitEdit(cfg: ChannelConfig, req: GenerateImageRequest, edit: EditRequest): Promise<SubmitOutcome> {
  const fn = FUNCTIONS[edit.op];
  if (!fn) throw new ProviderError("invalid_request", "百炼不支持这个编辑操作");
  const scale = (v: number | undefined) => Math.min(2, Math.max(1, 1 + (v ?? 0)));
  const parameters: Record<string, unknown> = {
    n: edit.op === "upscale" ? 1 : req.count,
    watermark: cfg.watermark ?? false,
    ...(req.seed !== undefined ? { seed: req.seed % 2147483647 } : {}),
  };
  if (edit.op === "outpaint") {
    const e = edit.expand ?? { top: 0, bottom: 0, left: 0, right: 0 };
    Object.assign(parameters, { top_scale: scale(e.top), bottom_scale: scale(e.bottom), left_scale: scale(e.left), right_scale: scale(e.right) });
  }
  if (edit.op === "upscale") parameters.upscale_factor = Math.min(4, Math.max(1, edit.scale ?? 2));
  const body = await requestJson<DashTask>(`${base(cfg)}/services/aigc/image2image/image-synthesis`, {
    apiKey: cfg.apiKey,
    headers: { "X-DashScope-Async": "enable" },
    json: {
      model: req.model,
      input: {
        function: fn,
        // 百炼要求每个功能都带 prompt（最长 800 字）
        prompt: (req.prompt || editPrompt(edit.op, "")).slice(0, 800),
        base_image_url: toDataUrl(edit.image),
        ...(edit.mask ? { mask_image_url: toDataUrl({ data: edit.mask, mime: "image/png" }) } : {}),
      },
      parameters,
    },
    timeoutMs: 60_000,
  });
  const id = body.output?.task_id;
  if (!id) throw new ProviderError("upstream", "百炼没有返回任务 id");
  return { kind: "pending", providerTaskId: IMAGE_PREFIX + id, pollAfterMs: 5000 };
}

async function pollEdit(cfg: ChannelConfig, providerTaskId: string): Promise<SubmitOutcome> {
  const t = await requestJson<DashTask>(`${base(cfg)}/tasks/${encodeURIComponent(providerTaskId.slice(IMAGE_PREFIX.length))}`, {
    apiKey: cfg.apiKey,
    timeoutMs: 30_000,
  });
  const st = t.output?.task_status;
  if (st === "FAILED" || st === "CANCELED" || st === "UNKNOWN") {
    throw classify(400, t.output?.message || (st === "UNKNOWN" ? "百炼任务已过期或不存在" : "百炼任务失败"), t.output?.code ?? "");
  }
  if (st !== "SUCCEEDED") return { kind: "pending", providerTaskId, pollAfterMs: 3000 };
  const ok = (t.output?.results ?? []).filter((r) => r.url);
  if (ok.length === 0) {
    const bad = t.output?.results?.find((r) => r.code);
    throw classify(400, bad?.message || "百炼没有返回图片", bad?.code ?? "");
  }
  const files: GeneratedFile[] = [];
  for (const r of ok) files.push(await loadImage({ url: r.url }));
  return { kind: "done", files };
}

async function submit(cfg: ChannelConfig, req: GenerateImageRequest): Promise<SubmitOutcome> {
  if (req.edit) {
    if (isImageModel(req.model)) {
      if (req.edit.op !== "instruct" && req.edit.op !== "remove_text") throw new ProviderError("invalid_request", "千问 / 万相出图模型只支持指令编辑和去文字");
      return submitImage(cfg, req);
    }
    return submitEdit(cfg, req, req.edit);
  }
  if (!req.video) {
    if (!isImageModel(req.model)) throw new ProviderError("invalid_request", `${req.model} 不是百炼的出图模型（支持 qwen-image、wan2.6-image、wan2.7-image）`);
    return submitImage(cfg, req);
  }
  const mode = req.video.mode ?? "first_frame";
  const legacy = isLegacy(req.model);
  const VIDEO_T2V_SIZES: Record<AspectRatio, string> = {
    "1:1": "720*720",
    "3:4": "624*832",
    "9:16": "720*1280",
    "16:9": "1280*720",
  };
  let input: Record<string, unknown>;
  const extraParams: Record<string, unknown> = {};

  if (mode === "text_to_video") {
    input = { prompt: req.prompt };
    extraParams.size = VIDEO_T2V_SIZES[req.aspectRatio];
  } else if (mode === "omni_ref") {
    if (legacy) throw new ProviderError("invalid_request", `${req.model} 不支持全能参考模式，请改用 wan2.7 系列或方舟 Seedance`);
    input = {
      prompt: req.prompt,
      ...(req.references.length ? { media: req.references.slice(0, 4).map((r) => ({ type: "reference_image", url: toDataUrl(r) })) } : {}),
    };
    extraParams.size = VIDEO_T2V_SIZES[req.aspectRatio];
  } else {
    const first = req.references[0];
    if (!first) throw new ProviderError("invalid_request", "图生视频需要首帧图片");
    const firstUrl = toDataUrl(first);
    const last = mode === "first_last" ? req.references[1] : undefined;
    if (last && legacy) {
      throw new ProviderError("invalid_request", `${req.model} 不支持首尾帧模式，请改用 wan2.7 系列或方舟 Seedance`);
    }
    input = legacy
      ? { prompt: req.prompt, img_url: firstUrl }
      : {
          prompt: req.prompt,
          media: [{ type: "first_frame", url: firstUrl }, ...(last ? [{ type: "last_frame", url: toDataUrl(last) }] : [])],
        };
  }

  const one = async (i: number) => {
    const body = await requestJson<DashTask>(`${base(cfg)}/services/aigc/video-generation/video-synthesis`, {
      apiKey: cfg.apiKey,
      headers: { "X-DashScope-Async": "enable" },
      json: {
        model: req.model,
        input,
        parameters: {
          duration: req.video!.duration,
          watermark: cfg.watermark ?? false,
          ...extraParams,
          ...(req.seed !== undefined ? { seed: (req.seed + i) % 2147483647 } : {}),
          // 目前只有 wan2.6-i2v-flash 可以关掉声音，其余模型按自己的默认行为
          ...(/^wan2\.6-i2v-flash/i.test(req.model) ? { audio: req.video!.audio } : {}),
        },
      },
      timeoutMs: 60_000,
    });
    const id = body.output?.task_id;
    if (!id) throw new ProviderError("upstream", "百炼没有返回任务 id");
    return id;
  };
  const ids = await collectOutputs(Array.from({ length: req.count }, (_, i) => one(i)));
  return { kind: "pending", providerTaskId: ids.join(SEP), pollAfterMs: 15_000 };
}

async function poll(cfg: ChannelConfig, providerTaskId: string): Promise<SubmitOutcome> {
  if (providerTaskId.startsWith(GEN_PREFIX)) return pollImage(cfg, providerTaskId);
  if (providerTaskId.startsWith(IMAGE_PREFIX)) return pollEdit(cfg, providerTaskId);
  const tasks = await Promise.all(
    providerTaskId.split(SEP).map((id) => requestJson<DashTask>(`${base(cfg)}/tasks/${encodeURIComponent(id)}`, { apiKey: cfg.apiKey, timeoutMs: 30_000 })),
  );
  const active = tasks.filter((t) => !["FAILED", "CANCELED", "UNKNOWN"].includes(t.output?.task_status ?? ""));
  if (!active.length) {
    const out = tasks[0]!.output;
    const message = out?.message || (out?.task_status === "UNKNOWN" ? "百炼任务已过期或不存在" : "百炼任务失败");
    throw classify(400, message, out?.code ?? "");
  }
  if (!active.every((t) => t.output?.task_status === "SUCCEEDED")) return { kind: "pending", providerTaskId, pollAfterMs: 10_000 };
  const files = [];
  for (const t of active) files.push(await loadVideo(t.output?.video_url));
  return { kind: "done", files };
}

export const dashscopeProtocol: Protocol = {
  id: "dashscope",
  name: "阿里云百炼（千问 / 万相）",
  media: ["image", "video"],
  defaultBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
  hint: "出图：千问 qwen-image-2.0 / qwen-image-2.0-pro / qwen-image-3.0、万相 wan2.7-image / wan2.7-image-pro（勾选白底图、场景图、自由生成，支持商品参考图；勾选「图片编辑」可做指令编辑和去文字）。图生视频（基于首帧）：wan2.7-i2v、wan2.6-i2v、wan2.2-i2v-flash（勾选「商品视频」）。万相图像编辑 wanx2.1-imageedit（只勾选「图片编辑」，支持消除、局部重绘、扩图、高清放大、去文字）。地址、Key 和模型要在同一地域（图像编辑只有北京地域）；新加坡地域用 https://dashscope-intl.aliyuncs.com/api/v1。实测 wanx2.1-imageedit 的高清放大、去文字可能改动商品上的小字和颜色，扩图可能在两侧复制出商品，商品图的指令编辑和去文字建议用 wan2.7-image 或 qwen-image。",
  submit,
  poll: (cfg, id) => poll(cfg, id),
  discover,
};
