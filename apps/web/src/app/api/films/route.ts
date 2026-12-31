import { z } from "zod";
import { and, desc, eq, getDb, inArray, sql, tasks } from "@feiai/db";
import { filmRequest, listTasksWhere } from "@feiai/core";
import { apiUser } from "@/lib/session";
import { HttpError, route } from "@/lib/http";
import { toTaskView } from "@/lib/view-model";

import { atNode, filmAvailable, submitFilm } from "@/lib/film-jobs";
const active = inArray(tasks.status, ["running", "queued"]);

export const GET = route(async (req: Request) => {
  const user = await apiUser();
  const { canvas, node } = filmRequest.partial({ node: true }).parse(Object.fromEntries(new URL(req.url).searchParams));
  const key = sql`${tasks.input}->'composition'->>'node'`;
  // 新任务失败或被取消时，仍要恢复上一次成功导出的版本。
  const success = sql.raw("status = 'succeeded'");
  const latest = getDb()
    .selectDistinctOn([key, success], { id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.userId, user.id), eq(tasks.canvasId, canvas), eq(tasks.provider, "film")))
    .orderBy(key, success, desc(tasks.createdAt));
  const [online, list] = await Promise.all([
    filmAvailable(),
    listTasksWhere(node ? atNode(user.id, canvas, node) : inArray(tasks.id, latest), node ? 20 : undefined),
  ]);
  return Response.json({ online, jobs: list.map(toTaskView) });
});

export const POST = route(async (req: Request) =>
  submitFilm((await apiUser()).id, filmRequest.parse(await req.json())),
);

export const DELETE = route(async (req: Request) => {
  const user = await apiUser();
  const { id } = z.object({ id: z.uuid() }).parse(await req.json());
  const [canceled] = await getDb()
    .update(tasks)
    .set({ status: "canceled", lockedAt: null, finishedAt: new Date() })
    .where(and(eq(tasks.id, id), eq(tasks.userId, user.id), eq(tasks.provider, "film"), active))
    .returning({ id: tasks.id });
  if (!canceled) throw new HttpError(409, "任务已结束或不可取消");
  return Response.json(canceled);
});
