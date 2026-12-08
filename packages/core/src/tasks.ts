/**
 * 任务队列 + 额度账本，全部基于 Postgres，不依赖 Redis。
 *
 * 生命周期：
 *   enqueueTasks 预扣额度 → queued（单次生成和批量共用）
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
  isNull,
  products,
  results,
  sql,
  tasks,
  templates,
  users,
  type Db,
  type Product,
  type Result,
  type Task,
  type Template,
  type TaskInput,
  type ToolKind,
} from "@feiai/db";
import { randomUUID } from "node:crypto";
import type { SQL } from "drizzle-orm";
import { ensureAigcLabel } from "./aigc";
import { buildPrompt } from "./prompt";
import { findModel } from "./providers/registry";
import type { GeneratedFile } from "./providers/types";
import { extForMime, getStorage } from "./storage";

export type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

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

export interface TaskSpecArgs {
  tool: ToolKind;
  providerId: string;
  modelId: string;
  productId?: string;
  templateId?: string;
  userPrompt?: string;
  aspectRatio: TaskInput["aspectRatio"];
  count: number;
  seed?: number;
}

export interface CreateTaskArgs extends TaskSpecArgs {
  userId: string;
}

/** 准备好、但还没入库的任务。 */
export interface TaskSpec {
  tool: ToolKind;
  provider: string;
  model: string;
  input: TaskInput;
  cost: number;
}

type Lookup = { products: Map<string, Product>; templates: Map<string, Template> };

async function loadLookup(productIds: string[], templateIds: string[]): Promise<Lookup> {
  const db = getDb();
  const [ps, ts] = await Promise.all([
    productIds.length ? db.select().from(products).where(inArray(products.id, productIds)) : [],
    templateIds.length ? db.select().from(templates).where(inArray(templates.id, templateIds)) : [],
  ]);
  return { products: new Map(ps.map((p) => [p.id, p])), templates: new Map(ts.map((t) => [t.id, t])) };
}

function buildSpec(args: TaskSpecArgs, lookup: Lookup): TaskSpec {
  const found = findModel(args.providerId, args.modelId);
  if (!found) throw new AppError("invalid", "模型不可用，请检查供应商配置");
  if (!found.model.tools.includes(args.tool)) throw new AppError("invalid", "该模型不支持这个工具");

  const product = args.productId ? lookup.products.get(args.productId) : undefined;
  if (args.productId && !product) throw new AppError("not_found", "商品不存在");
  const template = args.templateId ? lookup.templates.get(args.templateId) : undefined;
  if (args.templateId && !template) throw new AppError("not_found", "模板不存在");
  if (template && template.tool !== args.tool) throw new AppError("invalid", "模板和工具不匹配");

  const prompt = buildPrompt({ tool: args.tool, template, product, userPrompt: args.userPrompt });
  if (!prompt) throw new AppError("invalid", "请填写描述，或选择商品和模板");

  const refKey = product?.cutoutImageKey ?? product?.originalImageKey;
  return {
    tool: args.tool,
    provider: args.providerId,
    model: args.modelId,
    cost: found.model.creditsPerImage * args.count,
    input: {
      prompt,
      userPrompt: args.userPrompt?.trim() || undefined,
      productId: product?.id,
      templateId: template?.id,
      aspectRatio: args.aspectRatio,
      count: args.count,
      seed: args.seed,
      referenceImageKeys: refKey && found.model.supportsReference ? [refKey] : [],
    },
  };
}

/** 校验参数并拼好提示词，返回待入库的任务。 */
export async function prepareTasks(items: TaskSpecArgs[]): Promise<TaskSpec[]> {
  const lookup = await loadLookup(
    [...new Set(items.flatMap((i) => (i.productId ? [i.productId] : [])))],
    [...new Set(items.flatMap((i) => (i.templateId ? [i.templateId] : [])))],
  );
  return items.map((i) => buildSpec(i, lookup));
}

/**
 * 在一个事务里一次性预扣全部额度并写入任务。额度不够时一个都不会创建。
 * 每个任务单独记一条账，失败退款时按任务退。
 */
export async function enqueueTasks(
  tx: DbTx,
  userId: string,
  specs: TaskSpec[],
  opts: { batchId?: string; priority?: number } = {},
): Promise<Task[]> {
  const total = specs.reduce((n, s) => n + s.cost, 0);
  const charged = await tx
    .update(users)
    .set({ creditBalance: sql`${users.creditBalance} - ${total}` })
    .where(and(eq(users.id, userId), sql`${users.creditBalance} >= ${total}`))
    .returning({ id: users.id });
  if (charged.length === 0) throw new AppError("insufficient_credits", `额度不足，本次需要 ${total} 点`);

  const rows = await tx
    .insert(tasks)
    .values(specs.map((s) => ({ ...s, userId, batchId: opts.batchId, priority: opts.priority ?? 0 })))
    .returning();
  await tx
    .insert(creditLedger)
    .values(rows.map((t) => ({ userId, delta: -t.cost, reason: "reserve" as const, taskId: t.id })));
  return rows;
}

export async function createTask(args: CreateTaskArgs): Promise<Task> {
  const [spec] = await prepareTasks([args]);
  const [task] = await getDb().transaction((tx) => enqueueTasks(tx, args.userId, [spec!]));
  return task!;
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
      ORDER BY priority, run_after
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
    const id = randomUUID();
    const key = `results/${day}/${task.id}/${i}.${extForMime(f.mime)}`;
    // 写入 AI 生成内容隐式标识；供应商已经写过的保留原样
    const { data } = await ensureAigcLabel(f, id);
    await storage.put(key, data, f.mime);
    rows.push({ id, taskId: task.id, index: i, type: "image", storageKey: key, mime: f.mime, width: f.width, height: f.height });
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

export async function listTasksWhere(where: SQL | undefined, limit?: number): Promise<TaskWithResults[]> {
  const db = getDb();
  const q = db.select().from(tasks).where(where).orderBy(desc(tasks.createdAt));
  const rows = limit ? await q.limit(limit) : await q;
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

/** 工作台的生成记录：只包含单次生成，不包含批量任务。 */
export function listTasks(userId: string, limit = 30, opts: { includeBatch?: boolean } = {}) {
  return listTasksWhere(
    opts.includeBatch ? eq(tasks.userId, userId) : and(eq(tasks.userId, userId), isNull(tasks.batchId)),
    limit,
  );
}
