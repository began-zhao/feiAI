import "server-only";
import { AppError } from "@feiai/core";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/** 把业务错误转成合适的 HTTP 状态码，未知错误只记录日志，不把细节返回给前端。 */
export function handleError(err: unknown) {
  if (err instanceof ZodError) return jsonError(err.issues[0]?.message ?? "参数错误", 400);
  if (err instanceof AppError) {
    const status = err.code === "insufficient_credits" ? 402 : err.code === "not_found" ? 404 : 400;
    return jsonError(err.message, status);
  }
  console.error(err);
  return jsonError("服务器出错了，请稍后重试", 500);
}
