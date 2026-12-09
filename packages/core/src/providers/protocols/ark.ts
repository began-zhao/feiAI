import { apiUrl, loadImage, requestJson, toDataUrl } from "../http";
import type { AspectRatio, GeneratedFile, Protocol } from "../types";

/**
 * 火山引擎方舟（Ark）图片生成，模型为 Seedream 系列。
 * 接口：POST {baseUrl}/images/generations，参考图放在 image 字段（单张字符串或数组）。
 */

const SIZES: Record<AspectRatio, string> = {
  "1:1": "2048x2048",
  "3:4": "1728x2304",
  "9:16": "1440x2560",
  "16:9": "2560x1440",
};

interface ArkResponse {
  data?: { b64_json?: string; url?: string; size?: string }[];
}

export const arkProtocol: Protocol = {
  id: "ark",
  name: "火山方舟（Seedream）",
  defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
  hint: "火山引擎方舟的图片生成接口。模型名填方舟控制台里的模型 ID 或推理接入点 ID，例如 doubao-seedream-4-0-250828。",

  async submit(cfg, req) {
    const images = req.references.map(toDataUrl);
    // 每张图单独请求，失败可以单独定位；并发数等于张数（最多 4）。
    const one = async (i: number): Promise<GeneratedFile> => {
      const body = await requestJson<ArkResponse>(apiUrl(cfg.baseUrl, "/images/generations"), {
        apiKey: cfg.apiKey,
        json: {
          model: req.model,
          prompt: req.prompt,
          ...(images.length ? { image: images.length === 1 ? images[0] : images } : {}),
          size: SIZES[req.aspectRatio],
          ...(req.seed !== undefined ? { seed: req.seed + i } : {}),
          response_format: "b64_json",
          watermark: cfg.watermark ?? false,
        },
      });
      const item = body.data?.[0];
      const file = await loadImage({ b64: item?.b64_json, url: item?.url });
      const [w, h] = (item?.size ?? SIZES[req.aspectRatio]).split("x").map(Number);
      return { ...file, width: w, height: h };
    };
    const files = await Promise.all(Array.from({ length: req.count }, (_, i) => one(i)));
    return { kind: "done", files };
  },
};
