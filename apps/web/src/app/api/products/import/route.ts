import { importItemsSchema, importProducts, type ImageInput } from "@feiai/core";
import { NextResponse } from "next/server";
import { formImage, formText } from "@/lib/form";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

/**
 * 批量导入的一批（前端分批调用）。multipart：
 * - items：JSON 数组，[{ sku, name?, category?, sellingPoints?, image?: "f0" }]，最多 50 个
 * - f0、f1…：图片文件，字段名对应 items 里的 image
 * 已存在的 SKU 只更新传了的字段，不存在的新建。返回每个商品的结果，一个出错不影响其他的。
 */
export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const form = await req.formData();
  let raw: unknown;
  try {
    raw = JSON.parse(formText(form, "items") ?? "");
  } catch {
    throw new HttpError(400, "items 不是有效的 JSON");
  }
  const items = importItemsSchema.parse(raw);
  const files = new Map<string, ImageInput>();
  for (const item of items) {
    if (!item.image || files.has(item.image)) continue;
    const image = await formImage(form, item.image);
    if (image) files.set(item.image, image);
  }
  return NextResponse.json({ results: await importProducts(user.id, items, files) });
});
