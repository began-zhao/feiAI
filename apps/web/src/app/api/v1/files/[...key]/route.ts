import { assertSafeKey } from "@feiai/core";
import { V1Error, toV1Error, v1, v1Error } from "@/lib/api-v1";
import { serveFile } from "@/lib/serve-file";

/** 下载结果、上传图、商品图（任务和商品返回的 url 都指向这里），同样需要 Bearer token。 */
export const GET = v1<{ key: string[] }>(async ({ req, user }, { key }) => {
  const path = key.join("/");
  try {
    assertSafeKey(path);
  } catch {
    return toV1Error(new V1Error(400, "invalid_request", "非法路径"));
  }
  return serveFile(req, path, user.id, () => v1Error(404, "not_found", "文件不存在"));
});
