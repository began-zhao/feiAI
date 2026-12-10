import { NextResponse, type NextRequest } from "next/server";

/**
 * 只做两件轻量的事，真正的会话校验在 lib/session.ts（需要查数据库）：
 * 1. 没有会话 cookie 的页面请求直接跳到登录页
 * 2. 修改类 API 请求必须同源（防 CSRF，配合 SameSite=Lax cookie）；开放接口 /api/v1 和 /api/mcp 除外
 */
const SESSION_COOKIE = "feiai_session"; // 与 @feiai/core 的 SESSION_COOKIE 保持一致

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/")) {
    // 开放接口和远程 MCP 只认 Bearer token、不读 cookie，不存在 CSRF 问题，允许任何来源调用
    if (pathname.startsWith("/api/v1/") || pathname === "/api/mcp") return NextResponse.next();
    if (req.method !== "GET" && req.method !== "HEAD") {
      const origin = req.headers.get("origin");
      if (origin && new URL(origin).host !== req.headers.get("host")) {
        return NextResponse.json({ error: "跨站请求被拒绝" }, { status: 403 });
      }
    }
    return NextResponse.next();
  }

  if (pathname !== "/login" && !req.cookies.has(SESSION_COOKIE)) {
    const url = new URL("/login", req.url);
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
