import "server-only";
import {
  cellKeyOf,
  describeErrorCode,
  fileUrl,
  getBatch,
  latestPerCell,
  listModels,
  type AssetRow,
  type BatchSummary,
  type LayoutSummary,
  type TaskWithResults,
  type WorkflowSummary,
} from "@feiai/core";
import type { GraphEdge, GraphNode } from "@feiai/core/canvas-graph";
import { SAMPLE_PRODUCT, fieldDefault, fieldId, instantiate, type WorkflowForm } from "@feiai/core/canvas-workflow";
import { getDb, inArray, products, templates, type Product, type Result, type Template } from "@feiai/db";
import type {
  AssetView,
  BatchDetailView,
  BatchSummaryView,
  CellView,
  ColumnView,
  LayoutSummaryView,
  ModelView,
  ProductView,
  ResultView,
  TaskView,
  TemplateView,
  WorkflowView,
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

const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成" };

export function toBatchSummaryView(b: BatchSummary): BatchSummaryView {
  const summary =
    b.kind === "workflow"
      ? `工作流「${b.workflow?.name ?? "已删除"}」v${b.workflow?.version ?? 1} · ${b.productIds.length} 个商品 × ${b.workflow?.form.outputs.length ?? 0} 个输出`
      : `${TOOL_LABEL[b.tool ?? ""] ?? b.tool} · ${b.productIds.length} 个商品 × ${b.templateIds.length} 个模板 × ${b.countPerItem} 张 · ${b.aspectRatio}`;
  return {
    id: b.id,
    name: b.name,
    kind: b.kind,
    summary,
    products: b.productIds.length,
    cells: b.cells,
    succeeded: b.succeeded,
    failed: b.failed,
    active: b.active,
    credits: b.credits,
    picked: b.picked,
    createdAt: b.createdAt.toISOString(),
  };
}

const swatchOf = (t: Template): [string, string] => {
  const [a = "#888888", b = "#555555"] = (t.swatch ?? "").split("/");
  return [a, b];
};
const clip = (v: string, n = 24) => (v.length > n ? `${v.slice(0, n)}…` : v);

/** 组装审核矩阵需要的全部数据。商品和列按批次创建时的顺序排列。 */
export async function loadBatchView(userId: string, batchId: string): Promise<BatchDetailView> {
  const { batch, tasks: list } = await getBatch(userId, batchId);
  const db = getDb();
  const wf = batch.workflow;
  const graph = wf ? (wf.graph as { nodes: GraphNode[]; edges: GraphEdge[] }) : null;
  // 工作流里用到的模板（列名、参数显示）或矩阵的列模板
  const templateIds = graph
    ? graph.nodes.flatMap((n) => (n.type === "template" && n.data.templateId ? [n.data.templateId] : [])).concat(
        Object.values(wf!.values).filter((v): v is string => typeof v === "string"),
      )
    : batch.templateIds;
  const uuidLike = templateIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  const [productRows, templateRows] = await Promise.all([
    db.select().from(products).where(inArray(products.id, batch.productIds)),
    uuidLike.length ? db.select().from(templates).where(inArray(templates.id, uuidLike)) : Promise.resolve([] as Template[]),
  ]);
  const templateById = new Map(templateRows.map((t) => [t.id, t]));
  const order = (ids: string[]) => (a: { id: string }, b: { id: string }) => ids.indexOf(a.id) - ids.indexOf(b.id);

  const latest = latestPerCell(batch, list);
  const cells: Record<string, CellView> = {};
  for (const [key, task] of latest) cells[key] = { task: toTaskView(task), kept: [] };
  for (const t of list) {
    const key = cellKeyOf(batch, t.input);
    if (!key || latest.get(key) === t) continue;
    const kept = t.results.filter((r) => r.picked).flatMap(toResultView);
    if (kept.length) (cells[key] ??= { task: null, kept: [] }).kept.push(...kept);
  }

  let columns: ColumnView[];
  let summary: string;
  let workflow: BatchDetailView["workflow"] = null;
  if (wf && graph) {
    const form = wf.form as WorkflowForm;
    const g = instantiate(graph, form, SAMPLE_PRODUCT, wf.values);
    columns = form.outputs.map((o) => {
      const n = g.nodes.find((x) => x.id === o.node);
      return { id: o.node, name: o.label, swatch: null, ratio: n?.type === "generate" ? n.data.ratio : "1:1", count: n?.type === "generate" ? n.data.count : 1 };
    });
    const models = await listModels();
    const show = (f: WorkflowForm["fields"][number]): string => {
      const v = wf.values[fieldId(f)] ?? fieldDefault(graph, f);
      if (v === undefined || v === "") return "—";
      if (f.key === "templateId") return templateById.get(String(v))?.name ?? "已删除的模板";
      if (f.key === "modelKey") return models.find((m) => `${m.providerId}::${m.id}` === v)?.name ?? String(v).split("::")[1] ?? String(v);
      if (f.key === "count") return `${v} 张`;
      return clip(String(v));
    };
    workflow = { id: batch.workflowId, name: wf.name, version: wf.version, params: form.fields.map((f) => ({ label: f.label, value: show(f) })) };
    summary = `工作流「${wf.name}」v${wf.version} · ${columns.length} 个输出`;
  } else {
    columns = batch.templateIds.flatMap((id) => {
      const t = templateById.get(id);
      return t ? [{ id, name: t.name, swatch: swatchOf(t), ratio: batch.aspectRatio ?? "1:1", count: batch.countPerItem ?? 1 }] : [];
    });
    summary = [TOOL_LABEL[batch.tool ?? ""] ?? batch.tool, batch.model, batch.aspectRatio, `每格 ${batch.countPerItem} 张`, batch.userPrompt && `“${batch.userPrompt}”`]
      .filter(Boolean)
      .join(" · ");
  }

  return {
    id: batch.id,
    name: batch.name,
    kind: batch.kind,
    summary,
    workflow,
    createdAt: batch.createdAt.toISOString(),
    products: productRows.sort(order(batch.productIds)).map(toProductView),
    columns,
    cells,
  };
}

export function toWorkflowView(w: WorkflowSummary): WorkflowView {
  return { ...w, updatedAt: w.updatedAt.toISOString() };
}

export function toLayoutSummaryView(l: LayoutSummary): LayoutSummaryView {
  const v = l.updatedAt.getTime().toString(36);
  return { ...l, updatedAt: l.updatedAt.toISOString(), thumbUrl: `/api/layouts/${l.id}/preview?size=480&v=${v}` };
}

export function toProductView(p: Product): ProductView {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    sellingPoints: p.sellingPoints,
    imageUrl: fileUrl(p.cutoutImageKey ?? p.originalImageKey),
    originalUrl: fileUrl(p.originalImageKey),
  };
}

export function toTemplateView(t: Template): TemplateView {
  return { id: t.id, tool: t.tool, name: t.name, swatch: swatchOf(t) };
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
