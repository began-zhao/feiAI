import { MAX_MASK_BYTES, createEditSchema, createEditTask, tasksByIds } from "@feiai/core";
import { NextResponse } from "next/server";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTaskView } from "@/lib/views";

/**
 * 提交图片编辑（multipart）：body 是参数 JSON，mask 是蒙版 PNG（消除、局部重绘时必传，白色是要改的区域）。
 */
export const GET=route(async()=>Response.json({balance:(await apiUser()).creditBalance}));

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const form = await req.formData();
  const raw = form.get("body");
  if (typeof raw !== "string") throw new HttpError(400, "缺少参数");
  const body = createEditSchema.parse(JSON.parse(raw));
  const file = form.get("mask");
  let mask: Buffer | undefined;
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_MASK_BYTES) throw new HttpError(400, "蒙版文件太大");
    mask = Buffer.from(await file.arrayBuffer());
  }
  const task = await createEditTask(user.id, body, mask);
  const [view] = await tasksByIds(user.id, [task.id]);
  return NextResponse.json({ task: toTaskView(view!) }, { status: 201 });
});
