import { createTask, createTaskSchema, listTasks } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTaskView } from "@/lib/views";

export const GET = route(async () => {
  const user = await apiUser();
  const tasks = await listTasks(user.id, 30);
  return NextResponse.json({ tasks: tasks.map(toTaskView) });
});

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = createTaskSchema.parse(await req.json());
  const task = await createTask({ userId: user.id, ...body });
  return NextResponse.json({ id: task.id }, { status: 201 });
});
