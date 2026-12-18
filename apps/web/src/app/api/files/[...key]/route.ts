import { assertSafeKey } from "@feiai/core";
import { jsonError } from "@/lib/http";
import { serveFile } from "@/lib/serve-file";
import { getSessionUser } from "@/lib/session";

/** 读取存储里的文件（网页用，需要登录）。开放接口用 /api/v1/files。 */
export async function GET(req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const user = await getSessionUser();
  if (!user) return jsonError("请先登录", 401);
  const key = (await params).key.join("/");
  try {
    assertSafeKey(key);
  } catch {
    return jsonError("非法路径", 400);
  }
  return serveFile(req, key, user.id, () => jsonError("文件不存在", 404));
}
