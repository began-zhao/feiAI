/** 前后端共用的接口数据结构（只包含可序列化的字段）。 */

export type TaskStatus = "blocked" | "queued" | "running" | "succeeded" | "failed" | "canceled";

export interface TaskView {
  id: string;
  tool: string;
  provider: string;
  model: string;
  status: TaskStatus;
  cost: number;
  count: number;
  aspectRatio: string;
  userPrompt: string | null;
  productId: string | null;
  templateId: string | null;
  error: string | null;
  errorLabel: string | null;
  batchId: string | null;
  canvasId: string | null;
  /** 画布任务的输入签名，用来判断结果是否过期 */
  sig: string | null;
  createdAt: string;
  results: ResultView[];
}

export interface ResultView {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  picked: boolean;
}

export interface ProductView {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  sellingPoints: string[];
  imageUrl: string | null;
}

export interface TemplateView {
  id: string;
  tool: string;
  name: string;
  swatch: [string, string];
}

export interface ModelView {
  providerId: string;
  providerName: string;
  id: string;
  name: string;
  tools: string[];
  creditsPerImage: number;
  supportsReference: boolean;
}

export interface BatchSummaryView {
  id: string;
  name: string;
  tool: string;
  model: string;
  aspectRatio: string;
  countPerItem: number;
  products: number;
  templates: number;
  cells: number;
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

export interface BatchDetailView {
  id: string;
  name: string;
  tool: string;
  model: string;
  aspectRatio: string;
  countPerItem: number;
  userPrompt: string | null;
  createdAt: string;
  products: ProductView[];
  templates: TemplateView[];
  /** key 为 `${productId}|${templateId}` */
  cells: Record<string, CellView>;
}

export interface AssetView {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  picked: boolean;
  createdAt: string;
  tool: string;
  model: string;
  batchId: string | null;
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
