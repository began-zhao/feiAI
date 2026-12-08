import { ProviderError } from "./errors";
import type { AspectRatio, GeneratedFile, ImageProvider, ModelInfo } from "./types";

/**
 * 火山引擎方舟（Ark）图片生成，默认模型为 Seedream。
 * 接口：POST {ARK_BASE_URL}/images/generations
 *
 * 注意：v0.1 的实现按方舟公开文档编写，尚未用真实 Key 做端到端验证。
 * 如果接口字段有出入，只需要改这一个文件。
 */

const SIZES: Record<AspectRatio, string> = {
  "1:1": "2048x2048",
  "3:4": "1728x2304",
  "9:16": "1440x2560",
  "16:9": "2560x1440",
};

function env() {
  return {
    apiKey: process.env.ARK_API_KEY ?? "",
    baseUrl: (process.env.ARK_BASE_URL ?? "https://ark.cn-beijing.volces.com/api/v3").replace(/\/$/, ""),
    model: process.env.ARK_IMAGE_MODEL ?? "doubao-seedream-4-0-250828",
    watermark: process.env.ARK_WATERMARK === "true",
  };
}

interface ArkResponse {
  data?: { b64_json?: string; url?: string; size?: string }[];
  error?: { code?: string; message?: string };
}

function mapError(status: number, body: ArkResponse): ProviderError {
  const code = body.error?.code ?? "";
  const message = body.error?.message ?? `HTTP ${status}`;
  if (/Sensitive|Risk|ContentFilter/i.test(code)) return new ProviderError("content_policy", message);
  if (status === 401 || status === 403) return new ProviderError("auth", message);
  if (status === 429) return new ProviderError("rate_limited", message);
  if (status >= 500) return new ProviderError("upstream", message);
  return new ProviderError("invalid_request", message);
}

export const volcengineProvider: ImageProvider = {
  id: "volcengine",
  name: "火山引擎方舟",
  get models(): ModelInfo[] {
    return [
      {
        id: env().model,
        name: "Seedream",
        tools: ["scene", "white_bg", "free"],
        creditsPerImage: 8,
        supportsReference: true,
      },
    ];
  },
  isConfigured: () => env().apiKey.length > 0,

  async submit(req) {
    const { apiKey, baseUrl, watermark } = env();
    const images = req.references.map((r) => `data:${r.mime};base64,${r.data.toString("base64")}`);

    // 每张图单独请求，失败可以单独定位；并发数等于张数（最多 4）。
    const one = async (i: number): Promise<GeneratedFile> => {
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/images/generations`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: req.model,
            prompt: req.prompt,
            ...(images.length ? { image: images.length === 1 ? images[0] : images } : {}),
            size: SIZES[req.aspectRatio],
            ...(req.seed !== undefined ? { seed: req.seed + i } : {}),
            response_format: "b64_json",
            watermark,
          }),
          signal: AbortSignal.timeout(180_000),
        });
      } catch (err) {
        throw new ProviderError("upstream", `请求方舟失败：${(err as Error).message}`);
      }
      const body = (await res.json().catch(() => ({}))) as ArkResponse;
      if (!res.ok || body.error) throw mapError(res.status, body);
      const item = body.data?.[0];
      if (!item?.b64_json) throw new ProviderError("upstream", "方舟返回中没有图片数据");
      const [w, h] = (item.size ?? SIZES[req.aspectRatio]).split("x").map(Number);
      return { data: Buffer.from(item.b64_json, "base64"), mime: "image/jpeg", width: w, height: h };
    };

    const files = await Promise.all(Array.from({ length: req.count }, (_, i) => one(i)));
    return { kind: "done", files };
  },
};
