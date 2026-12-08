import { createTask, createTaskSchema, listTasks } from "@feiai/core";
import { NextResponse } from "next/server";
import { handleError } from "@/lib/http";
import { getCurrentUser } from "@/lib/session";
import { toTaskView } from "@/lib/views";

export async function GET() {
  try {
    const user = await getCurrentUser();
    const tasks = await listTasks(user.id, 30);
    return NextResponse.json({ tasks: tasks.map(toTaskView) });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getCurrentUser();
    const body = createTaskSchema.parse(await req.json());
    const task = await createTask({ userId: user.id, ...body });
    return NextResponse.json({ id: task.id }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
