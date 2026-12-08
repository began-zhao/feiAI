import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

let cachedRoot: string | undefined;

/** 向上查找包含 pnpm-workspace.yaml 的目录，作为仓库根目录。 */
export function repoRoot(): string {
  if (cachedRoot) return cachedRoot;
  let dir = process.cwd();
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) {
      cachedRoot = dir;
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      cachedRoot = process.cwd();
      return cachedRoot;
    }
    dir = parent;
  }
}

/** 读取仓库根目录的 .env。已经存在的环境变量不会被覆盖。 */
export function loadRootEnv(): void {
  const file = join(repoRoot(), ".env");
  if (existsSync(file)) process.loadEnvFile(file);
}

/** 把相对路径解析为相对于仓库根目录的绝对路径。 */
export function fromRoot(p: string): string {
  return isAbsolute(p) ? p : resolve(repoRoot(), p);
}
