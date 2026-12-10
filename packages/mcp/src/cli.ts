/**
 * 本机运行的 MCP Server（stdio）。在 Claude Desktop、Claude Code、Cursor 等客户端里配置：
 *   command: node   args: ["/path/to/feiai-mcp.mjs"]
 *   env: FEIAI_URL=https://你的 feiAI 地址   FEIAI_TOKEN=feiai_…
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { FeiaiClient } from "./client";
import { SERVER_VERSION, createFeiaiServer, type LocalFiles } from "./server";

const HELP = `feiai-mcp ${SERVER_VERSION} — feiAI 的 MCP Server（stdio）

环境变量：
  FEIAI_URL      feiAI 的地址，如 https://feiai.example.com
  FEIAI_TOKEN    个人 API Token（在 feiAI 的「账号菜单 → API 与 MCP」里创建）
  FEIAI_WAIT     生成、编辑默认等待秒数（默认 50）
`;

const MAX_UPLOAD = 10 * 1024 * 1024;

const localFiles: LocalFiles = {
  async read(path) {
    const abs = resolve(path);
    const s = await stat(abs).catch(() => null);
    if (!s?.isFile()) throw new Error(`找不到文件：${abs}`);
    if (s.size > MAX_UPLOAD) throw new Error("图片不能超过 10MB");
    return { data: new Uint8Array(await readFile(abs)), name: basename(abs) };
  },
  async write(path, fileName, data) {
    const abs = resolve(path);
    const s = await stat(abs).catch(() => null);
    const target = s?.isDirectory() ? join(abs, basename(fileName)) : abs;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
    return target;
  },
};

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  if (process.argv.includes("--version")) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  const baseUrl = process.env.FEIAI_URL?.trim();
  const token = process.env.FEIAI_TOKEN?.trim();
  if (!baseUrl || !token) {
    process.stderr.write(`缺少环境变量 FEIAI_URL 或 FEIAI_TOKEN\n\n${HELP}`);
    process.exit(1);
  }
  const wait = Number(process.env.FEIAI_WAIT);
  const client = new FeiaiClient({ baseUrl, token, userAgent: `feiai-mcp/${SERVER_VERSION}` });
  const server = createFeiaiServer({ client, localFiles, defaultWaitS: Number.isFinite(wait) && wait >= 0 ? Math.min(wait, 300) : undefined });
  await server.connect(new StdioServerTransport());
  process.stderr.write(`feiai-mcp 已启动，连接 ${client.baseUrl}\n`);
}

main().catch((err) => {
  process.stderr.write(`feiai-mcp 启动失败：${(err as Error).message}\n`);
  process.exit(1);
});
