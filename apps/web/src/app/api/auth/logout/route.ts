import { SESSION_COOKIE, logout } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { getSessionToken } from "@/lib/session";

export const POST = route(async () => {
  await logout(await getSessionToken());
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
});
