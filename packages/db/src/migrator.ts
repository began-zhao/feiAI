import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { getDb } from "./client";

export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

/** 执行还没执行过的迁移（drizzle 会记录已执行的迁移，可以重复调用）。 */
export async function runMigrations(): Promise<void> {
  await migrate(getDb(), { migrationsFolder });
}

/** 数据库不存在时创建：连接同一个服务器上的 postgres 库执行 CREATE DATABASE。 */
export async function ensureDatabase(url: string): Promise<void> {
  const u = new URL(url);
  const name = decodeURIComponent(u.pathname.slice(1));
  if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`数据库名只能包含字母、数字和下划线：${name}`);
  u.pathname = "/postgres";
  const sql = postgres(u.toString(), { max: 1, onnotice: () => {} });
  try {
    const rows = await sql`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (rows.length === 0) await sql.unsafe(`CREATE DATABASE "${name}"`);
  } finally {
    await sql.end();
  }
}
