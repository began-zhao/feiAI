import { pickSchema, setPicked } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 勾选 / 取消勾选一张结果图（用于批量审核和打包下载）。 */
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  await setPicked(user.id, id, pickSchema.parse(await req.json()).picked);
  return NextResponse.json({ ok: true });
});
