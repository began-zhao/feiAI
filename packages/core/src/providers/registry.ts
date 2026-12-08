import type { ToolKind } from "@feiai/db";
import { mockProvider } from "./mock";
import type { ImageProvider, ModelInfo } from "./types";
import { volcengineProvider } from "./volcengine";

/** 新增供应商：实现 ImageProvider，然后加到这个数组里。 */
const ALL: ImageProvider[] = [volcengineProvider, mockProvider];

export function listProviders(): ImageProvider[] {
  return ALL.filter((p) => p.isConfigured());
}

export function getProvider(id: string): ImageProvider | undefined {
  return listProviders().find((p) => p.id === id);
}

export function findModel(providerId: string, modelId: string): { provider: ImageProvider; model: ModelInfo } | undefined {
  const provider = getProvider(providerId);
  const model = provider?.models.find((m) => m.id === modelId);
  return provider && model ? { provider, model } : undefined;
}

export interface ModelOption extends ModelInfo {
  providerId: string;
  providerName: string;
}

/** 某个工具可选的所有模型，已配置的真实供应商排在 Mock 前面。 */
export function modelsForTool(tool: ToolKind): ModelOption[] {
  return listProviders().flatMap((p) =>
    p.models.filter((m) => m.tools.includes(tool)).map((m) => ({ ...m, providerId: p.id, providerName: p.name })),
  );
}
