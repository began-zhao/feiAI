/** 前后端共用的接口数据结构（只包含可序列化的字段）。 */

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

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
  createdAt: string;
  results: { id: string; url: string; width: number | null; height: number | null }[];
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
}
