import "server-only";
import {
  describeErrorCode,
  fileUrl,
  getBatch,
  latestPerCell,
  listModels,
  type AssetRow,
  type BatchSummary,
  type TaskWithResults,
} from "@feiai/core";
import { getDb, inArray, products, templates, type Product, type Result, type Template } from "@feiai/db";
import type {
  AssetView,
  BatchDetailView,
  BatchSummaryView,
  CellView,
  ModelView,
  ProductView,
  ResultView,
  TaskView,
  TemplateView,
} from "./types";

export function toTaskView(t: TaskWithResults): TaskView {
  return {
    id: t.id,
    tool: t.tool,
    provider: t.provider,
    model: t.model,
    status: t.status,
    cost: t.cost,
    count: t.input.count,
    aspectRatio: t.input.aspectRatio,
    userPrompt: t.input.userPrompt ?? null,
    productId: t.input.productId ?? null,
    templateId: t.input.templateId ?? null,
    error: t.status === "failed" ? t.error : null,
    errorLabel: t.status === "failed" ? describeErrorCode(t.errorCode) : null,
    batchId: t.batchId,
    canvasId: t.canvasId,
    sig: t.input.sig ?? null,
    createdAt: t.createdAt.toISOString(),
    results: t.results.flatMap(toResultView),
  };
}

function toResultView(r: Result): ResultView[] {
  return r.storageKey ? [{ id: r.id, url: fileUrl(r.storageKey)!, width: r.width, height: r.height, picked: r.picked }] : [];
}

export function toBatchSummaryView(b: BatchSummary): BatchSummaryView {
  return {
    id: b.id,
    name: b.name,
    tool: b.tool,
    model: b.model,
    aspectRatio: b.aspectRatio,
    countPerItem: b.countPerItem,
    products: b.productIds.length,
    templates: b.templateIds.length,
    cells: b.productIds.length * b.templateIds.length,
    succeeded: b.succeeded,
    failed: b.failed,
    active: b.active,
    credits: b.credits,
    picked: b.picked,
    createdAt: b.createdAt.toISOString(),
  };
}

/** 组装审核矩阵需要的全部数据。商品和模板按批次创建时的顺序排列。 */
export async function loadBatchView(userId: string, batchId: string): Promise<BatchDetailView> {
  const { batch, tasks: list } = await getBatch(userId, batchId);
  const db = getDb();
  const [productRows, templateRows] = await Promise.all([
    db.select().from(products).where(inArray(products.id, batch.productIds)),
    db.select().from(templates).where(inArray(templates.id, batch.templateIds)),
  ]);
  const order = (ids: string[]) => (a: { id: string }, b: { id: string }) => ids.indexOf(a.id) - ids.indexOf(b.id);

  const latest = latestPerCell(list);
  const cells: Record<string, CellView> = {};
  for (const [key, task] of latest) cells[key] = { task: toTaskView(task), kept: [] };
  for (const t of list) {
    const key = `${t.input.productId}|${t.input.templateId}`;
    if (latest.get(key) === t) continue;
    const kept = t.results.filter((r) => r.picked).flatMap(toResultView);
    if (kept.length) (cells[key] ??= { task: null, kept: [] }).kept.push(...kept);
  }

  return {
    id: batch.id,
    name: batch.name,
    tool: batch.tool,
    model: batch.model,
    aspectRatio: batch.aspectRatio,
    countPerItem: batch.countPerItem,
    userPrompt: batch.userPrompt,
    createdAt: batch.createdAt.toISOString(),
    products: productRows.sort(order(batch.productIds)).map(toProductView),
    templates: templateRows.sort(order(batch.templateIds)).map(toTemplateView),
    cells,
  };
}

export function toProductView(p: Product): ProductView {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    sellingPoints: p.sellingPoints,
    imageUrl: fileUrl(p.cutoutImageKey ?? p.originalImageKey),
  };
}

export function toTemplateView(t: Template): TemplateView {
  const [a = "#888888", b = "#555555"] = (t.swatch ?? "").split("/");
  return { id: t.id, tool: t.tool, name: t.name, swatch: [a, b] };
}

export function toAssetView(a: AssetRow, viewerId: string): AssetView {
  return {
    id: a.id,
    url: fileUrl(a.storageKey)!,
    width: a.width,
    height: a.height,
    picked: a.picked,
    createdAt: a.createdAt.toISOString(),
    tool: a.tool,
    model: a.model,
    batchId: a.batchId,
    mine: a.userId === viewerId,
    userName: a.userName,
    sku: a.sku,
    productName: a.productName,
    templateName: a.templateName,
  };
}

/** 可用模型；tools 指定时只保留支持其中至少一个工具的模型。 */
export async function modelViews(tools?: string[]): Promise<ModelView[]> {
  return (await listModels())
    .filter((m) => !tools || m.tools.some((t) => tools.includes(t)))
    .map((m) => ({
      providerId: m.providerId,
      providerName: m.providerName,
      id: m.id,
      name: m.name,
      tools: m.tools,
      creditsPerImage: m.creditsPerImage,
      supportsReference: m.supportsReference,
    }));
}
