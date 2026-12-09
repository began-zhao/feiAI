import { exportOptionsSchema, pickedFiles } from "@feiai/core";
import { z } from "zod";
import { exportZipResponse } from "@/lib/export-zip";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/**
 * 把批次里勾选的图片按 SKU 打包下载。
 * ?presets=original,taobao-1x1&fit=contain 选择导出尺寸，不传时只导出原图；&layout=<id> 套用排版。
 */
export const GET = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const url = new URL(req.url);
  const opts = exportOptionsSchema.parse({
    presets: (url.searchParams.get("presets") || "original").split(",").filter(Boolean),
    fit: url.searchParams.get("fit") || undefined,
    layoutId: url.searchParams.get("layout") || undefined,
  });

  const { batch, files } = await pickedFiles(user.id, id);
  if (files.length === 0) throw new HttpError(400, "还没有勾选任何图片");
  return exportZipResponse(
    batch.name,
    files.map((f) => ({ id: f.id, storageKey: f.storageKey, folder: f.sku, base: f.columnName, productId: f.productId })),
    opts,
  );
});
