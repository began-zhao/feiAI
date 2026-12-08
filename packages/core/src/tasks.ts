/**
 * 任务队列 + 额度账本，全部基于 Postgres，不依赖 Redis。
 *
 * 生命周期：
 *   createTask   预扣额度 → queued
 *   claimTask    worker 用 FOR UPDATE SKIP LOCKED 领取 → running（加锁）
 *   markPending  供应商还在生成，释放锁，run_after 之后再来轮询
 *   retryLater   可重试的错误，退避后重新提交
 *   completeTask 保存结果 → succeeded
 *   failTask     → failed，并全额退回预扣的额度
 */
import {
  and,
  creditLedger,
  desc,
  eq,
  getDb,
  inArray,
  products,
  results,
  sql,
  tasks,
  templates,
  users,
  type Result,
  type Task,
  type TaskInput,
  type ToolKind,
} from "@feiai/db";
import { buildPrompt } from "./prompt";
import { findModel } from "./providers/registry";
import type { GeneratedFile } from "./providers/types";
import { extForMime, getStorage } from "./storage";

export class AppError extends Error {
  constructor(
    readonly code: "insufficient_credits" | "not_found" | "invalid",
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** worker 崩溃后，锁超过这个时间会被视为失效，任务可以被重新领取。 */
const LOCK_TIMEOUT = "5 minutes";
export const MAX_ATTEMPTS = 3;

export interface CreateTaskArgs {
  userId: string;
  tool: ToolKind;
  providerId: string;
  modelId: string;
  productId?: string;
  templateId?: string;
  userPrompt?: string;
  aspectRatio: TaskInput["aspectRatio"];
  count: number;
}

export async function createTask(args: CreateTaskArgs): Promise<Task> {
  const db = getDb();
  const found = findModel(args.providerId, args.modelId);
  if (!found) throw new AppError("invalid", "模型不可用，请检查供应商配置");
  if (!found.model.tools.includes(args.tool)) throw new AppError("invalid", "该模型不支持这个工具");

  const [product] = args.productId ? await db.select().from(products).where(eq(products.id, args.productId)) : [];
  if (args.productId && !product) throw new AppError("not_found", "商品不存在");
  const [template] = args.templateId ? await db.select().from(templates).where(eq(templates.id, args.templateId)) : [];
  if (args.templateId && !template) throw new AppError("not_found", "模板不存在");

  const prompt = buildPrompt({ tool: args.tool, template, product, userPrompt: args.userPrompt });
  if (!prompt) throw new AppError("invalid", "请填写描述，或选择商品和模板");

  const refKey = product?.cutoutImageKey ?? product?.originalImageKey;
  const input: TaskInput = {
    prompt,
    userPrompt: args.userPrompt?.trim() || undefined,
    productId: product?.id,
    templateId: template?.id,
    aspectRatio: args.aspectRatio,
    count: args.count,
    referenceImageKeys: refKey && found.model.supportsReference ? [refKey] : [],
  };
  const cost = found.model.creditsPerImage * args.count;

  return db.transaction(async (tx) => {
    const charged = await tx
      .update(users)
      .set({ creditBalance: sql`${users.creditBalance} - ${cost}` })
      .where(and(eq(users.id, args.userId), sql`${users.creditBalance} >= ${cost}`))
      .returning({ id: users.id });
    if (charged.length === 0) throw new AppError("insufficient_credits", `额度不足，本次需要 ${cost} 点`);

    const [task] = await tx
      .insert(tasks)
      .values({ userId: args.userId, tool: args.tool, provider: args.providerId, model: args.modelId, input, cost })
      .returning();
    await tx.insert(creditLedger).values({ userId: args.userId, delta: -cost, reason: "reserve", taskId: task!.id });
    return task!;
  });
}

/** 领取一个到期的任务。没有可做的任务时返回 null。 */
export async function claimTask(): Promise<Task | null> {
  const db = getDb();
  const rows = await db.execute<{ id: string }>(sql`
    UPDATE tasks SET
      status = 'running',
      locked_at = now(),
      started_at = coalesce(started_at, now())
    WHERE id = (
      SELECT id FROM tasks
      WHERE status IN ('queued', 'running')
        AND run_after <= now()
        AND (locked_at IS NULL OR locked_at < now() - ${sql.raw(`interval '${LOCK_TIMEOUT}'`)})
      ORDER BY run_after
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `);
  const id = rows[0]?.id;
  if (!id) return null;
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
  return task ?? null;
}

/** 记录一次向供应商提交的尝试（轮询不算）。 */
export async function recordAttempt(taskId: string): Promise<void> {
  await getDb()
    .update(tasks)
    .set({ attempts: sql`${tasks.attempts} + 1` })
    .where(eq(tasks.id, taskId));
}

export async function markPending(taskId: string, providerTaskId: string, pollAfterMs: number): Promise<void> {
  await getDb()
    .update(tasks)
    .set({
      providerTaskId,
      lockedAt: null,
      runAfter: sql`now() + ${sql.raw(`interval '${Math.max(200, Math.round(pollAfterMs))} milliseconds'`)}`,
    })
    .where(eq(tasks.id, taskId));
}

export async function retryLater(taskId: string, error: string, code: string, delayMs: number): Promise<void> {
  await getDb()
    .update(tasks)
    .set({
      error,
      errorCode: code,
      providerTaskId: null,
      lockedAt: null,
      runAfter: sql`now() + ${sql.raw(`interval '${Math.round(delayMs)} milliseconds'`)}`,
    })
    .where(eq(tasks.id, taskId));
}

export async function completeTask(task: Task, files: GeneratedFile[]): Promise<void> {
  const storage = getStorage();
  const day = new Date().toISOString().slice(0, 10).replace(/-/g, "/");
  const rows: (typeof results.$inferInsert)[] = [];
  for (const [i, f] of files.entries()) {
    const key = `results/${day}/${task.id}/${i}.${extForMime(f.mime)}`;
    await storage.put(key, f.data, f.mime);
    rows.push({ taskId: task.id, index: i, type: "image", storageKey: key, mime: f.mime, width: f.width, height: f.height });
  }
  await getDb().transaction(async (tx) => {
    if (rows.length) await tx.insert(results).values(rows);
    await tx
      .update(tasks)
      .set({ status: "succeeded", lockedAt: null, finishedAt: new Date(), error: null, errorCode: null })
      .where(eq(tasks.id, task.id));
  });
}

/** 标记失败并退回额度。可以重复调用，只会退一次。 */
export async function failTask(taskId: string, error: string, code: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [task] = await tx
      .update(tasks)
      .set({ status: "failed", lockedAt: null, finishedAt: new Date(), error, errorCode: code })
      .where(and(eq(tasks.id, taskId), inArray(tasks.status, ["queued", "running"])))
      .returning();
    if (!task) return;
    await tx
      .update(users)
      .set({ creditBalance: sql`${users.creditBalance} + ${task.cost}` })
      .where(eq(users.id, task.userId));
    await tx.insert(creditLedger).values({ userId: task.userId, delta: task.cost, reason: "refund", taskId: task.id });
  });
}

export type TaskWithResults = Task & { results: Result[] };

export async function listTasks(userId: string, limit = 30): Promise<TaskWithResults[]> {
  const db = getDb();
  const rows = await db.select().from(tasks).where(eq(tasks.userId, userId)).orderBy(desc(tasks.createdAt)).limit(limit);
  if (rows.length === 0) return [];
  const res = await db
    .select()
    .from(results)
    .where(inArray(results.taskId, rows.map((t) => t.id)))
    .orderBy(results.index);
  const byTask = new Map<string, Result[]>();
  for (const r of res) byTask.set(r.taskId, [...(byTask.get(r.taskId) ?? []), r]);
  return rows.map((t) => ({ ...t, results: byTask.get(t.id) ?? [] }));
}
