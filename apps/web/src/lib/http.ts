import "server-only";
import { AppError, CanvasRunError } from "@feiai/core";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/** 把业务错误转成合适的 HTTP 状态码，未知错误只记录日志，不把细节返回给前端。 */
export function handleError(err: unknown) {
  if (err instanceof HttpError) return jsonError(err.message, err.status);
  if (err instanceof ZodError) return jsonError(err.issues[0]?.message ?? "参数错误", 400);
  if (err instanceof CanvasRunError) return NextResponse.json({ error: err.message, nodeId: err.nodeId }, { status: 400 });
  if (err instanceof AppError) {
    const status = err.code === "insufficient_credits" ? 402 : err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400;
    return jsonError(err.message, status);
  }
  if (err instanceof SyntaxError) return jsonError("请求格式不对", 400);
  console.error(err);
  return jsonError("服务器出错了，请稍后重试", 500);
}

/** 包装 API handler：统一捕获错误。 */
export function route<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      return handleError(err);
    }
  };
}
