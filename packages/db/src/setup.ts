/**
 * 一次性初始化（Docker 部署时由 migrate 服务执行，也可以手动执行）：
 * 数据库不存在时创建 → 执行迁移 → 创建管理员和默认模板。可以重复执行，已有数据不受影响。
 */
import { ensureDatabase, runMigrations } from "./migrator";
import { loadRootEnv } from "./env";

loadRootEnv();

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}

try {
  await ensureDatabase(url);
} catch (err) {
  // 没有建库权限（库通常已经由管理员建好）时继续，连不上会在迁移时报错
  console.warn(`检查数据库是否存在时出错（${(err as Error).message}），继续执行迁移`);
}
await runMigrations();
console.log("数据库迁移完成");
await import("./seed");
