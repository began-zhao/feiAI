/** 集成测试的数据准备：清空数据库、写入基础数据、把队列里的任务跑完。 */
import { setTimeout as sleep } from "node:timers/promises";
import sharp from "sharp";
import { creditLedger, departments, getDb, inArray, products, sql, tasks, templates, users, type User } from "@feiai/db";
import { claimTask, getStorage, invalidateProviders, processTask } from "../../src";

export async function resetDb(): Promise<void> {
  const db = getDb();
  const rows = await db.execute<{ tablename: string }>(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`);
  if (rows.length) await db.execute(sql.raw(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`));
  invalidateProviders();
}

export async function productImage(color: string, alpha: boolean) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">${alpha ? "" : `<rect width="256" height="256" fill="#f2efe9"/>`}<rect x="88" y="48" width="80" height="160" rx="16" fill="${color}"/></svg>`;
  const img = sharp(Buffer.from(svg));
  return alpha ? img.png().toBuffer() : img.jpeg().toBuffer();
}

export async function addUser(over: { email: string; name?: string; role?: User["role"]; credits?: number; departmentId?: string }): Promise<User> {
  const credits = over.credits ?? 1000;
  const [u] = await getDb()
    .insert(users)
    .values({ email: over.email, name: over.name ?? over.email, role: over.role ?? "member", creditBalance: credits, departmentId: over.departmentId })
    .returning();
  if (credits) await getDb().insert(creditLedger).values({ userId: u!.id, delta: credits, reason: "grant", note: "测试" });
  return u!;
}

export async function addProduct(sku: string, color = "#3d6b8c") {
  const [p] = await getDb()
    .insert(products)
    .values({ sku, name: `商品 ${sku}`, category: "杯壶", sellingPoints: ["卖点一", "卖点二"] })
    .returning();
  const storage = getStorage();
  const originalImageKey = `products/${p!.id}/original.jpg`;
  const cutoutImageKey = `products/${p!.id}/cutout.png`;
  await storage.put(originalImageKey, await productImage(color, false), "image/jpeg");
  await storage.put(cutoutImageKey, await productImage(color, true), "image/png");
  const [updated] = await getDb()
    .update(products)
    .set({ originalImageKey, cutoutImageKey, cutoutStatus: "manual" })
    .where(inArray(products.id, [p!.id]))
    .returning();
  return updated!;
}

/** 两个成员（管理员和普通成员）、两个商品、场景 / 白底 / 镜头模板。模型用内置的 Mock。 */
export async function seed() {
  await resetDb();
  const [dept] = await getDb().insert(departments).values({ name: "测试部门" }).returning();
  const admin = await addUser({ email: "admin@test.local", name: "管理员", role: "admin", credits: 1000, departmentId: dept!.id });
  const member = await addUser({ email: "member@test.local", name: "成员", credits: 500, departmentId: dept!.id });
  const p1 = await addProduct("CUP-1");
  const p2 = await addProduct("BAG-2", "#b49a78");
  const tpl = await getDb()
    .insert(templates)
    .values([
      { tool: "scene", name: "北欧暖木", prompt: "北欧风格木质桌面", sortOrder: 1 },
      { tool: "scene", name: "节日礼盒", prompt: "节日礼盒氛围", sortOrder: 2 },
      { tool: "white_bg", name: "纯白底", prompt: "纯白背景", sortOrder: 1 },
      { tool: "video", name: "缓慢推近", prompt: "镜头缓慢推近", sortOrder: 1 },
    ])
    .returning();
  const t = (name: string) => tpl.find((x) => x.name === name)!;
  return {
    admin,
    member,
    p1,
    p2,
    scene: t("北欧暖木"),
    scene2: t("节日礼盒"),
    white: t("纯白底"),
    push: t("缓慢推近"),
    image: { providerId: "mock", modelId: "mock-image" },
    video: { providerId: "mock", modelId: "mock-video" },
  };
}
export type Seed = Awaited<ReturnType<typeof seed>>;

/** 像 worker 一样并发处理任务，直到没有排队、运行中、等上游的任务。 */
export async function drain({ concurrency = 4, timeoutMs = 20_000 } = {}): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const active = async () => {
    const [row] = await getDb().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM tasks WHERE status IN ('queued', 'running', 'blocked')`);
    return row!.n;
  };
  const loop = async () => {
    for (;;) {
      const task = await claimTask();
      if (task) {
        await processTask(task);
        continue;
      }
      if ((await active()) === 0) return;
      if (Date.now() > deadline) throw new Error("drain 超时：还有任务没有跑完");
      await sleep(40);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, loop));
}

export async function balance(userId: string): Promise<number> {
  const [u] = await getDb().select({ b: users.creditBalance }).from(users).where(inArray(users.id, [userId]));
  return u!.b;
}

/** 账本之和必须等于余额（额度的核心不变量）。 */
export async function ledgerSum(userId: string): Promise<number> {
  const [row] = await getDb().execute<{ s: number }>(sql`SELECT coalesce(sum(delta), 0)::int AS s FROM credit_ledger WHERE user_id = ${userId}`);
  return row!.s;
}

export async function taskRow(id: string) {
  const [t] = await getDb().select().from(tasks).where(inArray(tasks.id, [id]));
  return t!;
}
