/**
 * 文件：演示里上传的存在 IndexedDB，预置的是静态文件（public/demo/files/<key>）。
 * 对应 /api/files/<key>：支持 Range（视频拖动进度条要用）。
 */
import { allFontFiles } from "@feiai/core/layout";
import { files } from "./idb";
import { HttpError, jsonError } from "./http";

const SAFE_KEY = /^[A-Za-z0-9._\-/]+$/;

/**
 * 读取静态托管上的预置文件。单页应用的托管通常把不存在的路径回退到 index.html（200 或 404），
 * 所以除了状态码还要看类型：返回的是网页就当作不存在。
 */
export async function fetchStatic(path: string, init?: RequestInit): Promise<Response | null> {
  const res = await fetch(path.replace(/^\/demo\/files\/batch-samples\//, "/batch-samples/"), init);
  if (!res.ok || res.headers.get("content-type")?.startsWith("text/html")) return null;
  return res;
}

export function assertSafeKey(key: string) {
  if (!SAFE_KEY.test(key) || key.split("/").some((p) => p === "" || p === "." || p === "..")) throw new HttpError(400, "非法路径");
}

/** 读出文件内容（导出、合成排版时用）。 */
export async function readFile(key: string): Promise<Blob | null> {
  assertSafeKey(key);
  const own = await files.get(key);
  if (own) return own.data;
  const res = await fetchStatic(`/demo/files/${key}`);
  return res ? res.blob() : null;
}

export async function serveFile(req: Request, key: string): Promise<Response> {
  try {
    assertSafeKey(key);
  } catch {
    return jsonError("非法路径", 400);
  }
  const own = await files.get(key);
  if (!own) {
    // 预置文件交给静态托管（自带 Range 和缓存）
    const headers = new Headers();
    const range = req.headers.get("range");
    if (range) headers.set("range", range);
    const res = await fetchStatic(`/demo/files/${key}`, { headers });
    return res ?? jsonError("文件不存在", 404);
  }

  const size = own.data.size;
  const headers: Record<string, string> = {
    "Content-Type": own.mime,
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range")?.trim() ?? "");
  if (m && (m[1] || m[2])) {
    let start: number;
    let end: number;
    if (m[1]) {
      start = Number(m[1]);
      end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    return new Response(own.data.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(own.data, { headers: { ...headers, "Content-Length": String(size) } });
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** 按文件头判断真实类型，不信任浏览器给的类型（和服务端用 sharp 判断一致）。 */
async function sniff(file: Blob): Promise<string | null> {
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

/** 保存一张上传的图片，返回存储 key 和尺寸。 */
export async function saveImage(file: Blob, keyOf: (ext: string) => string): Promise<{ key: string; mime: string; width: number | null; height: number | null }> {
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(400, "图片不能超过 10MB");
  const mime = await sniff(file);
  if (!mime) throw new HttpError(400, "图片只支持 PNG、JPG、WebP");
  let width: number | null = null;
  let height: number | null = null;
  try {
    const bmp = await createImageBitmap(file);
    width = bmp.width;
    height = bmp.height;
    bmp.close();
  } catch {
    throw new HttpError(400, "无法识别的图片文件");
  }
  const key = keyOf(EXT[mime]!);
  await files.put(key, { data: new Blob([file], { type: mime }), mime });
  return { key, mime, width, height };
}

/** 排版字体：静态文件 public/demo/fonts/<file>。 */
export async function serveFont(file: string): Promise<Response> {
  if (!allFontFiles().includes(file)) return jsonError("字体不存在", 404);
  const res = await fetchStatic(`/demo/fonts/${file}`);
  if (!res) return jsonError("字体不存在", 404);
  return new Response(res.body, {
    headers: { "Content-Type": "font/woff", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" },
  });
}
