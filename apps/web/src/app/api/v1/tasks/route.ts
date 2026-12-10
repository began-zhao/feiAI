import { createTask, createTaskSchema, listTasksWhere } from "@feiai/core";
import { and, eq, lt, tasks } from "@feiai/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson, v1 } from "@/lib/api-v1";
import { toV1Task } from "@/lib/v1-views";

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["blocked", "queued", "running", "succeeded", "failed", "canceled"]).optional(),
  batchId: z.uuid("batchId 无效").optional(),
  /** 上一页最后一个任务的 createdAt，取比它更早的任务 */
  before: z.iso.datetime({ offset: true, message: "before 需要是 ISO 时间" }).optional(),
});

/** 自己的任务，最新的在前（包含网页上、批量和画布里发起的）。 */
export const GET = v1(async ({ user, req, origin }) => {
  const q = listQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
  const rows = await listTasksWhere(
    and(
      eq(tasks.userId, user.id),
      q.status ? eq(tasks.status, q.status) : undefined,
      q.batchId ? eq(tasks.batchId, q.batchId) : undefined,
      q.before ? lt(tasks.createdAt, new Date(q.before)) : undefined,
    ),
    q.limit,
  );
  const next = rows.length === q.limit ? rows[rows.length - 1]!.createdAt.toISOString() : null;
  return NextResponse.json({ tasks: rows.map((t) => toV1Task(t, origin)), next });
});

/** 提交一次生成：场景图、白底图、自由生成或图生视频。立即返回排队中的任务，用 GET /tasks/{id}?wait=30 等结果。 */
export const POST = v1(async ({ user, tokenId, req, origin }) => {
  const body = createTaskSchema.parse(await readJson(req));
  const task = await createTask({ userId: user.id, ...body, apiTokenId: tokenId });
  return NextResponse.json({ task: toV1Task({ ...task, results: [] }, origin) }, { status: 201 });
});
