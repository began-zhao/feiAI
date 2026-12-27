import "server-only";
import { AppError, editHistory, fileUrl, resolveEditSource, type CreateEditBody } from "@feiai/core";
import { eq, getDb, products, results, type Task } from "@feiai/db";
import type { EditHistoryView, EditImageView } from "./types";
import { toTaskView } from "./view-model";

export { editSourceParam, parseEditSource } from "./edit-source";

/** 读出原图的地址、尺寸和说明。没有权限或不存在时返回 null。 */
export async function loadEditSource(userId: string, source: CreateEditBody["source"]): Promise<EditImageView | null> {
  try {
    const s = await resolveEditSource(userId, source,true);
    let label = "上传的图片";
    if (source.kind === "product") {
      const [p] = await getDb().select({ sku: products.sku }).from(products).where(eq(products.id, source.id));
      label = `${p?.sku ?? "商品"} · ${source.image === "cutout" ? "透明图" : "商品图"}`;
    } else if (source.kind === "result") label = "作品库图片";
    return { kind: source.kind, id: source.id, image: source.image, url: fileUrl(s.key)!, width: s.width, height: s.height, label };
  } catch (err) {
    if (err instanceof AppError) return null;
    throw err;
  }
}

/** 编辑记录。最初那张图是上传图 / 商品图时，从第一个编辑任务的原图还原出来。 */
export async function loadEditHistory(resultId: string,userId:string): Promise<EditHistoryView> {
  const h = await editHistory(resultId);
  const versions = h.versions.map((v) => toTaskView({ ...v.task, results: v.results }));
  let root: EditImageView | null = null;
  if (h.rootResultId) {
    const [r] = await getDb().select().from(results).where(eq(results.id, h.rootResultId));
    if (r?.storageKey) root = { kind: "result", id: r.id, url: fileUrl(r.storageKey)!, width: r.width ?? 0, height: r.height ?? 0, label: "原图",picked:r.picked };
  } else if (h.versions[0]) {
    const first=h.versions[0].task;
    if(first.input.edit?.origin?.kind!=="upload"||first.userId===userId)root = originOf(first);
  }
  return { root, versions };
}

function originOf(t: Task): EditImageView | null {
  const key = t.input.referenceImageKeys?.[0];
  const o = t.input.edit?.origin;
  if (!key || !o) return null;
  return {
    kind: o.kind,
    id: o.id,
    image: o.image,
    url: fileUrl(key)!,
    width: t.input.edit?.width ?? 0,
    height: t.input.edit?.height ?? 0,
    label: o.kind === "product" ? (o.image === "cutout" ? "商品透明图" : "商品图") : "上传的图片",
  };
}
