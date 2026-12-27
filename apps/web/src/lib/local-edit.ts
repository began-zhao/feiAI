import { nearestRatio } from "@feiai/core/edit-ops";
import { createEditSchema, studioStep, localOps } from "@feiai/core/validation";
import type { TaskInput } from "@feiai/db";
import { z } from "zod";

export const localBody = z.object({
  source: createEditSchema.shape.source,
  replacement: z.string().startsWith("/api/files/products/").max(600).optional(),
  step: studioStep.extend({ tool: z.enum(localOps) }).refine((s) => s.fit !== "扩图" && s.fill !== "AI 场景", "请从模型编辑入口执行"),
});
export function localSpec(
  { source, step }: z.infer<typeof localBody>,
  original: { key: string; resultId?: string; productId?: string; width: number; height: number },
  files: { width: number | null; height: number | null }[],
) {
  const input: TaskInput = {
    prompt: step.tool,
    productId: original.productId,
    count: files.length,
    aspectRatio: nearestRatio(files[0]!.width ?? 1, files[0]!.height ?? 1),
    referenceImageKeys: [original.key],
    edit: {
      op: "instruct",
      studio: step,
      width: original.width,
      height: original.height,
      origin: source.kind === "result" ? undefined : { ...source, kind: source.kind },
    },
  };
  return { tool: "edit" as const, provider: "local", model: "studio-" + step.tool, input, cost: 0, sourceResultId: original.resultId };
}

export const retouchBatch = z.object({ name: z.string().trim().min(1).max(80), ids: z.array(z.uuid()).min(1).max(100) });
export function batchValues(body: z.infer<typeof retouchBatch>, rows: import("@feiai/db").Task[], userId: string) {
  const productIds = rows.map((t) => t.input.productId!);
  if (
    rows.length !== body.ids.length ||
    new Set(productIds).size !== productIds.length ||
    rows.some((t) => !t.input.productId || t.tool !== "edit" || t.status !== "succeeded" || t.userId !== userId || t.batchId || t.canvasId)
  )
    return null;
  return {
    name: body.name,
    userId,
    kind: "matrix" as const,
    tool: "edit" as const,
    productIds,
    templateIds: [],
    countPerItem: Math.max(...rows.map((t) => t.input.count)),
    aspectRatio: "1:1",
    model: "精修工作流",
    provider: null,
    workflow: null,
    workflowId: null,
    userPrompt: null,
  };
}
