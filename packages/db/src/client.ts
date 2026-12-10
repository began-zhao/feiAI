import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadRootEnv } from "./env";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { __feiaiDb?: { db: Db; sql: postgres.Sql } };

/** 进程内单例。Next.js 开发模式会热重载模块，所以挂在 globalThis 上避免重复建连接池。 */
export function getDb(): Db {
  if (!globalForDb.__feiaiDb) {
    loadRootEnv();
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("缺少 DATABASE_URL，请复制 .env.example 为 .env 并填写");
    // NOTICE（如 DROP ... CASCADE 的级联说明）不是错误，不打到日志里
    const sql = postgres(url, { max: Number(process.env.DB_POOL_SIZE ?? 10), onnotice: () => {} });
    globalForDb.__feiaiDb = { db: drizzle(sql, { schema }), sql };
  }
  return globalForDb.__feiaiDb.db;
}

export async function closeDb(): Promise<void> {
  if (globalForDb.__feiaiDb) {
    await globalForDb.__feiaiDb.sql.end();
    globalForDb.__feiaiDb = undefined;
  }
}
