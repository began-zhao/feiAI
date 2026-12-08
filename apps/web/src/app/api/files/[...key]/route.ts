import { assertSafeKey, getStorage } from "@feiai/core";
import { jsonError } from "@/lib/http";
import { getSessionUser } from "@/lib/session";

/** 读取存储里的文件。生成结果和商品图的 key 都带唯一 id，内容不会变，可以长期缓存。 */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  if (!(await getSessionUser())) return jsonError("请先登录", 401);
  const key = (await params).key.join("/");
  try {
    assertSafeKey(key);
  } catch {
    return jsonError("非法路径", 400);
  }
  const file = await getStorage().get(key);
  if (!file) return jsonError("文件不存在", 404);
  return new Response(new Uint8Array(file.data), {
    headers: {
      "Content-Type": file.mime,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      // 即使是 SVG 被直接打开，也不允许执行脚本或加载外部资源
      "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
    },
  });
}
