import { createTask, createTaskSchema, listTasks, tasksByIds } from "@feiai/core";
import { z } from "zod";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTaskView } from "@/lib/views";

/** 不带参数时返回工作台最近的任务；?ids=a,b 返回指定的任务（画布轮询用，最多 100 个）。 */
export const GET = route(async (req: Request) => {
  const user = await apiUser();
  const ids = new URL(req.url).searchParams.get("ids");
  const tasks = ids
    ? await tasksByIds(user.id, z.array(z.uuid("id 无效")).max(100).parse(ids.split(",").filter(Boolean)))
    : await listTasks(user.id, 30);
  return NextResponse.json({ tasks: tasks.map(toTaskView) });
});

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = createTaskSchema.parse(await req.json());
  const task = await createTask({ userId: user.id, ...body });
  return NextResponse.json({ id: task.id }, { status: 201 });
});
