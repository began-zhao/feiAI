import { forkWorkflow } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 把团队的工作流复制成自己的画布。 */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const canvas = await forkWorkflow(user.id, id);
  return NextResponse.json({ id: canvas.id }, { status: 201 });
});
