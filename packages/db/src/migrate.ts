import { closeDb } from "./client";
import { runMigrations } from "./migrator";

await runMigrations();
console.log("数据库迁移完成");
await closeDb();
