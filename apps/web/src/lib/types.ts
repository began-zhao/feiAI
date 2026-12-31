/** 前后端共用的接口数据结构（只包含可序列化的字段）。 */

export type TaskStatus = "blocked" | "queued" | "running" | "succeeded" | "failed" | "canceled";

export interface TaskView {
  filmNode?: string;
  filmAttempts?: number;
  soundRole?:string;
  transcript?:{start:number;end:number;text:string}[];
  referenceResultId?: string;
  audio?: boolean;
  frames?: import("@feiai/db").TaskInput["frames"];
  frameUrls?: string[];
  needsFrames?: boolean;
  canCancel?: boolean;
  id: string;
  tool: string;
  provider: string;
  model: string;
  status: TaskStatus;
  cost: number;
  count: number;
  aspectRatio: string;
  /** 视频任务的时长（秒）与模式 */
  duration: number | null;
  videoMode?: "first_frame" | "first_last" | "text_to_video" | "omni_ref" | null;
  userPrompt: string | null;
  productId: string | null;
  templateId: string | null;
  error: string | null;
  errorLabel: string | null;
  batchId: string | null;
  canvasId: string | null;
  /** 画布任务的输入签名，用来判断结果是否过期 */
  sig: string | null;
  /** 图片编辑任务的参数 */
  edit: EditInfoView | null;
  createdAt: string;
  results: ResultView[];
}

export interface EditInfoView {
  studio?: import("@feiai/core/validation").StudioStep;
  op: EditOpName;
  /** 在哪张结果上编辑的（原图是上传图 / 商品图时为空） */
  sourceResultId: string | null;
  scale: number | null;
  expand: { top: number; bottom: number; left: number; right: number } | null;
}

/** 编辑器里的一张图：作品库结果、上传图或商品图。 */
export interface EditImageView {
  picked?: boolean;
  kind: "result" | "upload" | "product";
  id: string;
  /** 商品：原图还是透明图 */
  image?: "original" | "cutout";
  url: string;
  width: number;
  height: number;
  label: string;
}

/** 编辑记录：最初的那张图，和之后的所有编辑任务（按时间） */
export interface EditHistoryView {
  root: EditImageView | null;
  versions: TaskView[];
}

export type EditOpName = "cutout" | "erase" | "inpaint" | "outpaint" | "upscale" | "instruct" | "remove_text";

export interface ResultView {
  batchSource?:string;
  id: string;
  url: string;
  type: "image" | "video" | "audio";
  /** 视频封面 */
  posterUrl: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  picked: boolean;
}

export interface ProductReference { id:string;angle:string;url:string;result?:string }

export interface ProductView {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  sellingPoints: string[];
  /** 透明图，没有时是原图 */
  imageUrl: string | null;
  originalUrl: string | null;
  cutoutUrl: string | null;
  cutoutStatus: "none" | "pending" | "running" | "done" | "failed" | "manual";
  cutoutError: string | null;
  /** 归档的商品只在已经引用它的地方显示（画布节点、排版示例），选择器里不再列出 */
  archived: boolean;
}

export interface TemplateView {
  id: string;
  prompt?: string;
  tool: string;
  name: string;
  swatch: [string, string];
  coverUrl: string | null;
  archived: boolean;
}

/** 模板管理页的一行 */
export interface TemplateRowView extends TemplateView {
  prompt: string;
  author: string | null;
  canEdit: boolean;
  updatedAt: string;
}

export interface ProductStatsView {
  active: number;
  archived: number;
  noImage: number;
  cutoutFailed: number;
  cutoutActive: number;
  cutoutMissing: number;
  categories: { name: string; count: number }[];
}

export interface ModelView {
  providerId: string;
  providerName: string;
  id: string;
  name: string;
  tools: string[];
  creditsPerImage: number;
  supportsReference: boolean;
  /** 勾选了「图片编辑」时能做的操作 */
  editOps: EditOpName[];
}

export type BatchKind = "matrix" | "workflow";

export interface BatchSummaryView {
  id: string;
  name: string;
  kind: BatchKind;
  /** 一行说明，例如「白底图 · 3 个商品 × 2 个模板 × 2 张 · 1:1」 */
  summary: string;
  products: number;
  /** 矩阵格数（商品 × 列） */
  cells: number;
  pending: number;
  works: number;
  covers: { url: string | null; video: boolean; videoUrl: string | null }[];
  succeeded: number;
  failed: number;
  active: number;
  credits: number;
  picked: number;
  createdAt: string;
}

/** 审核矩阵的一格：最新的任务，以及更早任务里已经勾选的图（重跑后保留之前的选择）。 */
export interface CellView {
  task: TaskView | null;
  kept: ResultView[];
}

/** 审核矩阵的一列：模板，或工作流的一个输出。 */
export interface ColumnView {
  id: string;
  name: string;
  swatch: [string, string] | null;
  ratio: string;
  count: number;
  /** 视频列：每格出几条几秒的视频 */
  duration: number | null;
}

export interface BatchDetailView {
  credits: number;
  id: string;
  name: string;
  kind: BatchKind;
  /** 标题下的说明 */
  summary: string;
  /** 工作流批次：用了哪个工作流（已删除时 id 为 null），以及填的参数 */
  workflow: { id: string | null; name: string; version: number; params: { label: string; value: string }[] } | null;
  createdAt: string;
  products: ProductView[];
  columns: ColumnView[];
  /** key 为 `${productId}|${columnId}` */
  cells: Record<string, CellView>;
}

export interface WorkflowFieldView {
  node: string;
  key: "text" | "templateId" | "prompt" | "modelKey" | "ratio" | "count" | "duration";
  label: string;
}

export interface WorkflowView {
  scope?: "canvas" | "group";
  id: string;
  name: string;
  description: string;
  version: number;
  author: string;
  mine: boolean;
  /** 来源画布，只有发布者能看到 */
  canvasId: string | null;
  graph: { nodes: unknown[]; edges: unknown[] };
  form: { fields: WorkflowFieldView[]; outputs: { node: string; label: string }[] };
  updatedAt: string;
}

export interface AssetView {
  id: string;
  url: string;
  type: "image" | "video" | "audio";
  posterUrl: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  picked: boolean;
  createdAt: string;
  tool: string;
  model: string;
  batchId: string | null;
  provider: string;
  userPrompt: string | null;
  aspectRatio: string;
  templateId: string | null;
  productId: string | null;
  sourceResultId: string | null;
  mine: boolean;
  userName: string;
  sku: string | null;
  productName: string | null;
  templateName: string | null;
}

export interface ExportPresetView {
  id: string;
  platform: string;
  name: string;
  width: number;
  height: number;
}

export interface LayoutSummaryView {
  id: string;
  name: string;
  width: number;
  height: number;
  layerCount: number;
  author: string;
  canEdit: boolean;
  updatedAt: string;
  thumbUrl: string;
}

export type ApiTokenStatus = "active" | "expired" | "revoked";

export interface ApiTokenView {
  id: string;
  name: string;
  /** 明文开头几位，如 feiai_AbC1 */
  prefix: string;
  status: ApiTokenStatus;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  tasks: number;
  credits: number;
}

export interface AdminApiTokenView extends ApiTokenView {
  owner: { id: string; name: string; email: string; disabled: boolean };
}
