import "server-only";
import { MAX_PRODUCT_IMAGE_BYTES, type ImageInput } from "@feiai/core";
import { HttpError } from "./http";

/** multipart 里的文本字段 */
export function formText(form: FormData, key: string): string | undefined {
  const v = form.get(key);
  return typeof v === "string" ? v : undefined;
}

/** multipart 里的图片字段：没传返回 undefined；格式由 core 用 sharp 按文件内容校验。 */
export async function formImage(form: FormData, key: string, required = false): Promise<ImageInput | undefined> {
  const v = form.get(key);
  const file = v instanceof File && v.size > 0 ? v : null;
  if (!file) {
    if (required) throw new HttpError(400, "请选择图片");
    return undefined;
  }
  if (file.size > MAX_PRODUCT_IMAGE_BYTES) throw new HttpError(400, "图片不能超过 10MB");
  return { data: Buffer.from(await file.arrayBuffer()) };
}

/** 逗号、顿号、分号或换行分隔的卖点 */
export function splitPoints(v: string | undefined): string[] {
  return (v ?? "")
    .split(/[,，、;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
