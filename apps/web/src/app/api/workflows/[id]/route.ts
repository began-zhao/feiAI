import { deleteWorkflow } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 发布者或管理员删除工作流。已经用它跑过的批次保留快照。 */
export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  await deleteWorkflow(user, id);
  return NextResponse.json({ ok: true });
});
