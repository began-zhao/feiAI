/** 和 apps/web/src/lib/http.ts 一致的错误处理：业务错误转成状态码和 { error } 消息。 */
import { AppError } from "@feiai/core/task-spec";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** 画布运行失败时带上节点 id，前端据此定位节点（对应 core 的 CanvasRunError）。 */
export class NodeError extends AppError {
  constructor(
    message: string,
    readonly nodeId: string,
  ) {
    super("invalid", message);
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });
}

export const jsonError = (message: string, status: number) => json({ error: message }, status);

export function handleError(err: unknown): Response {
  if (err instanceof HttpError) return jsonError(err.message, err.status);
  if (err instanceof ZodError) return jsonError(err.issues[0]?.message ?? "参数错误", 400);
  if (err instanceof NodeError) return json({ error: err.message, nodeId: err.nodeId }, 400);
  if (err instanceof AppError) {
    const status = err.code === "insufficient_credits" ? 402 : err.code === "not_found" ? 404 : err.code === "conflict" ? 409 : 400;
    return jsonError(err.message, status);
  }
  if (err instanceof SyntaxError) return jsonError("请求格式不对", 400);
  console.error("[feiAI demo]", err);
  return jsonError("演示服务出错了，可以试试顶部的「重置演示数据」", 500);
}
