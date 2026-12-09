import { fileUrl, saveUpload } from "@feiai/core";
import { NextResponse } from "next/server";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

/** 上传参考图（multipart 字段 file）。 */
export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) throw new HttpError(400, "请选择图片");
  const up = await saveUpload(user.id, Buffer.from(await file.arrayBuffer()), file.type);
  return NextResponse.json(
    { id: up.id, url: fileUrl(up.storageKey), width: up.width, height: up.height },
    { status: 201 },
  );
});
