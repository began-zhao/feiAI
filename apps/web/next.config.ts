import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// 环境变量统一放在仓库根目录的 .env
const rootEnv = resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  transpilePackages: ["@feiai/core", "@feiai/db"],
  serverExternalPackages: ["postgres"],
  // 不自动生成 AGENTS.md
  agentRules: false,
  devIndicators: { position: "bottom-right" },
  experimental: { agentUpgrade: false },
};

export default config;
