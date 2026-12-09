import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { alias } from "./vite.config.ts";

/**
 * Service Worker 单独打包成一个经典脚本（不是 ES module，兼容性更好），输出到 dist/sw.js。
 * 开发时 scripts/dev.mjs 用 SW_OUT=public 监听构建，Vite 开发服务器直接提供 /sw.js。
 */
export default defineConfig({
  resolve: { alias },
  define: { "process.env.NODE_ENV": JSON.stringify(process.env.SW_OUT ? "development" : "production") },
  build: {
    outDir: process.env.SW_OUT ?? "dist",
    emptyOutDir: false,
    copyPublicDir: false,
    sourcemap: !!process.env.SW_OUT,
    minify: !process.env.SW_OUT,
    lib: {
      entry: fileURLToPath(new URL("src/sw/index.ts", import.meta.url)),
      formats: ["iife"],
      name: "feiaiDemoServer",
      fileName: () => "sw.js",
    },
  },
});
