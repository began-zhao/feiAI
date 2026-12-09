import { createBatch, createBatchSchema, createWorkflowBatch, createWorkflowBatchSchema, listBatches } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toBatchSummaryView } from "@/lib/views";

export const GET = route(async () => {
  const user = await apiUser();
  return NextResponse.json({ batches: (await listBatches(user.id)).map(toBatchSummaryView) });
});

/** kind: "workflow" 用工作流批量生产，否则是商品 × 模板矩阵。 */
export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const json = (await req.json()) as { kind?: unknown };
  const batch =
    json?.kind === "workflow"
      ? await createWorkflowBatch({ userId: user.id, ...createWorkflowBatchSchema.parse(json) })
      : await createBatch({ userId: user.id, ...createBatchSchema.parse(json) });
  return NextResponse.json({ id: batch.id }, { status: 201 });
});
