/** 运行前：建库（不存在时）、清空、执行全部迁移。 */
import { applyTestEnv, testDatabaseUrl } from "./env";

export default async function setup() {
  applyTestEnv();
  const { ensureDatabase, runMigrations } = await import("@feiai/db/migrator");
  const { closeDb, getDb, sql } = await import("@feiai/db");
  await ensureDatabase(testDatabaseUrl());
  const db = getDb();
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await runMigrations();
  await closeDb();
}
