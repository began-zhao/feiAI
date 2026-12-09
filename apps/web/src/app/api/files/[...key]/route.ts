import { assertSafeKey, getStorage } from "@feiai/core";
import { jsonError } from "@/lib/http";
import { getSessionUser } from "@/lib/session";

/**
 * 读取存储里的文件。生成结果和商品图的 key 都带唯一 id，内容不会变，可以长期缓存。
 * 支持单段 Range 请求：视频拖动进度条要用，Safari 播放视频也必须有。
 */
export async function GET(req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  if (!(await getSessionUser())) return jsonError("请先登录", 401);
  const key = (await params).key.join("/");
  try {
    assertSafeKey(key);
  } catch {
    return jsonError("非法路径", 400);
  }
  const file = await getStorage().get(key);
  if (!file) return jsonError("文件不存在", 404);

  const size = file.data.length;
  const headers: Record<string, string> = {
    "Content-Type": file.mime,
    "Cache-Control": "private, max-age=31536000, immutable",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    // 即使是 SVG 被直接打开，也不允许执行脚本或加载外部资源；视频直接打开时允许播放自己
    "Content-Security-Policy": "default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range")?.trim() ?? "");
  if (range && (range[1] || range[2])) {
    let start: number;
    let end: number;
    if (range[1]) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    } else {
      // bytes=-N：最后 N 个字节
      start = Math.max(0, size - Number(range[2]));
      end = size - 1;
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    }
    return new Response(new Uint8Array(file.data.subarray(start, end + 1)), {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new Response(new Uint8Array(file.data), { headers: { ...headers, "Content-Length": String(size) } });
}
