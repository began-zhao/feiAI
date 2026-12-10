import { createBatch, createBatchSchema, createWorkflowBatch, createWorkflowBatchSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { readJson, v1 } from "@/lib/api-v1";

/**
 * 批量生产。kind 为 "workflow" 时用工作流（每个商品跑一遍整张图），否则是商品 × 模板矩阵。
 * 额度一次性预扣，不够时一个任务都不会创建。
 */
export const POST = v1(async ({ user, tokenId, req }) => {
  const json = (await readJson(req)) as { kind?: unknown };
  const batch =
    json?.kind === "workflow"
      ? await createWorkflowBatch({ userId: user.id, ...createWorkflowBatchSchema.parse(json), apiTokenId: tokenId })
      : await createBatch({ userId: user.id, ...createBatchSchema.parse(json), apiTokenId: tokenId });
  return NextResponse.json({ batch: { id: batch.id, name: batch.name, kind: batch.kind, createdAt: batch.createdAt.toISOString() } }, { status: 201 });
});
