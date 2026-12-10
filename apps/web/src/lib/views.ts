import "server-only";
import { getBatch, listModels } from "@feiai/core";
import { getDb, inArray, products, templates, type Template } from "@feiai/db";
import type { BatchDetailView, ModelView } from "./types";
import { batchTemplateIds, buildBatchView, toModelView } from "./view-model";

export {
  toAssetView,
  toBatchSummaryView,
  toLayoutSummaryView,
  toProductView,
  toResultView,
  toTaskView,
  toTemplateRowView,
  toTemplateView,
  toWorkflowView,
} from "./view-model";

/** 组装审核矩阵需要的全部数据。 */
export async function loadBatchView(userId: string, batchId: string): Promise<BatchDetailView> {
  const { batch, tasks: list } = await getBatch(userId, batchId);
  const db = getDb();
  const ids = batchTemplateIds(batch);
  const [productRows, templateRows, models] = await Promise.all([
    db.select().from(products).where(inArray(products.id, batch.productIds)),
    ids.length ? db.select().from(templates).where(inArray(templates.id, ids)) : Promise.resolve([] as Template[]),
    batch.workflow ? listModels() : Promise.resolve([]),
  ]);
  return buildBatchView(batch, list, productRows, templateRows, models);
}

/** 可用模型；tools 指定时只保留支持其中至少一个工具的模型。 */
export async function modelViews(tools?: string[]): Promise<ModelView[]> {
  return (await listModels()).filter((m) => !tools || m.tools.some((t) => tools.includes(t))).map(toModelView);
}
