import { buildOpenApi } from "@feiai/core/openapi";
import { NextResponse } from "next/server";
import { publicOrigin } from "@/lib/api-v1";

/** OpenAPI 文档（公开，不需要 Token），可以导入 Postman、Apifox 或用来生成客户端。 */
export function GET(req: Request) {
  return NextResponse.json(buildOpenApi(publicOrigin(req)), { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" } });
}
