import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export default function setup() {
  const dist = (p: string) => fileURLToPath(new URL(`../dist/${p}`, import.meta.url));
  if (!existsSync(dist("demo/data.json"))) {
    throw new Error(
      "演示站还没有构建或缺少数据集。先准备数据并构建：\n" +
        "  pnpm db:setup && pnpm demo:seed-mock && pnpm demo:export   # 用 Mock 生成数据集（需要一个空的数据库）\n" +
        "  pnpm demo:build",
    );
  }
  if (!existsSync(dist("sw.js"))) throw new Error("dist/sw.js 不存在，请重新执行 pnpm demo:build");
}
