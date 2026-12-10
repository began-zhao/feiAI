import { saveUpload } from "@feiai/core";
import { NextResponse } from "next/server";
import { V1Error, v1 } from "@/lib/api-v1";
import { sniffImageMime } from "@/lib/sniff";
import { v1FileUrl } from "@/lib/v1-views";

/**
 * 上传一张图（multipart/form-data，字段 file；PNG / JPG / WebP，最大 10MB）。
 * 返回的 id 可以作为图生视频的首帧（firstFrame）或图片编辑的原图（source）。
 */
export const POST = v1(async ({ user, req, origin }) => {
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    throw new V1Error(415, "invalid_request", "请用 multipart/form-data 上传，文件放在 file 字段");
  }
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) throw new V1Error(400, "invalid_request", "缺少 file 字段");
  const data = Buffer.from(await file.arrayBuffer());
  const up = await saveUpload(user.id, data, sniffImageMime(data) ?? file.type);
  return NextResponse.json(
    { upload: { id: up.id, url: v1FileUrl(origin, up.storageKey), mime: up.mime, width: up.width, height: up.height } },
    { status: 201 },
  );
});
