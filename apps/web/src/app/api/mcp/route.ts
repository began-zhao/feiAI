import { authenticateApiToken } from "@feiai/core";
import { FeiaiClient } from "@feiai/mcp/client";
import { createFeiaiServer } from "@feiai/mcp";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { publicOrigin, v1Error } from "@/lib/api-v1";
import { localV1Fetch } from "@/lib/v1-local";

/**
 * 远程 MCP 端点（Streamable HTTP，无状态）。在支持远程 MCP 的客户端里填这个地址，
 * 请求头带 Authorization: Bearer <API Token> 即可，不用在本机安装任何东西。
 * 工具和本机版（packages/mcp）一样，只是不提供读写本地文件的 upload_image、download_file。
 */
export const maxDuration = 300;

const UNAUTHORIZED = { "WWW-Authenticate": 'Bearer realm="feiai"' };

async function handle(req: Request): Promise<Response> {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")?.trim() ?? "")?.[1];
  if (!token) return v1Error(401, "unauthorized", "缺少 Token：请求头加上 Authorization: Bearer <你的 Token>", UNAUTHORIZED);
  const auth = await authenticateApiToken(token);
  if (!auth.ok) return v1Error(401, "unauthorized", "Token 无效、已过期或已被吊销", UNAUTHORIZED);

  const client = new FeiaiClient({ baseUrl: publicOrigin(req), token, fetch: localV1Fetch, userAgent: "feiai-mcp-http" });
  const server = createFeiaiServer({ client, defaultWaitS: 50 });
  // 无状态：每个请求新建一个 server，不需要会话
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(req);
  } finally {
    // 响应体是 JSON（enableJsonResponse），这里已经生成完毕
    void server.close();
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
