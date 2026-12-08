import { SESSION_COOKIE, login, loginSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { jsonError, route } from "@/lib/http";

const MESSAGES = {
  invalid: ["邮箱或密码不对", 401],
  locked: ["失败次数太多，请 15 分钟后再试", 429],
  disabled: ["账号已停用，请联系管理员", 403],
} as const;

export const POST = route(async (req: Request) => {
  const body = loginSchema.parse(await req.json());
  const result = await login(body.email, body.password);
  if (!result.ok) {
    const [msg, status] = MESSAGES[result.reason];
    return jsonError(msg, status);
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, result.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    path: "/",
    // 会话是否有效以数据库为准（30 天滑动续期）；cookie 本身设长一些，续期后不会被浏览器提前删掉
    maxAge: 60 * 60 * 24 * 400,
  });
  return res;
});
