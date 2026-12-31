/**
 * 数据库行 → 前端视图的纯映射。服务端页面和演示站的模拟服务端共用，不访问数据库。
 */
import type { AdminApiTokenRow, ApiTokenRow, AssetRow, BatchSummary, LayoutSummary, ModelOption, TaskWithResults, WorkflowSummary } from "@feiai/core";
import { isGen, nodeRatio, savedTaskSignature, type GraphEdge, type GraphNode } from "@feiai/core/canvas-graph";
import { EDIT_META } from "@feiai/core/edit-ops";
import { SAMPLE_PRODUCT, fieldDefault, fieldId, instantiate, type WorkflowForm } from "@feiai/core/canvas-workflow";
import { cellKeyOf, describeErrorCode, fileUrl, latestPerCell } from "@feiai/core/shared";
import type { Batch, Product, Result, Template } from "@feiai/db";
import type {
  AdminApiTokenView,
  ApiTokenView,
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
  TemplateRowView,
  TemplateView,
  WorkflowView,
} from "./types";

export function toTaskView(t: TaskWithResults): TaskView {
  const ref = t.canvasId && t.input.refPlan?.length === 1 ? t.input.refPlan[0] : undefined;
  return {
    id: t.id,
    referenceResultId: ref && "resultId" in ref ? ref.resultId : undefined,
    tool: t.tool,
    provider: t.provider,
    filmNode: t.input.composition?.node,
    filmAttempts: t.provider === "film" ? t.attempts : undefined,
    soundRole:t.input.speech?.role,
    transcript:t.input.speech?.role==='字幕'&&t.results[0]?.text?JSON.parse(t.results[0].text):undefined,
    model: t.model,
    status: t.status,
    cost: t.cost,
    count: t.input.count,
    audio: t.input.audio,
    frames: t.input.frames,
    frameUrls: t.input.frames ? t.input.referenceImageKeys?.map(key => fileUrl(key)!) : undefined,
    canCancel: t.status === "queued" && !t.startedAt && !t.batchId && !t.canvasId && !t.apiTokenId,
    needsFrames: !t.input.frames && (t.input.referenceImageKeys?.length ?? 0) > (t.input.productId ? 1 : 0),
    aspectRatio: t.input.aspectRatio,
    duration: t.input.mediaEdit ? (t.input.mediaEdit.to-t.input.mediaEdit.from) : t.tool === "video" ? (t.input.duration ?? 5) : null,
    videoMode: t.tool === "video" ? (t.input.videoMode ?? "first_frame") : null,
    userPrompt: t.input.userPrompt ?? null,
    productId: t.input.productId ?? null,
    templateId: t.input.templateId ?? null,
    error: t.status === "failed" ? t.error : null,
    errorLabel: t.status === "failed" ? describeErrorCode(t.errorCode) : null,
    batchId: t.batchId,
    canvasId: t.canvasId,
    sig: savedTaskSignature(t) ?? null,
    edit: t.input.edit
      ? { op: t.input.edit.op, studio: t.input.edit.studio as import("@feiai/core/validation").StudioStep | undefined, sourceResultId: t.sourceResultId, scale: t.input.edit.scale ?? null, expand: t.input.edit.expand ?? null }
      : null,
    createdAt: t.createdAt.toISOString(),
    results: t.results.flatMap(toResultView),
  };
}

export function toResultView(r: Result): ResultView[] {
  if (!r.storageKey) return [];
  const video = r.type === "video";
  return [
    {
      id: r.id,
      url: fileUrl(r.storageKey)!,
      type: video ? "video" : r.type==="audio"?"audio":"image",
      posterUrl: video ? fileUrl(r.posterKey) : null,
      durationMs: video || r.type==="audio" ? r.durationMs : null,
      width: r.width,
      height: r.height,
      picked: r.picked,
    },
  ];
}

const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", video: "商品视频", edit: "图片编辑" };

export function toBatchSummaryView(b: BatchSummary): BatchSummaryView {
  const summary =
    b.kind === "workflow"
      ? `工作流「${b.workflow?.name ?? "已删除"}」v${b.workflow?.version ?? 1} · ${b.productIds.length} 个商品 × ${b.workflow?.form.outputs.length ?? 0} 个输出`
      : b.tool==="edit"? "图片精修 · "+b.productIds.length+" 个商品" : `${TOOL_LABEL[b.tool ?? ""] ?? b.tool} · ${b.productIds.length} 个商品 × ${b.templateIds.length} 个模板 × ${b.countPerItem} 张 · ${b.aspectRatio}`;
  return {
    id: b.id,
    name: b.name,
    kind: b.kind,
    summary,
    products: b.productIds.length,
    cells: b.cells,
    pending: b.pending,
    works: b.works,
    covers: b.covers.map((r) => ({
      url: fileUrl(r.type === "video" ? r.posterKey : r.storageKey),
      video: r.type === "video",
      videoUrl: r.type === "video" ? fileUrl(r.storageKey) : null,
    })),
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
    cutoutUrl: fileUrl(p.cutoutImageKey),
    cutoutStatus: p.cutoutStatus,
    cutoutError: p.cutoutStatus === "failed" ? p.cutoutError : null,
    archived: !!p.archivedAt,
  };
}

export function toTemplateView(t: Template): TemplateView {
  return { id: t.id, tool: t.tool, name: t.name, swatch: swatchOf(t), coverUrl: fileUrl(t.coverKey), archived: !!t.archivedAt };
}

export function toTemplateRowView(t: Template & { author: string | null; canEdit: boolean }): TemplateRowView {
  return { ...toTemplateView(t), prompt: t.prompt, author: t.author, canEdit: t.canEdit, updatedAt: t.updatedAt.toISOString() };
}

export function toAssetView(a: AssetRow, viewerId: string): AssetView {
  return {
    id: a.id,
    url: fileUrl(a.storageKey)!,
    type: a.type,
    posterUrl: a.type === "video" ? fileUrl(a.posterKey) : null,
    durationMs: a.type !== "image" ? a.durationMs : null,
    width: a.width,
    height: a.height,
    picked: a.picked,
    createdAt: a.createdAt.toISOString(),
    tool: a.tool,
    model: a.model,
    batchId: a.batchId,
    provider: a.provider,
    userPrompt: a.userPrompt,
    aspectRatio: a.aspectRatio,
    templateId: a.templateId,
    productId: a.productId,
    sourceResultId: a.sourceResultId,
    mine: a.userId === viewerId,
    userName: a.userName,
    sku: a.sku,
    productName: a.productName,
    templateName: a.templateName,
  };
}

/** 组装审核矩阵需要的全部数据。商品和列按批次创建时的顺序排列。 */
export function buildBatchView(
  batch: Batch,
  list: TaskWithResults[],
  productRows: Product[],
  templateRows: Template[],
  models: Pick<ModelOption, "providerId" | "id" | "name">[],
): BatchDetailView {
  const wf = batch.workflow;
  const graph = wf ? (wf.graph as { nodes: GraphNode[]; edges: GraphEdge[] }) : null;
  const templateById = new Map(templateRows.map((t) => [t.id, t]));
  const order = (ids: string[]) => (a: { id: string }, b: { id: string }) => ids.indexOf(a.id) - ids.indexOf(b.id);
  const latest = latestPerCell(batch, list);
  const cells: Record<string, CellView> = {};
  for (const [key, task] of latest) cells[key] = { task: toTaskView(task), kept: [] };
  for (const t of list) {
    const key = cellKeyOf(batch, t.input);
    if (!key || latest.get(key) === t) continue;
    const kept = t.results.filter(r=>r.picked||t.input.batchSource).flatMap(toResultView)
      .map(r=>({...r,batchSource:t.input.batchSource}));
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
      const gen = n && isGen(n) ? n : null;
      return {
        id: o.node,
        name: o.label,
        swatch: null,
        ratio: gen ? nodeRatio(gen.id, g.nodes, g.edges) : "1:1",
        count: !gen ? 1 : gen.type === "edit" && !EDIT_META[gen.data.op].multi ? 1 : gen.data.count,
        duration: gen?.type === "video" ? gen.data.duration : null,
      };
    });
    const show = (f: WorkflowForm["fields"][number]): string => {
      const v = wf.values[fieldId(f)] ?? fieldDefault(graph, f);
      if (v === undefined || v === "") return "—";
      if (f.key === "templateId") return templateById.get(String(v))?.name ?? "已删除的模板";
      if (f.key === "modelKey") return models.find((m) => `${m.providerId}::${m.id}` === v)?.name ?? String(v).split("::")[1] ?? String(v);
      if (f.key === "count") return `${v} 张`;
      if (f.key === "duration") return `${v} 秒`;
      return clip(String(v));
    };
    workflow = { id: batch.workflowId, name: wf.name, version: wf.version, params: form.fields.map((f) => ({ label: f.label, value: show(f) })) };
    summary = `工作流「${wf.name}」v${wf.version} · ${columns.length} 个输出`;
  } else {
    columns = batch.tool==="edit"?[{id:"retouch",name:"精修成图",swatch:null,ratio:"1:1",count:batch.countPerItem??1,duration:null}]:batch.templateIds.flatMap((id) => {
      const t = templateById.get(id);
      return t ? [{ id, name: t.name, swatch: swatchOf(t), ratio: batch.aspectRatio ?? "1:1", count: batch.countPerItem ?? 1, duration: null }] : [];
    });
    summary = [TOOL_LABEL[batch.tool ?? ""] ?? batch.tool, batch.model, batch.aspectRatio, `每格 ${batch.countPerItem} 张`, batch.userPrompt && `“${batch.userPrompt}”`]
      .filter(Boolean)
      .join(" · ");
  }

  return {
    credits: list.reduce((sum,t)=>sum+(t.status==="failed"?0:t.cost),0),
    id: batch.id,
    name: batch.name,
    kind: batch.kind,
    summary,
    workflow,
    createdAt: batch.createdAt.toISOString(),
    products: productRows.filter((p) => batch.productIds.includes(p.id)).sort(order(batch.productIds)).map(toProductView),
    columns,
    cells,
  };
}


/** 审核矩阵要显示名字的模板：工作流里用到的（含参数里换过的），或矩阵的列模板。 */
export function batchTemplateIds(batch: Batch): string[] {
  const wf = batch.workflow;
  if (!wf) return batch.templateIds;
  const graph = wf.graph as { nodes: GraphNode[] };
  return graph.nodes
    .flatMap((n) => (n.type === "template" && n.data.templateId ? [n.data.templateId] : []))
    .concat(Object.values(wf.values).filter((v): v is string => typeof v === "string"))
    .filter((id) => /^[0-9a-f-]{36}$/i.test(id));
}

export function toModelView(m: ModelOption): ModelView {
  return {
    providerId: m.providerId,
    providerName: m.providerName,
    id: m.id,
    name: m.name,
    tools: m.tools,
    creditsPerImage: m.creditsPerImage,
    supportsReference: m.supportsReference,
    editOps: m.editOps ?? [],
  };
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

export function toApiTokenView(t: ApiTokenRow): ApiTokenView {
  return {
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    status: t.status,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: iso(t.lastUsedAt),
    expiresAt: iso(t.expiresAt),
    revokedAt: iso(t.revokedAt),
    tasks: t.tasks,
    credits: t.credits,
  };
}

export function toAdminApiTokenView(t: AdminApiTokenRow): AdminApiTokenView {
  return { ...toApiTokenView(t), owner: t.owner };
}
