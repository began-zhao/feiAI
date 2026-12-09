/** 用户上传的参考图。只接受 PNG / JPG / WebP，存储路径按用户分开。 */
import { randomUUID } from "node:crypto";
import { getDb, uploads, type Upload } from "@feiai/db";
import { extForMime, getStorage, isAllowedUploadMime } from "./storage";
import { AppError } from "./tasks";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export async function saveUpload(userId: string, data: Buffer, mime: string): Promise<Upload> {
  if (!isAllowedUploadMime(mime)) throw new AppError("invalid", "图片只支持 PNG、JPG、WebP");
  if (data.length > MAX_UPLOAD_BYTES) throw new AppError("invalid", "图片不能超过 10MB");
  const { default: sharp } = await import("sharp");
  let meta: { width?: number; height?: number; format?: string };
  try {
    meta = await sharp(data).metadata();
  } catch {
    throw new AppError("invalid", "无法识别的图片文件");
  }
  // 以文件内容为准，不信任浏览器给的类型
  const real = meta.format === "jpeg" ? "image/jpeg" : meta.format === "png" ? "image/png" : meta.format === "webp" ? "image/webp" : null;
  if (!real) throw new AppError("invalid", "图片只支持 PNG、JPG、WebP");

  const id = randomUUID();
  const key = `uploads/${userId}/${id}.${extForMime(real)}`;
  await getStorage().put(key, data, real);
  const [row] = await getDb()
    .insert(uploads)
    .values({ id, userId, storageKey: key, mime: real, width: meta.width, height: meta.height })
    .returning();
  return row!;
}
