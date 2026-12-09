import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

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
        resolve: { alias: { "@/": dir("./apps/web/src/") } },
        test: {
          name: "web",
          include: ["apps/web/test/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve: { alias: { "@/": dir("./apps/web/src/") } },
        test: {
          name: "demo",
          include: ["apps/demo/test/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "integration",
          include: ["packages/core/test/integration/**/*.test.ts"],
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
