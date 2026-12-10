/**
 * 各协议共用的 HTTP 工具：拼接口地址、发请求、统一错误分类、下载 / 解码返回的图片。
 */
import { ProviderError } from "./errors";
import type { GeneratedFile } from "./types";

/**
 * 拼接口地址。用户填的地址可能带 /v1（或 /api/v3 这类版本号），也可能只填域名；
 * 没有版本号时补上 /v1，和 OpenAI 兼容网关（new-api、one-api 等）的习惯一致。
 */
export function apiUrl(baseUrl: string, path: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const versioned = /\/v\d+[a-z]*$/i.test(base) ? base : `${base}/v1`;
  return `${versioned}${path.startsWith("/") ? path : `/${path}`}`;
}

// 百炼：DataInspectionFailed（内容审核）、IPInfringementSuspect（疑似侵权）
const CONTENT_POLICY = /sensitive|risk|content[_ ]?(filter|policy)|moderation|safety|DataInspection|IPInfringement|审核|违规|敏感/i;

/** 把 HTTP 状态和返回内容归类成 ProviderError，决定是否重试。 */
export function classify(status: number, message: string, code = ""): ProviderError {
  if (CONTENT_POLICY.test(code) || CONTENT_POLICY.test(message)) return new ProviderError("content_policy", message);
  if (status === 401 || status === 403) return new ProviderError("auth", message);
  if (status === 429) return new ProviderError("rate_limited", message);
  if (status >= 500 || status === 0) return new ProviderError("upstream", message);
  return new ProviderError("invalid_request", message);
}

function errorOf(body: unknown, status: number): { message: string; code: string } {
  const b = body as { error?: { message?: string; code?: string; type?: string } | string; message?: string; code?: string | number };
  if (typeof b?.error === "string") return { message: b.error, code: "" };
  return {
    message: b?.error?.message ?? b?.message ?? `HTTP ${status}`,
    code: String(b?.error?.code ?? b?.error?.type ?? b?.code ?? ""),
  };
}

/** 发请求并解析 JSON；失败时抛出已分类的 ProviderError。 */
export async function requestJson<T>(
  url: string,
  init: { method?: "GET" | "POST"; apiKey?: string; json?: unknown; form?: FormData; timeoutMs?: number; headers?: Record<string, string> },
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? (init.json !== undefined || init.form ? "POST" : "GET"),
      headers: {
        ...(init.apiKey ? { Authorization: `Bearer ${init.apiKey}` } : {}),
        ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
      signal: AbortSignal.timeout(init.timeoutMs ?? 180_000),
    });
  } catch (err) {
    const e = err as Error;
    throw new ProviderError("upstream", e.name === "TimeoutError" ? "请求供应商超时" : `请求供应商失败：${e.message}`);
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    if (!res.ok) throw classify(res.status, `HTTP ${res.status}：${text.slice(0, 200)}`);
    throw new ProviderError("upstream", "供应商返回的不是 JSON");
  }
  const failed = !res.ok || (body as { error?: unknown }).error;
  if (failed) {
    const { message, code } = errorOf(body, res.status);
    throw classify(res.ok ? 400 : res.status, message, code);
  }
  return body as T;
}

/** 根据文件头判断图片格式；不是常见位图格式时返回 null。 */
export function sniffImage(data: Buffer): string | null {
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "image/png";
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length > 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const MAX_IMAGE_BYTES = 30 * 1024 * 1024;

function toFile(data: Buffer): GeneratedFile {
  const mime = sniffImage(data);
  if (!mime) throw new ProviderError("upstream", "供应商返回的不是 PNG / JPEG / WebP 图片");
  return { data, mime };
}

/** 供应商返回的图片：base64、data URL 或 http(s) 链接，统一变成文件。 */
export async function loadImage(source: { b64?: string; url?: string }): Promise<GeneratedFile> {
  if (source.b64) return toFile(Buffer.from(source.b64, "base64"));
  const url = source.url ?? "";
  const dataUrl = /^data:image\/[a-z+.-]+;base64,(.+)$/i.exec(url);
  if (dataUrl) return toFile(Buffer.from(dataUrl[1]!, "base64"));
  if (!/^https?:\/\//i.test(url)) throw new ProviderError("upstream", "供应商没有返回图片");
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "follow" });
  } catch (err) {
    throw new ProviderError("upstream", `下载生成结果失败：${(err as Error).message}`);
  }
  if (!res.ok) throw new ProviderError("upstream", `下载生成结果失败：HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_IMAGE_BYTES) throw new ProviderError("upstream", "生成结果太大");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_IMAGE_BYTES) throw new ProviderError("upstream", "生成结果太大");
  return toFile(data);
}

const MAX_VIDEO_BYTES = 300 * 1024 * 1024;

/** 下载供应商生成的视频（链接一般 24 小时内有效，要马上转存）。 */
export async function loadVideo(url: string | undefined): Promise<GeneratedFile> {
  if (!url || !/^https?:\/\//i.test(url)) throw new ProviderError("upstream", "供应商没有返回视频");
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(300_000), redirect: "follow" });
  } catch (err) {
    throw new ProviderError("upstream", `下载生成的视频失败：${(err as Error).message}`);
  }
  if (!res.ok) throw new ProviderError("upstream", `下载生成的视频失败：HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_VIDEO_BYTES) throw new ProviderError("upstream", "生成的视频太大");
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_VIDEO_BYTES) throw new ProviderError("upstream", "生成的视频太大");
  if (data.length > 12 && data.toString("latin1", 4, 8) === "ftyp") return { data, mime: "video/mp4" };
  throw new ProviderError("upstream", "供应商返回的不是 MP4 视频");
}

export const toDataUrl = (r: { data: Buffer; mime: string }) => `data:${r.mime};base64,${r.data.toString("base64")}`;
