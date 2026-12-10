import { revokeApiToken } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 吊销 token：主人自己或管理员。吊销后立即失效，已经提交的任务照常执行。 */
export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  await revokeApiToken(user, z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ ok: true });
});
