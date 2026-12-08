import { resetMemberPassword } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 重置成员密码并让其所有登录失效。新密码只返回这一次。 */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  const admin = await apiAdmin();
  const id = z.uuid("无效的 id").parse((await params).id);
  if (id === admin.id) throw new HttpError(400, "请在右上角菜单里修改自己的密码");
  return NextResponse.json({ password: await resetMemberPassword(id) });
});
