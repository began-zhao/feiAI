import { alphaMask, outpaintCanvas } from "../../edit/image";
import { nearestRatio } from "../../edit/ops";
import { ProviderError } from "../errors";
import { apiUrl, classify, collectOutputs, loadImage, requestJson, toDataUrl } from "../http";
import type { AspectRatio, EditRequest, GeneratedFile, GenerateImageRequest, Protocol } from "../types";

/**
 * OpenAI 兼容的两种出图方式（借鉴 infinite-canvas 的调用脚本）：
 * - Images：POST /images/generations，有参考图时 POST /images/edits（multipart，image[]）
 * - Chat：POST /chat/completions，modalities 带 image，从回复里取图（Gemini 图片模型、OpenRouter 等网关常用）
 *
 * 公司内部的 new-api / one-api 网关、各家「OpenAI 兼容」接口都可以用这两个协议接入。
 */

/** gpt-image 只支持这三种尺寸，竖图横图取最接近的。 */
const GPT_IMAGE_SIZES: Record<AspectRatio, string> = {
  "1:1": "1024x1024",
  "3:4": "1024x1536",
  "9:16": "1024x1536",
  "16:9": "1536x1024",
};
/** 其它模型（通过网关接入的 Seedream、Flux 等）按 2K 像素尺寸传。 */
const PIXEL_SIZES: Record<AspectRatio, string> = {
  "1:1": "2048x2048",
  "3:4": "1728x2304",
  "9:16": "1440x2560",
  "16:9": "2560x1440",
};

const isGptImage = (model: string) => /gpt-image|dall-e/i.test(model);

interface ImagesResponse {
  data?: { b64_json?: string; url?: string }[];
}

async function imagesOnce(cfg: { baseUrl: string; apiKey: string }, req: GenerateImageRequest): Promise<GeneratedFile> {
  const gpt = isGptImage(req.model);
  const size = (gpt ? GPT_IMAGE_SIZES : PIXEL_SIZES)[req.aspectRatio];
  let body: ImagesResponse;
  if (req.references.length) {
    const form = new FormData();
    form.set("model", req.model);
    form.set("prompt", req.prompt);
    form.set("n", "1");
    form.set("size", size);
    if (!gpt) form.set("response_format", "b64_json");
    const field = req.references.length > 1 ? "image[]" : "image";
    req.references.forEach((r, i) => form.append(field, new Blob([new Uint8Array(r.data)], { type: r.mime }), `ref-${i}.${r.mime.split("/")[1]}`));
    body = await requestJson<ImagesResponse>(apiUrl(cfg.baseUrl, "/images/edits"), { apiKey: cfg.apiKey, form, timeoutMs: 600_000 });
  } else {
    body = await requestJson<ImagesResponse>(apiUrl(cfg.baseUrl, "/images/generations"), {
      apiKey: cfg.apiKey,
      json: { model: req.model, prompt: req.prompt, n: 1, size, ...(gpt ? {} : { response_format: "b64_json" }) },
      timeoutMs: 600_000,
    });
  }
  const item = body.data?.[0];
  return loadImage({ b64: item?.b64_json, url: item?.url });
}

/**
 * 编辑走 /images/edits：消除、局部重绘带蒙版（OpenAI 的蒙版是透明处要改）；
 * 扩图先把原图放进扩大后的画布，新增区域当成蒙版；指令编辑、去文字只传原图。
 * gpt-image 的尺寸用 auto（跟随原图比例），其他模型按最接近的比例传像素尺寸。
 */
async function editOnce(cfg: { baseUrl: string; apiKey: string }, req: GenerateImageRequest, edit: EditRequest): Promise<GeneratedFile> {
  const gpt = isGptImage(req.model);
  let image = edit.image;
  let mask = edit.mask;
  let w = edit.width;
  let h = edit.height;
  if (edit.op === "outpaint") {
    const canvas = await outpaintCanvas(edit);
    ({ image, mask } = canvas);
    w = canvas.width;
    h = canvas.height;
  }
  if ((edit.op === "erase" || edit.op === "inpaint" || edit.op === "outpaint") && !gpt) {
    throw new ProviderError("invalid_request", "带蒙版的编辑只支持 gpt-image 系列模型");
  }
  if (edit.op === "upscale" || edit.op === "cutout") throw new ProviderError("invalid_request", "这个模型不支持该编辑操作");
  const form = new FormData();
  form.set("model", req.model);
  form.set("prompt", req.prompt);
  form.set("n", "1");
  form.set("size", gpt ? "auto" : PIXEL_SIZES[nearestRatio(w, h)]);
  if (!gpt) form.set("response_format", "b64_json");
  form.append("image", new Blob([new Uint8Array(image.data)], { type: image.mime }), `image.${image.mime.split("/")[1]}`);
  if (mask) form.append("mask", new Blob([new Uint8Array(await alphaMask(mask))], { type: "image/png" }), "mask.png");
  const body = await requestJson<ImagesResponse>(apiUrl(cfg.baseUrl, "/images/edits"), { apiKey: cfg.apiKey, form, timeoutMs: 600_000 });
  const item = body.data?.[0];
  return loadImage({ b64: item?.b64_json, url: item?.url });
}

async function discover(cfg: { baseUrl: string; apiKey: string }): Promise<string[]> {
  const body = await requestJson<{ data?: { id?: string }[] }>(apiUrl(cfg.baseUrl, "/models"), { apiKey: cfg.apiKey, timeoutMs: 20_000 });
  return [...new Set((body.data ?? []).flatMap((m) => (m.id ? [m.id] : [])))].sort();
}

export const openaiImagesProtocol: Protocol = {
  id: "openai-images",
  name: "OpenAI 兼容 · Images",
  media: ["image"],
  defaultBaseUrl: "https://api.openai.com/v1",
  hint: "调用 /images/generations，有参考图时调用 /images/edits。适用于 gpt-image，以及 new-api / one-api 等网关转发的图片模型。",
  async submit(cfg, req) {
    // 一张一个请求：不少网关不支持 n > 1
    const one = req.edit ? () => editOnce(cfg, req, req.edit!) : () => imagesOnce(cfg, req);
    const files = await collectOutputs(Array.from({ length: req.count }, one));
    return { kind: "done", files };
  },
  discover,
};

interface ChatResponse {
  choices?: {
    finish_reason?: string;
    message?: {
      content?: string | { type?: string; text?: string; image_url?: { url?: string } }[] | null;
      images?: { type?: string; image_url?: { url?: string } }[];
      refusal?: string | null;
    };
  }[];
}

/** 从聊天回复里找图片：message.images、内容里的 image_url，或者 Markdown 图片链接。 */
function imagesInChat(body: ChatResponse): string[] {
  const urls: string[] = [];
  for (const choice of body.choices ?? []) {
    const m = choice.message;
    if (!m) continue;
    for (const img of m.images ?? []) if (img.image_url?.url) urls.push(img.image_url.url);
    const parts = typeof m.content === "string" ? [{ type: "text", text: m.content }] : (m.content ?? []);
    for (const part of parts) {
      if (part.type === "image_url" && "image_url" in part && part.image_url?.url) urls.push(part.image_url.url);
      if (part.type === "text" && part.text) {
        for (const match of part.text.matchAll(/!\[[^\]]*\]\(((?:https?:|data:image\/)[^)\s]+)\)/g)) urls.push(match[1]!);
      }
    }
  }
  return [...new Set(urls)];
}

export const openaiChatImageProtocol: Protocol = {
  id: "openai-chat-image",
  name: "OpenAI 兼容 · Chat 出图",
  media: ["image"],
  defaultBaseUrl: "https://openrouter.ai/api/v1",
  hint: "调用 /chat/completions 并要求返回图片（modalities: image），比例通过 image_config.aspect_ratio 传递。适用于 Gemini 图片模型等通过聊天接口出图的模型。",
  async submit(cfg, req) {
    if (req.edit && req.edit.op !== "instruct" && req.edit.op !== "remove_text") {
      throw new ProviderError("invalid_request", "Chat 出图的模型只支持指令编辑和去文字");
    }
    const ratio = req.edit ? nearestRatio(req.edit.width, req.edit.height) : req.aspectRatio;
    const content = [{ type: "text", text: req.prompt }, ...req.references.map((r) => ({ type: "image_url", image_url: { url: toDataUrl(r) } }))];
    const one = async (): Promise<GeneratedFile> => {
      const body = await requestJson<ChatResponse>(apiUrl(cfg.baseUrl, "/chat/completions"), {
        apiKey: cfg.apiKey,
        json: {
          model: req.model,
          messages: [{ role: "user", content }],
          modalities: ["image", "text"],
          stream: false,
          image_config: { aspect_ratio: ratio },
        },
        timeoutMs: 600_000,
      });
      const refused = body.choices?.find((c) => c.finish_reason === "content_filter" || c.message?.refusal);
      if (refused) throw classify(400, refused.message?.refusal ?? "未通过内容审核", "content_filter");
      const url = imagesInChat(body)[0];
      return loadImage({ url });
    };
    const files = await collectOutputs(Array.from({ length: req.count }, one));
    return { kind: "done", files };
  },
  discover,
};
