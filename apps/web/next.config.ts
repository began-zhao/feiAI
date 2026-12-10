import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// 环境变量统一放在仓库根目录的 .env
const rootEnv = resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  // Docker 镜像用 standalone 输出：只带上运行时真正用到的文件（见根目录的 Dockerfile）
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const, outputFileTracingRoot: resolve(import.meta.dirname, "../..") } : {}),
  transpilePackages: ["@feiai/core", "@feiai/db", "@feiai/mcp"],
  serverExternalPackages: ["postgres"],
  // 不自动生成 AGENTS.md
  agentRules: false,
  devIndicators: { position: "bottom-right" },
  experimental: {
    agentUpgrade: false,
    // 有 proxy 时请求体默认最多 10MB，超出部分会被截断：单张 10MB 的图加上表单就会超。
    // 批量导入前端每批控制在 40MB 以内
    proxyClientMaxBodySize: "64mb",
  },
};

export default config;
