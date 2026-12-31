import "server-only";
import {HttpError} from "./http";
import { AppError, CanvasRunError, authenticateApiToken } from "@feiai/core";
import type { User } from "@feiai/db";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

/**
 * 开放接口 /api/v1 的公共部分：Bearer token 认证、限流、统一错误格式、绝对地址。
 * 和网页用的内部接口分开：不读 cookie（所以不受 CSRF 影响），错误统一是 { error: { code, message } }。
 */

export type V1ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_request"
  | "insufficient_credits"
  | "conflict"
  | "rate_limited"
  | "internal";

export class V1Error extends Error {
  constructor(
    readonly status: number,
    readonly code: V1ErrorCode,
    message: string,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export interface V1Context {
  user: User;
  tokenId: string;
  /** 对外的站点根地址（不带结尾斜杠），拼文件下载地址用 */
  origin: string;
  req: Request;
}

/** 每个 token 每分钟最多的请求数。单进程内存计数，重启清零；多实例部署时每个实例单独计。 */
export const RATE_LIMIT_PER_MIN = 300;
const buckets = new Map<string, { minute: number; count: number }>();

function rateLimit(tokenId: string): void {
  const minute = Math.floor(Date.now() / 60_000);
  const b = buckets.get(tokenId);
  if (!b || b.minute !== minute) {
    buckets.set(tokenId, { minute, count: 1 });
    // 顺手清理过期的计数，避免 Map 无限增长
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.minute !== minute) buckets.delete(k);
    return;
  }
  if (++b.count > RATE_LIMIT_PER_MIN) {
    const retry = 60 - Math.floor((Date.now() / 1000) % 60);
    throw new V1Error(429, "rate_limited", `请求太频繁，每分钟最多 ${RATE_LIMIT_PER_MIN} 次`, { "Retry-After": String(retry) });
  }
}

/** 对外地址：优先 FEIAI_PUBLIC_URL，其次反向代理头，最后是请求本身的地址。 */
export function originFrom(headers: Headers, fallbackUrl?: string): string {
  const env = process.env.FEIAI_PUBLIC_URL?.trim();
  if (env) return env.replace(/\/+$/, "");
  const url = fallbackUrl ? new URL(fallbackUrl) : null;
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host") || url?.host || "localhost:3000";
  const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url?.protocol.replace(":", "") || "http";
  return `${proto}://${host}`;
}

export const publicOrigin = (req: Request) => originFrom(req.headers, req.url);

const AUTH_MESSAGES = {
  invalid: "Token 无效",
  expired: "Token 已过期，请新建一个",
  revoked: "Token 已被吊销",
  disabled: "账号已停用",
} as const;

async function authenticate(req: Request): Promise<{ user: User; tokenId: string }> {
  const header = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) {
    throw new V1Error(401, "unauthorized", "缺少 Token：请在请求头加上 Authorization: Bearer <你的 Token>", {
      "WWW-Authenticate": 'Bearer realm="feiai"',
    });
  }
  const auth = await authenticateApiToken(m[1]);
  if (!auth.ok) {
    throw new V1Error(auth.reason === "disabled" ? 403 : 401, auth.reason === "disabled" ? "forbidden" : "unauthorized", AUTH_MESSAGES[auth.reason], {
      "WWW-Authenticate": 'Bearer realm="feiai", error="invalid_token"',
    });
  }
  return { user: auth.user, tokenId: auth.tokenId };
}

export function v1Error(status: number, code: V1ErrorCode, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers });
}

export function toV1Error(err: unknown): Response {
  if (err instanceof HttpError) {
    const code: V1ErrorCode = err.status === 404 ? "not_found" : err.status === 403 ? "forbidden"
      : err.status === 409 ? "conflict" : err.status >= 500 ? "internal" : "invalid_request";
    return v1Error(err.status, code, err.message);
  }
  if (err instanceof V1Error) return v1Error(err.status, err.code, err.message, err.headers);
  if (err instanceof ZodError) {
    const issue = err.issues[0];
    const path = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return v1Error(400, "invalid_request", `${path}${issue?.message ?? "参数错误"}`);
  }
  if (err instanceof CanvasRunError) return v1Error(400, "invalid_request", err.message);
  if (err instanceof AppError) {
    if (err.code === "insufficient_credits") return v1Error(402, "insufficient_credits", err.message);
    if (err.code === "not_found") return v1Error(404, "not_found", err.message);
    if (err.code === "conflict") return v1Error(409, "conflict", err.message);
    return v1Error(400, "invalid_request", err.message);
  }
  if (err instanceof SyntaxError) return v1Error(400, "invalid_request", "请求体不是合法的 JSON");
  console.error(err);
  return v1Error(500, "internal", "服务器出错了，请稍后重试");
}

/** 包装开放接口 handler：认证、限流、统一错误。 */
export function v1<P = Record<string, never>>(fn: (ctx: V1Context, params: P) => Promise<Response>) {
  return async (req: Request, segment?: { params: Promise<P> }): Promise<Response> => {
    try {
      const { user, tokenId } = await authenticate(req);
      rateLimit(tokenId);
      const params = (segment ? await segment.params : {}) as P;
      return await fn({ user, tokenId, origin: publicOrigin(req), req }, params);
    } catch (err) {
      return toV1Error(err);
    }
  };
}

/** 读 JSON 请求体；不是 JSON 时给出明确的提示。 */
export async function readJson(req: Request): Promise<unknown> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) throw new V1Error(415, "invalid_request", "请求体需要是 JSON（Content-Type: application/json）");
  return req.json();
}
