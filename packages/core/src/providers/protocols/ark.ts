import { ProviderError } from "../errors";
import { apiUrl, classify, collectOutputs, loadImage, loadVideo, requestJson, toDataUrl } from "../http";
import type { AspectRatio, ChannelConfig, GeneratedFile, GenerateImageRequest, Protocol, SubmitOutcome } from "../types";

/**
 * 火山引擎方舟（Ark）。
 * - 图片：Seedream 系列，POST {baseUrl}/images/generations，参考图放在 image 字段（单张字符串或数组）。
 * - 视频：Seedance 系列，POST {baseUrl}/contents/generations/tasks 创建异步任务，
 *   GET {baseUrl}/contents/generations/tasks/{id} 查询。首帧是 content 里 role 为 first_frame 的图片。
 *   首帧已经按所选比例裁好，ratio 传 adaptive（跟随首帧），各个版本的 Seedance 都支持。
 */

const SIZES: Record<AspectRatio, string> = {
  "1:1": "2048x2048",
  "3:4": "1728x2304",
  "9:16": "1440x2560",
  "16:9": "2560x1440",
};

/** Seedream 4 的像素尺寸：总像素约 2048²，按原图比例，边长取 16 的倍数（比例限制在 1:3～3:1）。 */
export function editSize(width: number, height: number): string {
  const r = Math.min(3, Math.max(1 / 3, width / height));
  const area = 2048 * 2048;
  const w = Math.round(Math.sqrt(area * r) / 16) * 16;
  const h = Math.round(Math.sqrt(area / r) / 16) * 16;
  return `${w}x${h}`;
}

interface ArkResponse {
  data?: { b64_json?: string; url?: string; size?: string }[];
}

interface ArkVideoTask {
  id?: string;
  status?: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "expired";
  content?: { video_url?: string };
  error?: { code?: string; message?: string } | null;
  duration?: number;
}

/** 一个视频任务生成几条就创建几个方舟任务，id 用逗号拼起来，轮询时一起查。 */
const SEP = ",";

async function submitVideo(cfg: ChannelConfig, req: GenerateImageRequest): Promise<SubmitOutcome> {
  const mode = req.video?.mode ?? "first_frame";
  const content: Record<string, unknown>[] = [{ type: "text", text: req.prompt }];
  let ratio: string = req.aspectRatio;

  if (mode === "text_to_video") {
    ratio = req.aspectRatio;
  } else if (mode === "omni_ref") {
    for (const ref of req.references.slice(0, 4)) {
      content.push({ type: "image_url", image_url: { url: toDataUrl(ref) }, role: "reference_image" });
    }
    ratio = req.aspectRatio;
  } else {
    const first = req.references[0];
    if (!first) throw new ProviderError("invalid_request", "图生视频需要首帧图片");
    content.push({ type: "image_url", image_url: { url: toDataUrl(first) }, role: "first_frame" });
    if (mode === "first_last" && req.references[1]) {
      content.push({ type: "image_url", image_url: { url: toDataUrl(req.references[1]) }, role: "last_frame" });
    }
    ratio = "adaptive";
  }

  const one = async () => {
    const body = await requestJson<ArkVideoTask>(apiUrl(cfg.baseUrl, "/contents/generations/tasks"), {
      apiKey: cfg.apiKey,
      json: {
        model: req.model,
        content,
        ratio,
        duration: req.video!.duration,
        generate_audio: req.video!.audio,
        watermark: cfg.watermark ?? false,
      },
      timeoutMs: 60_000,
    });
    if (!body.id) throw new ProviderError("upstream", "方舟没有返回任务 id");
    return body.id;
  };
  const ids = await collectOutputs(Array.from({ length: req.count }, () => one()));
  return { kind: "pending", providerTaskId: ids.join(SEP), pollAfterMs: 8000 };
}

async function pollVideo(cfg: ChannelConfig, providerTaskId: string): Promise<SubmitOutcome> {
  const ids = providerTaskId.split(SEP);
  const tasks = await Promise.all(
    ids.map((id) => requestJson<ArkVideoTask>(apiUrl(cfg.baseUrl, `/contents/generations/tasks/${encodeURIComponent(id)}`), { apiKey: cfg.apiKey, timeoutMs: 30_000 })),
  );
  const active = tasks.filter((t) => t.status !== "failed" && t.status !== "cancelled" && t.status !== "expired");
  if (!active.length) {
    const t = tasks[0]!;
    const message = t.error?.message || (t.status === "expired" ? "方舟任务超时未完成" : "方舟任务失败");
    throw classify(400, message, t.error?.code ?? "");
  }
  if (!active.every((t) => t.status === "succeeded")) return { kind: "pending", providerTaskId, pollAfterMs: 5000 };
  const files: GeneratedFile[] = [];
  for (const t of active) files.push(await loadVideo(t.content?.video_url));
  return { kind: "done", files };
}

export const arkProtocol: Protocol = {
  id: "ark",
  name: "火山方舟（Seedream / Seedance）",
  media: ["image", "video"],
  defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  hint: "火山引擎方舟。模型名填方舟控制台里的模型 ID 或推理接入点 ID：图片如 doubao-seedream-4-0-250828（勾选图片工具），视频如 doubao-seedance-2-0-260128（勾选「商品视频」）。",

  async submit(cfg, req) {
    if (req.video) return submitVideo(cfg, req);
    if (req.edit && req.edit.op !== "instruct" && req.edit.op !== "remove_text") {
      throw new ProviderError("invalid_request", "方舟的图片模型只支持指令编辑和去文字");
    }
    // 编辑：输出尺寸跟随原图比例
    const size = req.edit ? editSize(req.edit.width, req.edit.height) : SIZES[req.aspectRatio];
    const images = req.references.map(toDataUrl);
    // 每张图单独请求，失败可以单独定位；并发数等于张数（最多 4）。
    const one = async (i: number): Promise<GeneratedFile> => {
      const body = await requestJson<ArkResponse>(apiUrl(cfg.baseUrl, "/images/generations"), {
        apiKey: cfg.apiKey,
        json: {
          model: req.model,
          prompt: req.prompt,
          ...(images.length ? { image: images.length === 1 ? images[0] : images } : {}),
          size,
          ...(req.seed !== undefined ? { seed: req.seed + i } : {}),
          response_format: "b64_json",
          watermark: cfg.watermark ?? false,
        },
      });
      const item = body.data?.[0];
      const file = await loadImage({ b64: item?.b64_json, url: item?.url });
      const [w, h] = (item?.size ?? size).split("x").map(Number);
      return { ...file, width: w, height: h };
    };
    const files = await collectOutputs(Array.from({ length: req.count }, (_, i) => one(i)));
    return { kind: "done", files };
  },

  async poll(cfg, providerTaskId, req) {
    if (!req.video) throw new ProviderError("upstream", "图片任务不需要轮询");
    return pollVideo(cfg, providerTaskId);
  },
};
