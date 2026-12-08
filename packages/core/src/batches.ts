/**
 * 批量生产：N 个商品 × M 个模板，每格生成 K 张。
 * 每一格对应一个任务；重跑某一格会在同一批次里新建任务，审核矩阵显示每格最新的任务。
 */
import { randomInt } from "node:crypto";
import {
  and,
  batches,
  desc,
  eq,
  getDb,
  inArray,
  products,
  results,
  sql,
  tasks,
  templates,
  type Batch,
  type TaskInput,
} from "@feiai/db";
import { AppError, enqueueTasks, listTasksWhere, prepareTasks, type TaskWithResults } from "./tasks";

/** 批量任务排在单次生成之后执行。 */
export const BATCH_PRIORITY = 10;
/** 单个批次最多生成的图片数，防止误操作一次扣掉大量额度。 */
export const MAX_BATCH_IMAGES = 400;

export interface CreateBatchArgs {
  userId: string;
  name: string;
  tool: "scene" | "white_bg";
  providerId: string;
  modelId: string;
  productIds: string[];
  templateIds: string[];
  aspectRatio: TaskInput["aspectRatio"];
  countPerItem: number;
  userPrompt?: string;
}

export async function createBatch(args: CreateBatchArgs): Promise<Batch> {
  const productIds = [...new Set(args.productIds)];
  const templateIds = [...new Set(args.templateIds)];
  const images = productIds.length * templateIds.length * args.countPerItem;
  if (images === 0) throw new AppError("invalid", "请至少选择一个商品和一个模板");
  if (images > MAX_BATCH_IMAGES) {
    throw new AppError("invalid", `单个批次最多 ${MAX_BATCH_IMAGES} 张，当前选择会生成 ${images} 张`);
  }

  const specs = await prepareTasks(
    productIds.flatMap((productId) =>
      templateIds.map((templateId) => ({
        tool: args.tool,
        providerId: args.providerId,
        modelId: args.modelId,
        productId,
        templateId,
        userPrompt: args.userPrompt,
        aspectRatio: args.aspectRatio,
        count: args.countPerItem,
      })),
    ),
  );

  return getDb().transaction(async (tx) => {
    const [batch] = await tx
      .insert(batches)
      .values({
        userId: args.userId,
        name: args.name.trim(),
        tool: args.tool,
        provider: args.providerId,
        model: args.modelId,
        aspectRatio: args.aspectRatio,
        countPerItem: args.countPerItem,
        userPrompt: args.userPrompt?.trim() || null,
        productIds,
        templateIds,
      })
      .returning();
    await enqueueTasks(tx, args.userId, specs, { batchId: batch!.id, priority: BATCH_PRIORITY });
    return batch!;
  });
}

export interface BatchSummary extends Batch {
  cells: number;
  succeeded: number;
  failed: number;
  active: number;
  credits: number;
  picked: number;
}

export async function listBatches(userId: string): Promise<BatchSummary[]> {
  const db = getDb();
  const rows = await db
    .select({
      batch: batches,
      cells: sql<number>`count(${tasks.id})`.mapWith(Number),
      succeeded: sql<number>`count(*) filter (where ${tasks.status} = 'succeeded')`.mapWith(Number),
      failed: sql<number>`count(*) filter (where ${tasks.status} = 'failed')`.mapWith(Number),
      active: sql<number>`count(*) filter (where ${tasks.status} in ('queued', 'running'))`.mapWith(Number),
      credits: sql<number>`coalesce(sum(${tasks.cost}) filter (where ${tasks.status} <> 'failed'), 0)`.mapWith(Number),
    })
    .from(batches)
    .leftJoin(tasks, eq(tasks.batchId, batches.id))
    .where(eq(batches.userId, userId))
    .groupBy(batches.id)
    .orderBy(desc(batches.createdAt))
    .limit(50);
  if (rows.length === 0) return [];

  const picked = await db
    .select({ batchId: tasks.batchId, n: sql<number>`count(*)`.mapWith(Number) })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .where(and(eq(results.picked, true), inArray(tasks.batchId, rows.map((r) => r.batch.id))))
    .groupBy(tasks.batchId);
  const pickedBy = new Map(picked.map((p) => [p.batchId, p.n]));

  return rows.map(({ batch, ...stats }) => ({ ...batch, ...stats, picked: pickedBy.get(batch.id) ?? 0 }));
}

async function ownBatch(userId: string, batchId: string): Promise<Batch> {
  const [batch] = await getDb()
    .select()
    .from(batches)
    .where(and(eq(batches.id, batchId), eq(batches.userId, userId)));
  if (!batch) throw new AppError("not_found", "批次不存在");
  return batch;
}

export async function getBatch(userId: string, batchId: string): Promise<{ batch: Batch; tasks: TaskWithResults[] }> {
  const batch = await ownBatch(userId, batchId);
  return { batch, tasks: await listTasksWhere(eq(tasks.batchId, batchId)) };
}

/** 每格（商品 × 模板）最新的任务。 */
export function latestPerCell(list: TaskWithResults[]): Map<string, TaskWithResults> {
  const map = new Map<string, TaskWithResults>();
  for (const t of list) {
    const key = `${t.input.productId}|${t.input.templateId}`;
    const prev = map.get(key);
    if (!prev || prev.createdAt < t.createdAt) map.set(key, t);
  }
  return map;
}

/** 用同样的参数、新的随机种子重跑某一格。优先级和单次生成相同，方便审核时快速看到结果。 */
export async function rerunCell(userId: string, batchId: string, productId: string, templateId: string) {
  const batch = await ownBatch(userId, batchId);
  if (!batch.productIds.includes(productId) || !batch.templateIds.includes(templateId)) {
    throw new AppError("invalid", "这一格不属于该批次");
  }
  const [spec] = await prepareTasks([
    {
      tool: batch.tool,
      providerId: batch.provider,
      modelId: batch.model,
      productId,
      templateId,
      userPrompt: batch.userPrompt ?? undefined,
      aspectRatio: batch.aspectRatio as TaskInput["aspectRatio"],
      count: batch.countPerItem,
      seed: randomInt(1, 2 ** 31 - 1),
    },
  ]);
  const [task] = await getDb().transaction((tx) => enqueueTasks(tx, userId, [spec!], { batchId, priority: 0 }));
  return task!;
}

export async function setPicked(userId: string, resultId: string, picked: boolean): Promise<void> {
  const updated = await getDb()
    .update(results)
    .set({ picked })
    .where(
      and(
        eq(results.id, resultId),
        inArray(results.taskId, getDb().select({ id: tasks.id }).from(tasks).where(eq(tasks.userId, userId))),
      ),
    )
    .returning({ id: results.id });
  if (updated.length === 0) throw new AppError("not_found", "结果不存在");
}

/** 还没有勾选任何图片的格子，自动勾选最新任务的第一张。返回新勾选的数量。 */
export async function autoPickFirst(userId: string, batchId: string): Promise<number> {
  const { tasks: list } = await getBatch(userId, batchId);
  const pickedCells = new Set(
    list.filter((t) => t.results.some((r) => r.picked)).map((t) => `${t.input.productId}|${t.input.templateId}`),
  );
  const ids: string[] = [];
  for (const [key, task] of latestPerCell(list)) {
    if (pickedCells.has(key) || task.status !== "succeeded") continue;
    const first = task.results[0];
    if (first) ids.push(first.id);
  }
  if (ids.length) await getDb().update(results).set({ picked: true }).where(inArray(results.id, ids));
  return ids.length;
}

export interface PickedFile {
  id: string;
  sku: string;
  templateName: string;
  storageKey: string;
  mime: string | null;
}

export async function pickedFiles(userId: string, batchId: string): Promise<{ batch: Batch; files: PickedFile[] }> {
  const batch = await ownBatch(userId, batchId);
  const rows = await getDb()
    .select({
      id: results.id,
      sku: products.sku,
      templateName: templates.name,
      storageKey: results.storageKey,
      mime: results.mime,
    })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .innerJoin(products, sql`${products.id}::text = ${tasks.input}->>'productId'`)
    .innerJoin(templates, sql`${templates.id}::text = ${tasks.input}->>'templateId'`)
    .where(and(eq(tasks.batchId, batchId), eq(results.picked, true)))
    .orderBy(products.sku, templates.sortOrder, tasks.createdAt, results.index);
  return {
    batch,
    files: rows.filter((r): r is PickedFile & { storageKey: string } => !!r.storageKey),
  };
}
