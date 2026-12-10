/**
 * Docker 镜像用：把 Worker 和一次性初始化脚本各打包成一个文件，运行时不需要 tsx 和整个 monorepo。
 *   node scripts/bundle.mjs <输出目录>
 * 输出：
 *   worker/worker.mjs   Worker（sharp、onnxruntime-node 是原生模块，不打包，运行时从 node_modules 加载）
 *   worker/package.json 这两个原生模块的版本（和 pnpm-lock.yaml 里装的一致），镜像里用 npm 安装
 *   setup/setup.mjs     建库、迁移、创建管理员（迁移文件放在 ../drizzle，见 packages/db/src/migrator.ts）
 */
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const out = resolve(process.argv[2] ?? "dist/docker");
const root = resolve(import.meta.dirname, "..");

// 打包后的 ESM 里，CommonJS 依赖可能还会 require Node 内置模块
const banner = {
  js: [
    'import { createRequire as __feiaiCreateRequire } from "node:module";',
    "const require = __feiaiCreateRequire(import.meta.url);",
  ].join("\n"),
};

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner,
  legalComments: "none",
  logLevel: "warning",
  absWorkingDir: root,
};

await rm(out, { recursive: true, force: true });
await build({ ...common, entryPoints: ["apps/worker/src/index.ts"], outfile: `${out}/worker/worker.mjs`, external: ["sharp", "onnxruntime-node"] });
await build({ ...common, entryPoints: ["packages/db/src/setup.ts"], outfile: `${out}/setup/setup.mjs` });
await cp(resolve(root, "packages/db/drizzle"), `${out}/drizzle`, { recursive: true });

const NATIVE = { sharp: "packages/core", "onnxruntime-node": "packages/cutout" };
const version = async (dep, from) => JSON.parse(await readFile(resolve(root, from, "node_modules", dep, "package.json"), "utf8")).version;
const dependencies = Object.fromEntries(await Promise.all(Object.entries(NATIVE).map(async ([dep, from]) => [dep, await version(dep, from)])));
await writeFile(
  `${out}/worker/package.json`,
  `${JSON.stringify({ name: "feiai-worker", private: true, type: "module", dependencies }, null, 2)}\n`,
);
console.log(`已打包到 ${out}`);
