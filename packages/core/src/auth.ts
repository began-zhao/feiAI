/**
 * 账号密码登录 + 数据库会话。
 * cookie 里存随机 token，数据库只存它的 SHA-256；会话 30 天有效，剩余不足一半时自动续期。
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, getDb, gte, hashPassword, lt, sessions, sql, users, verifyPassword, type User } from "@feiai/db";

export const SESSION_COOKIE = "feiai_session";
const SESSION_DAYS = 30;
const DAY_MS = 86_400_000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 登录失败限流：同一邮箱 15 分钟内失败 8 次后暂时锁定。单进程内存实现，重启清零。 */
const failures = new Map<string, { count: number; first: number }>();
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 8;

function isLocked(email: string): boolean {
  const f = failures.get(email);
  if (!f) return false;
  if (Date.now() - f.first > WINDOW_MS) {
    failures.delete(email);
    return false;
  }
  return f.count >= MAX_FAILURES;
}

function recordFailure(email: string) {
  const f = failures.get(email);
  if (!f || Date.now() - f.first > WINDOW_MS) failures.set(email, { count: 1, first: Date.now() });
  else f.count++;
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; user: User }
  | { ok: false; reason: "invalid" | "locked" | "disabled" };

export async function login(emailInput: string, password: string): Promise<LoginResult> {
  const email = emailInput.trim().toLowerCase();
  if (isLocked(email)) return { ok: false, reason: "locked" };

  const [user] = await getDb().select().from(users).where(eq(users.email, email));
  // 用户不存在时也做一次哈希校验，避免通过响应时间判断邮箱是否存在
  const valid = await verifyPassword(password, user?.passwordHash ?? "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AA==");
  if (!user || !valid) {
    recordFailure(email);
    return { ok: false, reason: "invalid" };
  }
  if (user.disabled) return { ok: false, reason: "disabled" };

  failures.delete(email);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * DAY_MS);
  const db = getDb();
  await db.insert(sessions).values({ id: hashToken(token), userId: user.id, expiresAt });
  // 顺手清理这个用户已过期的会话，避免表无限增长
  await db.delete(sessions).where(and(eq(sessions.userId, user.id), lt(sessions.expiresAt, sql`now()`)));
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  return { ok: true, token, expiresAt, user };
}

/** 校验会话并返回用户；无效、过期或账号被停用时返回 null。 */
export async function validateSession(token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const db = getDb();
  const id = hashToken(token);
  const [row] = await db
    .select({ user: users, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gte(sessions.expiresAt, sql`now()`)));
  if (!row || row.user.disabled) return null;

  if (row.expiresAt.getTime() - Date.now() < (SESSION_DAYS * DAY_MS) / 2) {
    await db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() + SESSION_DAYS * DAY_MS) })
      .where(eq(sessions.id, id));
  }
  return row.user;
}

export async function logout(token: string | undefined): Promise<void> {
  if (token) await getDb().delete(sessions).where(eq(sessions.id, hashToken(token)));
}

/** 让某个用户的所有会话失效（改密码、重置密码、停用账号时调用）。 */
export async function revokeSessions(userId: string, exceptToken?: string): Promise<void> {
  const db = getDb();
  if (exceptToken) {
    await db.delete(sessions).where(and(eq(sessions.userId, userId), sql`${sessions.id} <> ${hashToken(exceptToken)}`));
  } else {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }
}

/** 修改自己的密码：校验旧密码，成功后让其他设备上的会话失效。 */
export async function changePassword(
  userId: string,
  current: string,
  next: string,
  currentToken: string | undefined,
): Promise<boolean> {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !(await verifyPassword(current, user.passwordHash))) return false;
  await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, userId));
  await revokeSessions(userId, currentToken);
  return true;
}
