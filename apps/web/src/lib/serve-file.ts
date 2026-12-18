import "server-only";
import { getStorage } from "@feiai/core";
import { and, eq, getDb, uploads } from "@feiai/db";

/**
 * 把存储里的文件作为响应返回（key 已经校验过）。生成结果和商品图的 key 都带唯一 id，内容不会变，可以长期缓存。
 * 支持单段 Range 请求：视频拖动进度条要用，Safari 播放视频也必须有。notFound：文件不存在时的响应。
 */
export async function serveFile(req: Request, key: string, userId: string, notFound: () => Response): Promise<Response> {
  const shared = /^(products|templates|results)\//.test(key);
  if (key.startsWith("uploads/")) {
    // 复制团队工作流会给新用户创建指向同一文件的上传记录。
    const [owned] = await getDb().select({ id: uploads.id }).from(uploads)
      .where(and(eq(uploads.storageKey, key), eq(uploads.userId, userId))).limit(1);
    if (!owned) return notFound();
  } else if (!shared && !key.startsWith(`edits/${userId}/`)) return notFound();

  const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range")?.trim() ?? "");
  const range = match && (match[1] || match[2])
    ? { start: match[1] ? Number(match[1]) : undefined, end: match[2] ? Number(match[2]) : undefined }
    : undefined;
  const file = await getStorage().get(key, range);
  if (!file) return notFound();

  const size = file.data.length;
  const headers: Record<string, string> = {
    "Content-Type": file.mime,
    "Cache-Control": shared ? "private, max-age=31536000, immutable" : "private, no-store",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    // 即使是 SVG 被直接打开，也不允许执行脚本或加载外部资源；视频直接打开时允许播放自己
    "Content-Security-Policy": "default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };

  if (file.range) {
    const { start, end, size } = file.range;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    }
    return new Response(new Uint8Array(file.data), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(new Uint8Array(file.data), { headers: { ...headers, "Content-Length": String(size) } });
}
