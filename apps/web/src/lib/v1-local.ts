import "server-only";
import type { Fetch } from "@feiai/mcp/client";
import * as audio from "@/app/api/v1/audio/route";
import * as films from "@/app/api/v1/films/route";
import * as retouch from "@/app/api/v1/batches/retouch/route";
import * as localImages from "@/app/api/v1/edits/local/route";
import * as localMedia from "@/app/api/v1/media/local/route";
import * as references from "@/app/api/v1/products/[id]/references/route";
import * as batch from "@/app/api/v1/batches/[id]/route";
import * as batches from "@/app/api/v1/batches/route";
import * as edits from "@/app/api/v1/edits/route";
import * as files from "@/app/api/v1/files/[...key]/route";
import * as me from "@/app/api/v1/me/route";
import * as models from "@/app/api/v1/models/route";
import * as product from "@/app/api/v1/products/[id]/route";
import * as products from "@/app/api/v1/products/route";
import * as task from "@/app/api/v1/tasks/[id]/route";
import * as tasks from "@/app/api/v1/tasks/route";
import * as templates from "@/app/api/v1/templates/route";
import * as uploads from "@/app/api/v1/uploads/route";
import * as workflows from "@/app/api/v1/workflows/route";

type Handler = (req: Request, ctx: { params: Promise<never> }) => Promise<Response>;
type Module = Partial<Record<"GET" | "POST" | "DELETE", Handler>>;

/** 路径 → 路由模块和路径参数。和 app/api/v1 的目录结构一一对应。 */
const ROUTES: [RegExp, Module, (m: RegExpExecArray) => Record<string, unknown>][] = [
  [/^\/api\/v1\/audio$/, audio as Module, () => ({})],
  [/^\/api\/v1\/films$/, films as Module, () => ({})],
  [/^\/api\/v1\/batches\/retouch$/,retouch as Module,()=>({})],
  [/^\/api\/v1\/edits\/local$/,localImages as Module,()=>({})],
  [/^\/api\/v1\/media\/local$/,localMedia as Module,()=>({})],
  [/^\/api\/v1\/products\/([^/]+)\/references$/,references as Module,m=>({id:decodeURIComponent(m[1]!)})],
  [/^\/api\/v1\/me$/, me as Module, () => ({})],
  [/^\/api\/v1\/models$/, models as Module, () => ({})],
  [/^\/api\/v1\/templates$/, templates as Module, () => ({})],
  [/^\/api\/v1\/products$/, products as Module, () => ({})],
  [/^\/api\/v1\/products\/([^/]+)$/, product as Module, (m) => ({ id: decodeURIComponent(m[1]!) })],
  [/^\/api\/v1\/workflows$/, workflows as Module, () => ({})],
  [/^\/api\/v1\/uploads$/, uploads as Module, () => ({})],
  [/^\/api\/v1\/tasks$/, tasks as Module, () => ({})],
  [/^\/api\/v1\/tasks\/([^/]+)$/, task as Module, (m) => ({ id: decodeURIComponent(m[1]!) })],
  [/^\/api\/v1\/edits$/, edits as Module, () => ({})],
  [/^\/api\/v1\/batches$/, batches as Module, () => ({})],
  [/^\/api\/v1\/batches\/([^/]+)$/, batch as Module, (m) => ({ id: decodeURIComponent(m[1]!) })],
  [/^\/api\/v1\/files\/(.+)$/, files as Module, (m) => ({ key: m[1]!.split("/").map(decodeURIComponent) })],
];

/**
 * 进程内调用开放接口：/api/mcp 的工具通过它访问 /api/v1，不走网络（避免反向代理、回环地址的问题），
 * 认证、限流、校验和直接调用 /api/v1 完全一样。
 */
export const localV1Fetch: Fetch = async (input, init) => {
  const req = new Request(input, init);
  const path = new URL(req.url).pathname;
  for (const [re, mod, params] of ROUTES) {
    const m = re.exec(path);
    if (!m) continue;
    const handler = mod[req.method as "GET" | "POST" | "DELETE"];
    if (!handler) break;
    return handler(req, { params: Promise.resolve(params(m)) as Promise<never> });
  }
  return Response.json({ error: { code: "not_found", message: `接口不存在：${req.method} ${path}` } }, { status: 404 });
};
