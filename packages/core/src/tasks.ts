/**
 * 任务队列 + 额度账本，全部基于 Postgres，不依赖 Redis。
 *
 * 生命周期：
 *   enqueueTasks 预扣额度 → queued（单次生成和批量共用）；画布里等上游出图的任务先是 blocked
 *   releaseBlocked 上游成功 → 填好参考图转为 queued；上游失败 → 跟着失败并退额度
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
  uploads,
  sql,
  tasks,
  templates,
  users,
  type Db,
  type Product,
  type Result,
  type Task,
  type TaskRefSlot,
  type TaskStatus,
  type Template,
  type TaskInput,
  type ToolKind,
} from "@feiai/db";
import { randomUUID } from "node:crypto";
import type { SQL } from "drizzle-orm";
import { ensureAigcLabel } from "./aigc";
import { taskSignature, videoSigExtra } from "./canvas/graph";
import { editSigExtra } from "./edit/ops";
import { LOCAL_PROVIDER_ID, hasLocalProvider, listModels, type ModelOption } from "./providers/registry";
import type { GeneratedFile } from "./providers/types";
import { extForMime, getStorage } from "./storage";
import {
  AppError,
  MAX_REFERENCES,
  buildSpec,
  type Lookup,
  type CreateTaskArgs,
  type ReferenceRef,
  type TaskSpec,
  type TaskSpecArgs,
  type VideoFrameRef,
} from "./task-spec";
export * from "./task-spec";
export { taskCost } from "./shared";

export type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** worker 崩溃后，锁超过这个时间会被视为失效，任务可以被重新领取。 */
const LOCK_TIMEOUT = "5 minutes";
export const MAX_ATTEMPTS = 3;

export async function loadLookup(
  productIds: string[],
  templateIds: string[],
  need: { providerId: string; modelId: string }[] = [],
): Promise<Lookup> {
  const db = getDb();
  const [ps, ts, models] = await Promise.all([
    productIds.length ? db.select().from(products).where(inArray(products.id, productIds)) : [],
    templateIds.length ? db.select().from(templates).where(inArray(templates.id, templateIds)) : [],
    listModels(need),
  ]);
  return { products: new Map(ps.map((p) => [p.id, p])), templates: new Map(ts.map((t) => [t.id, t])), models };
}

/** 校验参数并拼好提示词，返回待入库的任务。 */
export async function prepareTasks(items: TaskSpecArgs[]): Promise<TaskSpec[]> {
  const lookup = await loadLookup(
    [...new Set(items.flatMap((i) => (i.productId ? [i.productId] : [])))],
    [...new Set(items.flatMap((i) => (i.templateId ? [i.templateId] : [])))],
    items.map((i) => ({ providerId: i.providerId, modelId: i.modelId })),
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
  opts: { batchId?: string; canvasId?: string; priority?: number; apiTokenId?: string } = {},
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
    .values(
      specs.map((s) => ({
        ...s,
        userId,
        batchId: opts.batchId,
        canvasId: opts.canvasId,
        apiTokenId: opts.apiTokenId,
        priority: opts.priority ?? 0,
      })),
    )
    .returning();
  await tx
    .insert(creditLedger)
    .values(rows.map((t) => ({ userId, delta: -t.cost, reason: "reserve" as const, taskId: t.id })));
  return rows;
}

/**
 * 把参考图引用换成存储 key。作品库的结果团队内可见，可以直接引用；上传的图只能用自己的。
 * trusted：引用来自服务端保存的工作流（发布时已经按发布者校验过），不再按当前用户限制上传图。
 */
export async function resolveReferences(
  userId: string,
  refs: VideoFrameRef[],
  opts: { trusted?: boolean } = {},
): Promise<Map<string, string>> {
  const db = getDb();
  const resultIds = [...new Set(refs.filter((r) => r.kind === "result").map((r) => r.id))];
  const uploadIds = [...new Set(refs.filter((r) => r.kind === "upload").map((r) => r.id))];
  const productIds = [...new Set(refs.filter((r) => r.kind === "product").map((r) => r.id))];
  const [rs, us, ps] = await Promise.all([
    resultIds.length
      ? db.select({ id: results.id, key: results.storageKey }).from(results).where(inArray(results.id, resultIds))
      : [],
    uploadIds.length
      ? db
          .select({ id: uploads.id, key: uploads.storageKey })
          .from(uploads)
          .where(opts.trusted ? inArray(uploads.id, uploadIds) : and(inArray(uploads.id, uploadIds), eq(uploads.userId, userId)))
      : [],
    productIds.length
      ? db
          .select({ id: products.id, orig: products.originalImageKey, cut: products.cutoutImageKey })
          .from(products)
          .where(inArray(products.id, productIds))
      : [],
  ]);
  const keys = new Map<string, string>();
  for (const r of [...rs, ...us]) if (r.key) keys.set(r.id, r.key);
  for (const p of ps) {
    const k = p.orig ?? p.cut;
    if (k) keys.set(p.id, k);
  }
  for (const r of refs) if (!keys.has(r.id)) throw new AppError("not_found", "参考图不存在或无权使用");
  return keys;
}

/** apiTokenId：通过开放接口提交时记下是哪个 token。 */
export async function createTask(
  args: CreateTaskArgs & {
    firstFrame?: VideoFrameRef;
    lastFrame?: VideoFrameRef;
    references?: VideoFrameRef[];
    apiTokenId?: string;
  },
): Promise<Task> {
  const { apiTokenId, firstFrame, lastFrame, references, ...rest } = args;
  let specArgs: CreateTaskArgs = rest;
  const toResolve: VideoFrameRef[] = [];
  if (specArgs.videoMode === "omni_ref" && references?.length) {
    toResolve.push(...references);
  } else {
    if (firstFrame) toResolve.push(firstFrame);
    if (lastFrame) toResolve.push(lastFrame);
  }
  if (toResolve.length) {
    const keys = await resolveReferences(specArgs.userId, toResolve);
    if (specArgs.videoMode === "omni_ref" && references?.length) {
      specArgs = { ...specArgs, referenceKeys: references.map((r) => keys.get(r.id)!) };
    } else {
      specArgs = {
        ...specArgs,
        ...(firstFrame ? { referenceKeys: [keys.get(firstFrame.id)!] } : {}),
        ...(lastFrame ? { lastFrameKey: keys.get(lastFrame.id)! } : {}),
      };
    }
  }
  const [spec] = await prepareTasks([specArgs]);
  const [task] = await getDb().transaction((tx) => enqueueTasks(tx, specArgs.userId, [spec!], { apiTokenId }));
  return task!;
}

/** 领取一个到期的任务。没有可做的任务时返回 null。没注册本机处理（抠图）的进程不领取本机任务。 */
export async function claimTask(): Promise<Task | null> {
  const db = getDb();
  const skipLocal = hasLocalProvider() ? sql`` : sql`AND provider <> ${LOCAL_PROVIDER_ID}`;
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
        ${skipLocal}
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
    // 写入 AI 生成内容隐式标识；供应商已经写过的保留原样。本机抠图不是生成式模型的产物，不写
    const { data } = f.aigc === false ? { data: f.data } : await ensureAigcLabel(f, id);
    await storage.put(key, data, f.mime);
    const video = f.mime.startsWith("video/");
    let posterKey: string | undefined;
    if (video && f.poster) {
      posterKey = `results/${day}/${task.id}/${i}.poster.jpg`;
      await storage.put(posterKey, f.poster, "image/jpeg");
    }
    rows.push({
      id,
      taskId: task.id,
      index: i,
      type: video ? "video" : "image",
      storageKey: key,
      mime: f.mime,
      width: f.width,
      height: f.height,
      posterKey,
      durationMs: video ? f.durationMs : undefined,
    });
  }
  await getDb().transaction(async (tx) => {
    if (rows.length) await tx.insert(results).values(rows);
    await tx
      .update(tasks)
      .set({ status: "succeeded", lockedAt: null, finishedAt: new Date(), error: null, errorCode: null })
      .where(eq(tasks.id, task.id));
  });
  await releaseBlocked({ dependsOn: task.id });
}

/** 标记失败并退回额度。可以重复调用，只会退一次。等着它出图的下游任务会跟着失败。 */
export async function failTask(taskId: string, error: string, code: string): Promise<void> {
  const failed = await getDb().transaction(async (tx) => {
    const [task] = await tx
      .update(tasks)
      .set({ status: "failed", lockedAt: null, finishedAt: new Date(), error, errorCode: code })
      .where(and(eq(tasks.id, taskId), inArray(tasks.status, ["blocked", "queued", "running"])))
      .returning();
    if (!task) return false;
    await tx
      .update(users)
      .set({ creditBalance: sql`${users.creditBalance} + ${task.cost}` })
      .where(eq(users.id, task.userId));
    await tx.insert(creditLedger).values({ userId: task.userId, delta: task.cost, reason: "refund", taskId: task.id });
    return true;
  });
  if (failed) await releaseBlocked({ dependsOn: taskId });
}

/**
 * 检查 blocked 任务的上游：全部成功就把上游的第一张图填进参考图、算好签名、转为 queued；
 * 有上游失败就跟着失败。条件更新保证并发调用时每个任务只处理一次。
 *
 * 调用时机：上游任务成功或失败之后（按 dependsOn 找下游），以及画布提交之后（按 ids，
 * 防止上游恰好在提交过程中完成而错过通知）。
 */
export async function releaseBlocked(filter: { dependsOn: string } | { ids: string[] }): Promise<void> {
  const db = getDb();
  const where =
    "ids" in filter
      ? filter.ids.length
        ? and(eq(tasks.status, "blocked"), inArray(tasks.id, filter.ids))
        : undefined
      : and(eq(tasks.status, "blocked"), sql`${tasks.input}->'refPlan' @> ${JSON.stringify([{ task: filter.dependsOn }])}::jsonb`);
  if (!where) return;
  const blocked = await db.select().from(tasks).where(where);
  if (blocked.length === 0) return;

  const depIds = [...new Set(blocked.flatMap((t) => (t.input.refPlan ?? []).flatMap((s) => ("task" in s ? [s.task] : []))))];
  const deps = depIds.length ? await db.select({ id: tasks.id, status: tasks.status }).from(tasks).where(inArray(tasks.id, depIds)) : [];
  const firstResults = depIds.length
    ? await db
        .select({ taskId: results.taskId, id: results.id, key: results.storageKey })
        .from(results)
        .where(and(inArray(results.taskId, depIds), eq(results.index, 0)))
    : [];
  const status = new Map(deps.map((d) => [d.id, d.status]));
  const first = new Map(firstResults.map((r) => [r.taskId, r]));

  for (const t of blocked) {
    const plan = t.input.refPlan ?? [];
    const waiting = plan.flatMap((s) => ("task" in s ? [s.task] : []));
    const broken = waiting.some((id) => {
      const st = status.get(id);
      return !st || st === "failed" || st === "canceled" || (st === "succeeded" && !first.get(id)?.key);
    });
    if (broken) {
      await failTask(t.id, "上游节点没有生成成功", "upstream_failed");
      continue;
    }
    if (!waiting.every((id) => status.get(id) === "succeeded")) continue;

    const resolved: TaskRefSlot[] = plan.map((s) => {
      if (!("task" in s)) return s;
      const r = first.get(s.task)!;
      return { key: r.key!, resultId: r.id };
    });
    const input: TaskInput = {
      ...t.input,
      refPlan: resolved,
      referenceImageKeys: resolved.map((s) => ("key" in s ? s.key : "")),
      sig: taskSignature({
        tool: t.tool,
        providerId: t.provider,
        modelId: t.model,
        // 编辑的输出尺寸跟着原图走，签名里不带比例（和画布的 resolveInputs 一致）
        ratio: t.tool === "edit" ? "" : t.input.aspectRatio,
        count: t.input.count,
        productId: t.input.productId,
        templateId: t.input.templateId,
        text: t.input.userPrompt ?? "",
        refIds: resolved.flatMap((s) => ("key" in s && !s.product ? [s.resultId ?? s.uploadId ?? ""] : [])),
        extra: t.tool === "video" ? videoSigExtra(t.input.duration, t.input.audio) : t.input.edit ? editSigExtra(t.input.edit) : undefined,
      }),
    };
    await db
      .update(tasks)
      .set({
        status: "queued",
        input,
        runAfter: new Date(),
        // 编辑任务的原图来自上游节点：补上来源，编辑历史才能串起来
        ...(t.tool === "edit" && resolved[0] && "resultId" in resolved[0] && resolved[0].resultId ? { sourceResultId: resolved[0].resultId } : {}),
      })
      .where(and(eq(tasks.id, t.id), eq(tasks.status, "blocked")));
  }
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

/** 工作台的生成记录只包含在工作台发起的任务；includeAll 时包含批量和画布任务（任务中心用）。 */
export function listTasks(userId: string, limit = 30, opts: { includeAll?: boolean } = {}) {
  return listTasksWhere(
    opts.includeAll
      ? eq(tasks.userId, userId)
      : and(eq(tasks.userId, userId), isNull(tasks.batchId), isNull(tasks.canvasId)),
    limit,
  );
}

/** 按 id 取自己的任务（画布轮询用）。 */
export function tasksByIds(userId: string, ids: string[]) {
  if (ids.length === 0) return Promise.resolve([]);
  return listTasksWhere(and(eq(tasks.userId, userId), inArray(tasks.id, ids)));
}
