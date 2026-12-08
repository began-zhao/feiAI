import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { closeDb, getDb } from "./client";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

await migrate(getDb(), { migrationsFolder });
console.log("数据库迁移完成");
await closeDb();
