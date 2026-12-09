import { fontData, isFontFile } from "@feiai/core";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

/** 排版编辑器用的字体文件。文件名带版本信息，内容不会变，长期缓存。 */
export const GET = route(async (_req: Request, { params }: { params: Promise<{ file: string }> }) => {
  await apiUser();
  const file = (await params).file;
  if (!isFontFile(file)) throw new HttpError(404, "字体不存在");
  const data = await fontData(file);
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "font/woff",
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
