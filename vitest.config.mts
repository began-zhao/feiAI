import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url)).replaceAll("\\", "/");

/**
 * 单元测试：纯函数，不需要数据库和网络，`pnpm test` 运行。
 * 集成测试：连真实 Postgres，`pnpm test:int` 运行（需要 TEST_DATABASE_URL，见 README「测试」）。
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["packages/*/test/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: { alias: { "@": dir("./apps/web/src") } },
        test: {
          name: "web",
          include: ["apps/web/test/**/*.test.ts"],
          // 集成测试（连数据库）在 integration 项目里跑
          exclude: ["apps/web/test/integration/**"],
          environment: "node",
        },
      },
      {
        resolve: { alias: { "@": dir("./apps/web/src") } },
        test: {
          name: "demo",
          include: ["apps/demo/test/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // apps/web 的集成测试直接调用路由 handler（开放接口、MCP），需要 @/ 别名和 server-only 替身
        resolve: { alias: { "@": dir("./apps/web/src"), "server-only": dir("./apps/web/test/stubs/server-only.ts") } },
        test: {
          name: "integration",
          include: ["packages/*/test/integration/**/*.test.ts", "apps/web/test/integration/**/*.test.ts"],
          environment: "node",
          globalSetup: ["packages/core/test/integration/global-setup.ts"],
          setupFiles: ["packages/core/test/integration/setup.ts"],
          // 所有测试文件共用一个数据库，按顺序跑
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
