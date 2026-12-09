/** 管理后台：成员、额度和用量统计。调用方负责确认当前用户是管理员。 */
import {
  and,
  creditLedger,
  departments,
  desc,
  eq,
  generatePassword,
  getDb,
  gte,
  hashPassword,
  results,
  sql,
  tasks,
  users,
  type User,
} from "@feiai/db";
import { revokeSessions } from "./auth";
import { AppError } from "./tasks";

export interface MemberRow {
  id: string;
  email: string;
  name: string;
  role: User["role"];
  disabled: boolean;
  department: string | null;
  creditBalance: number;
  monthCredits: number;
  lastLoginAt: Date | null;
}

export function monthStart(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

export async function listMembers(): Promise<MemberRow[]> {
  const db = getDb();
  const since = monthStart();
  const spent = db
    .select({
      userId: tasks.userId,
      credits: sql<number>`coalesce(sum(${tasks.cost}) filter (where ${tasks.status} <> 'failed'), 0)`.as("credits"),
    })
    .from(tasks)
    .where(gte(tasks.createdAt, since))
    .groupBy(tasks.userId)
    .as("spent");
  const rows = await db
    .select({
      user: users,
      department: departments.name,
      monthCredits: sql<number>`coalesce(${spent.credits}, 0)`.mapWith(Number),
    })
    .from(users)
    .leftJoin(departments, eq(departments.id, users.departmentId))
    .leftJoin(spent, eq(spent.userId, users.id))
    .orderBy(users.createdAt);
  return rows.map(({ user, department, monthCredits }) => ({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    disabled: user.disabled,
    department,
    creditBalance: user.creditBalance,
    monthCredits,
    lastLoginAt: user.lastLoginAt,
  }));
}

export async function createMember(args: {
  email: string;
  name: string;
  role: User["role"];
  initialCredits: number;
  actorId: string;
}): Promise<{ user: User; password: string }> {
  const db = getDb();
  const email = args.email.trim().toLowerCase();
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (exists) throw new AppError("invalid", `${email} 已经是成员了`);

  // 新成员默认放进管理员所在的部门（v0.2 还没有部门管理界面）
  const [actor] = await db.select().from(users).where(eq(users.id, args.actorId));
  const password = generatePassword();
  const passwordHash = await hashPassword(password);
  const user = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({
        email,
        name: args.name.trim(),
        role: args.role,
        departmentId: actor?.departmentId,
        creditBalance: args.initialCredits,
        passwordHash,
      })
      .returning();
    if (args.initialCredits > 0) {
      await tx.insert(creditLedger).values({
        userId: u!.id,
        delta: args.initialCredits,
        reason: "grant",
        note: `初始额度（${actor?.email ?? "管理员"}）`,
      });
    }
    return u!;
  });
  return { user, password };
}

export async function updateMember(
  actorId: string,
  userId: string,
  patch: { role?: User["role"]; disabled?: boolean; name?: string },
): Promise<void> {
  if (actorId === userId && (patch.disabled === true || patch.role === "member")) {
    throw new AppError("invalid", "不能停用自己，也不能取消自己的管理员身份");
  }
  const updated = await getDb()
    .update(users)
    .set({ ...patch, name: patch.name?.trim() })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  if (updated.length === 0) throw new AppError("not_found", "成员不存在");
  if (patch.disabled) await revokeSessions(userId);
}

export async function resetMemberPassword(userId: string): Promise<string> {
  const password = generatePassword();
  const updated = await getDb()
    .update(users)
    .set({ passwordHash: await hashPassword(password) })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  if (updated.length === 0) throw new AppError("not_found", "成员不存在");
  await revokeSessions(userId);
  return password;
}

/** 调整额度。正数为发放，负数为扣减，扣减后余额不能小于 0。 */
export async function adjustCredits(actorEmail: string, userId: string, delta: number, note?: string): Promise<number> {
  return getDb().transaction(async (tx) => {
    const [u] = await tx
      .update(users)
      .set({ creditBalance: sql`${users.creditBalance} + ${delta}` })
      .where(and(eq(users.id, userId), sql`${users.creditBalance} + ${delta} >= 0`))
      .returning({ balance: users.creditBalance });
    if (!u) throw new AppError("invalid", "成员不存在，或扣减后额度会小于 0");
    await tx.insert(creditLedger).values({
      userId,
      delta,
      reason: delta > 0 ? "grant" : "adjust",
      note: [note?.trim(), `操作人 ${actorEmail}`].filter(Boolean).join(" · "),
    });
    return u.balance;
  });
}

export interface UsageOverview {
  since: Date;
  credits: number;
  tasks: number;
  failed: number;
  images: number;
  byModel: { provider: string; model: string; tasks: number; failed: number; credits: number }[];
}

export async function usageOverview(since = monthStart()): Promise<UsageOverview> {
  const db = getDb();
  const [byModel, [imageRow]] = await Promise.all([
    db
      .select({
        provider: tasks.provider,
        model: tasks.model,
        tasks: sql<number>`count(*)`.mapWith(Number),
        failed: sql<number>`count(*) filter (where ${tasks.status} = 'failed')`.mapWith(Number),
        credits: sql<number>`coalesce(sum(${tasks.cost}) filter (where ${tasks.status} <> 'failed'), 0)`.mapWith(Number),
      })
      .from(tasks)
      .where(gte(tasks.createdAt, since))
      .groupBy(tasks.provider, tasks.model)
      .orderBy(desc(sql`3`)),
    db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(results)
      .innerJoin(tasks, eq(tasks.id, results.taskId))
      .where(gte(tasks.createdAt, since)),
  ]);
  return {
    since,
    credits: byModel.reduce((n, r) => n + r.credits, 0),
    tasks: byModel.reduce((n, r) => n + r.tasks, 0),
    failed: byModel.reduce((n, r) => n + r.failed, 0),
    images: imageRow?.n ?? 0,
    byModel,
  };
}
