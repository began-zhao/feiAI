/**
 * 个人 API Token：开放接口（/api/v1）和 MCP 用。
 *
 * - 明文格式 `feiai_<32 位 base64url>`，只在创建时返回一次；数据库存 SHA-256 和开头几位（列表里辨认用）。
 * - 用 token 调用等同于主人本人操作：任务记在主人名下、扣主人的额度，并在任务上记下 token id 方便统计。
 * - 主人可以吊销自己的 token，管理员可以吊销任何人的；账号被停用后 token 立即失效。
 */
import { createHash, randomBytes } from "node:crypto";
import { and, apiTokens, desc, eq, getDb, inArray, isNull, sql, tasks, users, type ApiToken, type User } from "@feiai/db";
import { AppError } from "./task-spec";

export const API_TOKEN_PREFIX = "feiai_";
/** 每人最多同时有效的 token 数 */
export const MAX_ACTIVE_TOKENS = 10;
/** lastUsedAt 最多每分钟写一次，避免每个请求都写库 */
const TOUCH_INTERVAL_MS = 60_000;
const DAY_MS = 86_400_000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** 看起来像 feiAI token（只检查格式，不查库）。 */
export function looksLikeApiToken(token: string): boolean {
  return /^feiai_[A-Za-z0-9_-]{32}$/.test(token);
}

export type ApiTokenStatus = "active" | "expired" | "revoked";

export function apiTokenStatus(t: Pick<ApiToken, "revokedAt" | "expiresAt">, now = Date.now()): ApiTokenStatus {
  if (t.revokedAt) return "revoked";
  if (t.expiresAt && t.expiresAt.getTime() <= now) return "expired";
  return "active";
}

export interface ApiTokenRow extends Omit<ApiToken, "tokenHash"> {
  status: ApiTokenStatus;
  /** 用这个 token 提交的任务数 */
  tasks: number;
  /** 实际消耗的额度（失败、取消的任务已退回，不计入） */
  credits: number;
}

export interface AdminApiTokenRow extends ApiTokenRow {
  owner: { id: string; name: string; email: string; disabled: boolean };
}

async function usageByToken(ids: string[]): Promise<Map<string, { tasks: number; credits: number }>> {
  if (ids.length === 0) return new Map();
  const rows = await getDb()
    .select({
      id: tasks.apiTokenId,
      tasks: sql<number>`count(*)::int`,
      credits: sql<number>`coalesce(sum(${tasks.cost}) filter (where ${tasks.status} not in ('failed', 'canceled')), 0)::int`,
    })
    .from(tasks)
    .where(inArray(tasks.apiTokenId, ids))
    .groupBy(tasks.apiTokenId);
  return new Map(rows.map((r) => [r.id!, { tasks: r.tasks, credits: r.credits }]));
}

function toRow(t: ApiToken, usage: Map<string, { tasks: number; credits: number }>): ApiTokenRow {
  const { tokenHash: _, ...rest } = t;
  return { ...rest, status: apiTokenStatus(t), ...(usage.get(t.id) ?? { tasks: 0, credits: 0 }) };
}

/** 新建 token。返回明文（只有这一次）和记录。expiresInDays 为空表示永不过期。 */
export async function createApiToken(
  userId: string,
  input: { name: string; expiresInDays?: number | null },
): Promise<{ token: string; row: ApiTokenRow }> {
  const db = getDb();
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
        sql`(${apiTokens.expiresAt} is null or ${apiTokens.expiresAt} > now())`,
      ),
    );
  if (n >= MAX_ACTIVE_TOKENS) throw new AppError("conflict", `最多同时有 ${MAX_ACTIVE_TOKENS} 个有效的 Token，先吊销不用的`);

  const token = API_TOKEN_PREFIX + randomBytes(24).toString("base64url");
  const [row] = await db
    .insert(apiTokens)
    .values({
      userId,
      name: input.name.trim(),
      tokenHash: hashToken(token),
      prefix: token.slice(0, API_TOKEN_PREFIX.length + 4),
      expiresAt: input.expiresInDays ? new Date(Date.now() + input.expiresInDays * DAY_MS) : null,
    })
    .returning();
  return { token, row: toRow(row!, new Map()) };
}

/** 自己的 token，最新的在前。 */
export async function listApiTokens(userId: string): Promise<ApiTokenRow[]> {
  const rows = await getDb().select().from(apiTokens).where(eq(apiTokens.userId, userId)).orderBy(desc(apiTokens.createdAt));
  const usage = await usageByToken(rows.map((r) => r.id));
  return rows.map((r) => toRow(r, usage));
}

/** 管理后台：所有人的 token。有效的在前，再按创建时间倒序。 */
export async function listAllApiTokens(): Promise<AdminApiTokenRow[]> {
  const rows = await getDb()
    .select({ token: apiTokens, owner: { id: users.id, name: users.name, email: users.email, disabled: users.disabled } })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .orderBy(sql`${apiTokens.revokedAt} is not null`, desc(apiTokens.createdAt))
    .limit(500);
  const usage = await usageByToken(rows.map((r) => r.token.id));
  return rows.map((r) => ({ ...toRow(r.token, usage), owner: r.owner }));
}

/** 吊销 token。只有主人和管理员可以；已经吊销的不报错。 */
export async function revokeApiToken(actor: Pick<User, "id" | "role">, id: string): Promise<void> {
  const db = getDb();
  const [row] = await db.select({ userId: apiTokens.userId, revokedAt: apiTokens.revokedAt }).from(apiTokens).where(eq(apiTokens.id, id));
  if (!row || (row.userId !== actor.id && actor.role !== "admin")) throw new AppError("not_found", "Token 不存在");
  if (row.revokedAt) return;
  await db.update(apiTokens).set({ revokedAt: new Date(), revokedBy: actor.id }).where(eq(apiTokens.id, id));
}

export type ApiAuthResult =
  | { ok: true; user: User; tokenId: string }
  | { ok: false; reason: "invalid" | "expired" | "revoked" | "disabled" };

/** 校验 token。成功时顺手更新最近使用时间（每分钟最多一次）。 */
export async function authenticateApiToken(token: string | undefined | null): Promise<ApiAuthResult> {
  if (!token || !looksLikeApiToken(token)) return { ok: false, reason: "invalid" };
  const db = getDb();
  const [row] = await db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(eq(apiTokens.tokenHash, hashToken(token)));
  if (!row) return { ok: false, reason: "invalid" };
  const status = apiTokenStatus(row.token);
  if (status !== "active") return { ok: false, reason: status };
  if (row.user.disabled) return { ok: false, reason: "disabled" };

  if (!row.token.lastUsedAt || Date.now() - row.token.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, row.token.id));
  }
  return { ok: true, user: row.user, tokenId: row.token.id };
}
