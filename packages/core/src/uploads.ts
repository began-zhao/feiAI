/** 用户上传的参考图。只接受 PNG / JPG / WebP，存储路径按用户分开。 */
import {ensureAigcLabel} from "./aigc";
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

export async function saveLocalImages(userId:string, files:File[],generated:boolean) {
  if (files.reduce((n,f)=>n+f.size,0)>64*1024*1024) throw new AppError("invalid","本次图片合计不能超过 64 MB");
  const {default:sharp}=await import("sharp");
  const saved=[];
  let pixels=0;
  for(const file of files) {
    const image=sharp(Buffer.from(await file.arrayBuffer()),{limitInputPixels:8192*8192});
    const meta=await image.metadata().catch(()=>null);
    if(!meta || !["png","webp","jpeg"].includes(meta.format) || Math.max(meta.width,meta.height)>8192)
      throw new AppError("invalid","图片格式错误或长边超过 8192 像素");
    pixels+=meta.width*meta.height;
    if(pixels>100_000_000) throw new AppError("invalid","图片总像素过大，请分次处理");
    const id=randomUUID();
    const data=await image.png().toBuffer().catch(()=>{throw new AppError("invalid","图片内容损坏")});
    const tagged=generated?(await ensureAigcLabel({data,mime:"image/png"},id)).data:data;
    saved.push({id,storageKey:`results/${userId}/${id}.png`,mime:"image/png",width:meta.width,height:meta.height,data:tagged});
  }
  for(const file of saved) await getStorage().put(file.storageKey,file.data,file.mime);
  return saved.map(({data,...file})=>file);
}
