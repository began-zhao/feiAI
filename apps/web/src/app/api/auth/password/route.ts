import { changePassword, changePasswordSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { jsonError, route } from "@/lib/http";
import { apiUser, getSessionToken } from "@/lib/session";

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = changePasswordSchema.parse(await req.json());
  const ok = await changePassword(user.id, body.current, body.next, await getSessionToken());
  if (!ok) return jsonError("当前密码不对", 400);
  return NextResponse.json({ ok: true });
});
