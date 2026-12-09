import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** web 的组件原样复用：@/ 指向 apps/web/src，next/link、next/navigation 换成演示站的路由。 */
export const alias = [
  { find: /^@\//, replacement: `${here("../web/src")}/` },
  { find: /^next\/link$/, replacement: here("src/shims/link.tsx") },
  { find: /^next\/navigation$/, replacement: here("src/shims/navigation.ts") },
];

export default defineConfig({
  plugins: [react(), tailwind()],
  // web 的组件和演示站的入口各自引用 react，确保是同一份
  resolve: { alias, dedupe: ["react", "react-dom"] },
  server: { host: "127.0.0.1", port: 4173, strictPort: true, fs: { allow: [here("../..")] } },
  preview: { host: "127.0.0.1", port: 4173 },
  build: { outDir: "dist", chunkSizeWarningLimit: 2000 },
});
