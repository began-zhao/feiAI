import { assetsByIds, exportAssetsSchema } from "@feiai/core";
import { exportZipResponse } from "@/lib/export-zip";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", video: "商品视频" };

/**
 * 作品库导出。用普通表单 POST 提交（字段：resultIds、presets 用逗号分隔，fit，layoutId 可选），
 * 这样浏览器直接接管下载，大文件不用先读进页面内存。
 */
export const POST = route(async (req: Request) => {
  await apiUser();
  const form = await req.formData();
  const list = (k: string) => String(form.get(k) ?? "").split(",").filter(Boolean);
  const opts = exportAssetsSchema.parse({
    folders: form.get("folders") ? JSON.parse(String(form.get("folders"))) : undefined,
    resultIds: list("resultIds"),
    presets: list("presets"),
    fit: form.get("fit") || undefined,
    layoutId: form.get("layoutId") || undefined,
  });
  const rows = await assetsByIds(opts.resultIds);
  if (rows.length === 0) throw new HttpError(404, "没有找到要导出的作品");
  const stamp = new Date().toISOString().slice(0, 10);
  return exportZipResponse(
    `作品导出-${stamp}`,
    rows.map((r) => ({
      id: r.id,
      storageKey: r.storageKey,
      folder: opts.folders?.[r.id] ?? r.sku ?? "未关联商品",
      base: r.templateName ?? TOOL_LABEL[r.tool] ?? r.tool,
      productId: r.productId,
    })),
    opts,
  );
});
