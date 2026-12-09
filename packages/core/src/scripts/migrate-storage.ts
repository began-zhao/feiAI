/**
 * 把本地存储（STORAGE_DIR）里的文件复制到当前配置的 S3 存储。
 * 用法：在 .env 里改成 STORAGE_DRIVER=s3 并填好 S3 配置，然后执行
 *   pnpm storage:migrate            # 复制
 *   pnpm storage:migrate --dry-run  # 只统计，不写入
 * 可以重复执行：同一个 key 会被覆盖成同样的内容。本地文件不会被删除。
 */
import { closeDb, getDb, isNotNull, loadRootEnv, products, results } from "@feiai/db";
import { createLocalStorage, getStorage } from "../storage";

loadRootEnv();
const dryRun = process.argv.includes("--dry-run");
if (process.env.STORAGE_DRIVER !== "s3") {
  console.error("请先在 .env 里设置 STORAGE_DRIVER=s3 并填好 S3 配置，再执行迁移。");
  process.exit(1);
}

const db = getDb();
const keys = new Set<string>();
for (const p of await db.select({ a: products.originalImageKey, b: products.cutoutImageKey }).from(products)) {
  if (p.a) keys.add(p.a);
  if (p.b) keys.add(p.b);
}
for (const r of await db.select({ k: results.storageKey }).from(results).where(isNotNull(results.storageKey))) {
  keys.add(r.k!);
}

const source = createLocalStorage();
const target = getStorage();
let copied = 0;
let missing = 0;
let failed = 0;
for (const key of keys) {
  const file = await source.get(key);
  if (!file) {
    missing++;
    continue;
  }
  if (dryRun) {
    copied++;
    continue;
  }
  try {
    await target.put(key, file.data, file.mime);
    copied++;
    if (copied % 50 === 0) console.log(`已复制 ${copied} / ${keys.size}`);
  } catch (err) {
    failed++;
    console.error(`复制失败 ${key}：${(err as Error).message}`);
  }
}

console.log(
  `${dryRun ? "（试运行）" : ""}数据库引用了 ${keys.size} 个文件：${dryRun ? "可复制" : "已复制"} ${copied}，本地不存在 ${missing}（已经在 S3 上的文件也会算在这里），失败 ${failed}`,
);
await closeDb();
process.exit(failed ? 1 : 0);
