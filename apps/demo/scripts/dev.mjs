// 开发：先构建一次 Service Worker（输出到 public/sw.js），再一边监听重新构建、一边启动 Vite 开发服务器。
import { spawn, spawnSync } from "node:child_process";

const shell = process.platform === "win32";
const swArgs = ["exec", "vite", "build", "-c", "vite.sw.config.ts", "--mode", "development"];
const swEnv = { ...process.env, SW_OUT: "public" };

// 第一次打开页面就要注册 Service Worker，所以等它构建好再启动开发服务器
const first = spawnSync("pnpm", swArgs, { stdio: "inherit", env: swEnv, shell });
if (first.status !== 0) process.exit(first.status ?? 1);

const sw = spawn("pnpm", [...swArgs, "--watch"], { stdio: "inherit", env: swEnv, shell });
const web = spawn("pnpm", ["exec", "vite"], { stdio: "inherit", shell });
const stop = () => {
  sw.kill();
  web.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
web.on("exit", (code) => {
  sw.kill();
  process.exit(code ?? 0);
});
