import type { ToolKind } from "@feiai/db";

export type AspectRatio = "1:1" | "3:4" | "9:16" | "16:9";
export const ASPECT_RATIOS: AspectRatio[] = ["1:1", "3:4", "9:16", "16:9"];

export interface ModelInfo {
  id: string;
  name: string;
  /** 这个模型可以用在哪些工具上。 */
  tools: ToolKind[];
  /** 每张图消耗的额度（点）。 */
  creditsPerImage: number;
  /** 是否支持传入参考图（商品图）。 */
  supportsReference: boolean;
}

export interface ReferenceImage {
  data: Buffer;
  mime: string;
}

export interface GenerateImageRequest {
  model: string;
  prompt: string;
  aspectRatio: AspectRatio;
  count: number;
  seed?: number;
  /** 一般是商品的透明底图，要求模型保持商品外观不变。 */
  references: ReferenceImage[];
}

export interface GeneratedFile {
  data: Buffer;
  mime: string;
  width?: number;
  height?: number;
}

/**
 * 提交的结果：同步供应商直接返回文件；异步供应商返回任务 id，
 * worker 会在 pollAfterMs 之后调用 poll。
 */
export type SubmitOutcome =
  | { kind: "done"; files: GeneratedFile[] }
  | { kind: "pending"; providerTaskId: string; pollAfterMs: number };

export interface ImageProvider {
  id: string;
  name: string;
  models: ModelInfo[];
  /** 是否已经填好 Key 等配置。没配置的供应商不会出现在界面里。 */
  isConfigured(): boolean;
  submit(req: GenerateImageRequest): Promise<SubmitOutcome>;
  poll?(providerTaskId: string, req: GenerateImageRequest): Promise<SubmitOutcome>;
}
