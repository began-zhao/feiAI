import { createBatch, createBatchSchema, listBatches } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toBatchSummaryView } from "@/lib/views";

export const GET = route(async () => {
  const user = await apiUser();
  return NextResponse.json({ batches: (await listBatches(user.id)).map(toBatchSummaryView) });
});

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = createBatchSchema.parse(await req.json());
  const batch = await createBatch({ userId: user.id, ...body });
  return NextResponse.json({ id: batch.id }, { status: 201 });
});
