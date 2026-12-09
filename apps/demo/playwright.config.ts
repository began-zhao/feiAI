import { defineConfig, devices } from "@playwright/test";

/**
 * 演示站的端到端测试：界面就是正式版的组件，接口由 Service Worker 模拟，不需要后端和模型 Key。
 * 运行前要有数据集（public/demo/）并构建好（dist/），见 README「测试」。
 */
const PORT = 4173;
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  // 每个测试一个独立的浏览器上下文（独立的 Service Worker 和 IndexedDB），可以并行
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  // 模拟生成：图片约 3 秒，视频 8～10 秒
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: `pnpm exec vite preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}/demo/version.json`,
    reuseExistingServer: !process.env.CI,
  },
});
