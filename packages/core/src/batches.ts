/**
 * 批量生产，两种批次共用一套审核矩阵（行是商品，列见 batchColumns）：
 * - matrix：N 个商品 × M 个模板，每格一个任务，每格生成 K 张
 * - workflow：N 个商品 × 工作流的输出。每个商品把整张图跑一遍，列是输出节点；中间步骤的任务不进矩阵
 *
 * 重跑某一格会在同一批次里新建任务，审核矩阵显示每格最新的任务，之前勾选的图保留。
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
  type BatchWorkflow,
  type TaskInput,
} from "@feiai/db";
import { planRun, type GraphEdge, type GraphNode } from "./canvas/graph";
import { CanvasRunError, compileJobs, enqueueAndRelease, graphLookups } from "./canvas/run";
import { cleanValues, generateNames, instantiate, planWorkflow, type FieldValues, type WorkflowForm } from "./canvas/workflow";
import { AppError, enqueueTasks, listTasksWhere, prepareTasks, type TaskWithResults } from "./tasks";
import { getWorkflow } from "./workflows";

/** 批量任务排在单次生成之后执行。 */
export const BATCH_PRIORITY = 10;
/** 单个批次最多生成的图片数（工作流批次含中间步骤），防止误操作一次扣掉大量额度。 */
export const MAX_BATCH_IMAGES = 400;

// ---------- 列与格 ----------

/** 审核矩阵的列 id：模板 id，或工作流的输出节点 id。 */
export function batchColumns(batch: Pick<Batch, "kind" | "templateIds" | "workflow">): string[] {
  return batch.kind === "workflow" ? (batch.workflow?.form.outputs.map((o) => o.node) ?? []) : batch.templateIds;
}

/** 任务属于矩阵的哪一格；工作流的中间步骤返回 null。 */
export function cellKeyOf(batch: Pick<Batch, "kind" | "templateIds" | "workflow">, input: TaskInput): string | null {
  const col = batch.kind === "workflow" ? input.nodeId : input.templateId;
  if (!input.productId || !col || !batchColumns(batch).includes(col)) return null;
  return `${input.productId}|${col}`;
}

/** 每格最新的任务。 */
export function latestPerCell(batch: Batch, list: TaskWithResults[]): Map<string, TaskWithResults> {
  const map = new Map<string, TaskWithResults>();
  for (const t of list) {
    const key = cellKeyOf(batch, t.input);
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || prev.createdAt < t.createdAt) map.set(key, t);
  }
  return map;
}

// ---------- 创建 ----------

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
        kind: "matrix",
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

export interface CreateWorkflowBatchArgs {
  userId: string;
  name: string;
  workflowId: string;
  productIds: string[];
  values: FieldValues;
}

type SnapshotGraph = { nodes: GraphNode[]; edges: GraphEdge[] };
const graphOf = (w: { graph: unknown }) => w.graph as SnapshotGraph;

/** 用工作流批量生产：每个商品把整张图跑一遍。 */
export async function createWorkflowBatch(args: CreateWorkflowBatchArgs): Promise<Batch> {
  const wf = await getWorkflow(args.workflowId);
  const productIds = [...new Set(args.productIds)];
  if (productIds.length === 0) throw new AppError("invalid", "请至少选择一个商品");
  const form = wf.form as WorkflowForm;
  let values: FieldValues;
  try {
    values = cleanValues(form, args.values);
  } catch (err) {
    throw new AppError("invalid", (err as Error).message);
  }

  const found = await getDb().select({ id: products.id }).from(products).where(inArray(products.id, productIds));
  if (found.length !== productIds.length) throw new AppError("not_found", "有商品不存在或已被删除");

  const graph = graphOf(wf);
  const lk = await graphLookups([instantiate(graph, form, productIds[0]!, values)]);
  const plan = planWorkflow(graph, form, values, lk);
  if (plan.problems[0]) throw new AppError("invalid", plan.problems[0].message);
  const images = plan.images * productIds.length;
  if (images > MAX_BATCH_IMAGES) {
    throw new AppError("invalid", `单个批次最多 ${MAX_BATCH_IMAGES} 张（含中间步骤），当前选择会生成 ${images} 张`);
  }

  const names = generateNames(graph, form);
  const compiled = await compileJobs(
    args.userId,
    productIds.map((productId) => ({ ...instantiate(graph, form, productId, values), lk, plan: plan.run, names, rowProductId: productId })),
    { trustedRefs: true },
  );
  const snapshot: BatchWorkflow = { id: wf.id, name: wf.name, version: wf.version, graph: wf.graph, form, values };

  // 同一批提交的上游任务在事务提交前不会被领取，下游的 blocked 任务不会错过通知
  return getDb().transaction(async (tx) => {
    const [batch] = await tx
      .insert(batches)
      .values({ userId: args.userId, name: args.name.trim(), kind: "workflow", productIds, workflowId: wf.id, workflow: snapshot })
      .returning();
    await enqueueTasks(
      tx,
      args.userId,
      compiled.flatMap((c) => c.specs),
      { batchId: batch!.id, priority: BATCH_PRIORITY },
    );
    return batch!;
  });
}

// ---------- 列表与详情 ----------

export interface BatchSummary extends Batch {
  /** 矩阵格数（商品 × 列） */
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
      credits: sql<number>`coalesce(sum(${tasks.cost}) filter (where ${tasks.status} <> 'failed'), 0)`.mapWith(Number),
    })
    .from(batches)
    .leftJoin(tasks, eq(tasks.batchId, batches.id))
    .where(eq(batches.userId, userId))
    .groupBy(batches.id)
    .orderBy(desc(batches.createdAt))
    .limit(50);
  if (rows.length === 0) return [];
  const ids = sql.join(
    rows.map((r) => sql`${r.batch.id}::uuid`),
    sql`, `,
  );

  // 每格只看最新的任务；工作流的中间步骤不算格
  const latest = await db.execute<{ batch_id: string; succeeded: number; failed: number; active: number }>(sql`
    select batch_id,
      count(*) filter (where status = 'succeeded')::int as succeeded,
      count(*) filter (where status = 'failed')::int as failed,
      count(*) filter (where status in ('blocked', 'queued', 'running'))::int as active
    from (
      select distinct on (t.batch_id, t.input->>'productId', c.col) t.batch_id, t.status
      from tasks t
      join batches b on b.id = t.batch_id
      cross join lateral (
        select case when b.kind = 'workflow' then t.input->>'nodeId' else t.input->>'templateId' end as col
      ) c
      where t.batch_id in (${ids})
        and (b.kind <> 'workflow' or b.workflow->'form'->'outputs' @> jsonb_build_array(jsonb_build_object('node', c.col)))
      order by t.batch_id, t.input->>'productId', c.col, t.created_at desc
    ) x
    group by batch_id
  `);
  const stats = new Map(latest.map((r) => [r.batch_id, r]));

  const picked = await db
    .select({ batchId: tasks.batchId, n: sql<number>`count(*)`.mapWith(Number) })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .where(and(eq(results.picked, true), inArray(tasks.batchId, rows.map((r) => r.batch.id))))
    .groupBy(tasks.batchId);
  const pickedBy = new Map(picked.map((p) => [p.batchId, p.n]));

  return rows.map(({ batch, credits }) => {
    const s = stats.get(batch.id);
    return {
      ...batch,
      cells: batch.productIds.length * batchColumns(batch).length,
      succeeded: s?.succeeded ?? 0,
      failed: s?.failed ?? 0,
      active: s?.active ?? 0,
      credits,
      picked: pickedBy.get(batch.id) ?? 0,
    };
  });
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

// ---------- 重跑 ----------

/** 重跑一格。优先级和单次生成相同，方便审核时快速看到结果。 */
export async function rerunCell(userId: string, batchId: string, productId: string, column: string) {
  const batch = await ownBatch(userId, batchId);
  if (!batch.productIds.includes(productId) || !batchColumns(batch).includes(column)) {
    throw new AppError("invalid", "这一格不属于该批次");
  }
  return batch.kind === "workflow" ? rerunWorkflowCell(userId, batch, productId, column) : rerunMatrixCell(userId, batch, productId, column);
}

/** 模板矩阵：同样的参数、新的随机种子。 */
async function rerunMatrixCell(userId: string, batch: Batch, productId: string, templateId: string) {
  const [spec] = await prepareTasks([
    {
      tool: batch.tool!,
      providerId: batch.provider!,
      modelId: batch.model!,
      productId,
      templateId,
      userPrompt: batch.userPrompt ?? undefined,
      aspectRatio: batch.aspectRatio as TaskInput["aspectRatio"],
      count: batch.countPerItem!,
      seed: randomInt(1, 2 ** 31 - 1),
    },
  ]);
  const [task] = await getDb().transaction((tx) => enqueueTasks(tx, userId, [spec!], { batchId: batch.id, priority: 0 }));
  return task!;
}

/**
 * 工作流：只重跑这个输出节点，上游沿用这个商品已经出好的图（和画布里「再来一次」一样）；
 * 上游没出图（失败了）的会一起重跑。
 */
async function rerunWorkflowCell(userId: string, batch: Batch, productId: string, nodeId: string) {
  const wf = batch.workflow!;
  const graph = graphOf(wf);
  const form = wf.form as WorkflowForm;
  const g = instantiate(graph, form, productId, wf.values);

  // 这个商品在本批次里每个节点最新的任务，填回节点的运行记录
  const mine = await listTasksWhere(and(eq(tasks.batchId, batch.id), sql`${tasks.input}->>'productId' = ${productId}`));
  const latest = new Map<string, TaskWithResults>();
  for (const t of mine) {
    const n = t.input.nodeId;
    if (n && (!latest.get(n) || latest.get(n)!.createdAt < t.createdAt)) latest.set(n, t);
  }
  const nodes = g.nodes.map((n): GraphNode => {
    const t = latest.get(n.id);
    return n.type === "generate" && t ? { ...n, data: { ...n.data, taskIds: [t.id] } } : n;
  });
  const lk = await graphLookups([{ nodes }], [...latest.values()]);

  const { run: plan } = planRun(nodes, g.edges, lk, "nodes", [nodeId]);
  let compiled;
  try {
    compiled = await compileJobs(userId, [{ nodes, edges: g.edges, lk, plan, names: generateNames(graph, form), rowProductId: productId }], {
      trustedRefs: true,
    });
  } catch (err) {
    if (err instanceof CanvasRunError) throw new AppError("invalid", err.message);
    throw err;
  }
  const rows = await enqueueAndRelease(userId, compiled[0]!.specs, { batchId: batch.id, priority: 0 });
  return rows.find((t) => t.input.nodeId === nodeId)!;
}

// ---------- 挑图与打包 ----------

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
  const { batch, tasks: list } = await getBatch(userId, batchId);
  const pickedCells = new Set(list.filter((t) => t.results.some((r) => r.picked)).flatMap((t) => cellKeyOf(batch, t.input) ?? []));
  const ids: string[] = [];
  for (const [key, task] of latestPerCell(batch, list)) {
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
  /** 列名：模板名或工作流的输出名，用作文件名 */
  columnName: string;
  storageKey: string;
  mime: string | null;
  productId: string | null;
}

export async function pickedFiles(userId: string, batchId: string): Promise<{ batch: Batch; files: PickedFile[] }> {
  const batch = await ownBatch(userId, batchId);
  const db = getDb();
  const rows = await db
    .select({ id: results.id, storageKey: results.storageKey, mime: results.mime, index: results.index, input: tasks.input, createdAt: tasks.createdAt })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .where(and(eq(tasks.batchId, batchId), eq(results.picked, true)));

  const productRows = batch.productIds.length
    ? await db.select({ id: products.id, sku: products.sku }).from(products).where(inArray(products.id, batch.productIds))
    : [];
  const sku = new Map(productRows.map((p) => [p.id, p.sku]));
  const columns = batchColumns(batch);
  const names = new Map<string, string>();
  if (batch.kind === "workflow") for (const o of batch.workflow?.form.outputs ?? []) names.set(o.node, o.label);
  else if (columns.length) {
    for (const t of await db.select({ id: templates.id, name: templates.name }).from(templates).where(inArray(templates.id, columns))) names.set(t.id, t.name);
  }

  const files = rows.flatMap((r) => {
    const col = batch.kind === "workflow" ? r.input.nodeId : r.input.templateId;
    if (!r.storageKey || !r.input.productId || !col) return [];
    return [{ ...r, sku: sku.get(r.input.productId) ?? "未知商品", col, columnName: names.get(col) ?? "图片", storageKey: r.storageKey }];
  });
  files.sort(
    (a, b) =>
      a.sku.localeCompare(b.sku) || columns.indexOf(a.col) - columns.indexOf(b.col) || a.createdAt.getTime() - b.createdAt.getTime() || a.index - b.index,
  );
  return {
    batch,
    files: files.map(({ id, sku, columnName, storageKey, mime, input }) => ({ id, sku, columnName, storageKey, mime, productId: input.productId ?? null })),
  };
}
