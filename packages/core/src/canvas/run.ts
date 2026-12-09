/**
 * 把画布编译成任务，一次提交。
 *
 * 借鉴 ComfyUI / InvokeAI：整张图交给服务端执行，浏览器只负责编辑和展示。
 * 上游还没出图的生成节点，下游任务先是 blocked，worker 完成上游后自动接上（见 releaseBlocked），
 * 所以关掉页面也会跑完整条链路；以后「工作流交给批量生产」也复用这里。
 */
import { and, canvases, desc, eq, getDb, inArray, templates, tasks, type TaskRefSlot } from "@feiai/db";
import { randomUUID } from "node:crypto";
import { listModels } from "../providers/registry";
import {
  AppError,
  MAX_REFERENCES,
  buildSpec,
  enqueueTasks,
  listTasksWhere,
  loadLookup,
  releaseBlocked,
  resolveReferences,
  type TaskSpec,
  type TaskWithResults,
} from "../tasks";
import {
  MAX_HISTORY,
  NODE_META,
  planRun,
  resolveInputs,
  type GraphEdge,
  type GraphNode,
  type ImageRef,
  type Lookups,
  type RunMode,
  type TaskLike,
} from "./graph";

/** 运行失败时带上出问题的节点，前端可以定位过去。 */
export class CanvasRunError extends AppError {
  constructor(
    message: string,
    readonly nodeId: string,
  ) {
    super("invalid", message);
  }
}

export function toTaskLike(t: TaskWithResults): TaskLike {
  return { id: t.id, status: t.status, results: t.results.map((r) => ({ id: r.id })), sig: t.input.sig ?? null };
}

async function assertOwnCanvas(userId: string, canvasId: string) {
  const [own] = await getDb()
    .select({ id: canvases.id })
    .from(canvases)
    .where(and(eq(canvases.id, canvasId), eq(canvases.userId, userId)));
  if (!own) throw new AppError("not_found", "画布不存在");
}

export interface CanvasRun {
  /** 每个运行的节点对应的新任务 */
  runs: { nodeId: string; taskId: string }[];
  /** 缺输入而跳过的节点 */
  skipped: string[];
  tasks: TaskWithResults[];
}

export async function runCanvas(
  userId: string,
  canvasId: string,
  graph: { nodes: GraphNode[]; edges: GraphEdge[] },
  mode: RunMode,
  nodeIds: string[] = [],
): Promise<CanvasRun> {
  await assertOwnCanvas(userId, canvasId);
  const { nodes, edges } = graph;
  const db = getDb();

  // 只认自己的任务：别人的任务 id 混进来会被当成没跑过
  const taskIds = [...new Set(nodes.flatMap((n) => (n.type === "generate" ? n.data.taskIds : [])))];
  const known = taskIds.length ? await listTasksWhere(and(eq(tasks.userId, userId), inArray(tasks.id, taskIds))) : [];
  const templateIds = [...new Set(nodes.flatMap((n) => (n.type === "template" && n.data.templateId ? [n.data.templateId] : [])))];
  const templateRows = templateIds.length
    ? await db.select({ id: templates.id, tool: templates.tool }).from(templates).where(inArray(templates.id, templateIds))
    : [];
  const lk: Lookups = {
    templates: new Map(templateRows.map((t) => [t.id, { tool: t.tool }])),
    // 节点上选的模型可能刚在后台添加，缓存里没有就重新读一次
    models: await listModels(
      nodes.flatMap((n) => {
        if (n.type !== "generate" || !n.data.modelKey) return [];
        const [providerId, modelId] = n.data.modelKey.split("::");
        return providerId && modelId ? [{ providerId, modelId }] : [];
      }),
    ),
    tasks: new Map(known.map((t) => [t.id, toTaskLike(t)])),
  };

  const { run: plan, skipped } = planRun(nodes, edges, lk, mode, nodeIds);
  if (plan.length === 0) {
    if (skipped.length) {
      const first = resolveInputs(skipped[0]!, nodes, edges, lk).problems[0] ?? "无法运行";
      throw new CanvasRunError(`${NODE_META.generate.label}节点：${first}`, skipped[0]!);
    }
    throw new AppError("invalid", mode === "changed" ? "所有生成节点都是最新的" : "没有可以运行的生成节点");
  }
  const pending = new Set(plan);
  const resolved = plan.map((nodeId) => {
    const inp = resolveInputs(nodeId, nodes, edges, lk, pending);
    if (inp.problems.length || !inp.model) {
      throw new CanvasRunError(`${NODE_META.generate.label}节点：${inp.problems[0] ?? "无法运行"}`, nodeId);
    }
    return { nodeId, inp, model: inp.model };
  });

  // 已经有图的参考：校验权限并换成存储 key
  const fixed = resolved.flatMap(({ inp }) => inp.refs.filter((r): r is ImageRef => "kind" in r));
  const keys = await resolveReferences(userId, fixed);
  const lookup = await loadLookup(
    [...new Set(resolved.flatMap(({ inp }) => (inp.productId ? [inp.productId] : [])))],
    templateIds,
  );

  const newId = new Map(plan.map((id) => [id, randomUUID()]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const specs: TaskSpec[] = resolved.map(({ nodeId, inp, model }) => {
    const node = byId.get(nodeId);
    const data = node?.type === "generate" ? node.data : undefined;
    let spec: TaskSpec;
    try {
      spec = buildSpec(
        {
          tool: inp.tool,
          providerId: model.providerId,
          modelId: model.id,
          productId: inp.productId,
          templateId: inp.templateId,
          userPrompt: inp.text || undefined,
          aspectRatio: data?.ratio ?? "1:1",
          count: data?.count ?? 1,
        },
        lookup,
      );
    } catch (err) {
      if (err instanceof AppError) throw new CanvasRunError(`${NODE_META.generate.label}节点：${err.message}`, nodeId);
      throw err;
    }
    const product: TaskRefSlot[] = (spec.input.referenceImageKeys ?? []).map((key) => ({ key, product: true }));
    const refPlan: TaskRefSlot[] = [
      ...product,
      ...inp.refs.map((r): TaskRefSlot => {
        if ("node" in r) return { task: newId.get(r.node)! };
        if ("task" in r) return { task: r.task };
        return r.kind === "result" ? { key: keys.get(r.id)!, resultId: r.id } : { key: keys.get(r.id)!, uploadId: r.id };
      }),
    ].slice(0, MAX_REFERENCES);
    const blocked = refPlan.some((s) => "task" in s);
    return {
      ...spec,
      id: newId.get(nodeId)!,
      status: blocked ? "blocked" : "queued",
      input: {
        ...spec.input,
        nodeId,
        refPlan,
        referenceImageKeys: blocked ? [] : refPlan.map((s) => ("key" in s ? s.key : "")),
        sig: blocked ? undefined : (inp.sig ?? undefined),
      },
    };
  });

  const rows = await db.transaction((tx) => enqueueTasks(tx, userId, specs, { canvasId }));
  // 上游可能恰好在提交过程中完成，补查一次
  const blockedIds = rows.filter((t) => t.status === "blocked").map((t) => t.id);
  if (blockedIds.length) await releaseBlocked({ ids: blockedIds });

  const fresh = await listTasksWhere(inArray(tasks.id, rows.map((t) => t.id)));
  return { runs: plan.map((nodeId) => ({ nodeId, taskId: newId.get(nodeId)! })), skipped, tasks: fresh };
}

/**
 * 画布里每个生成节点的运行记录，以任务表为准。
 * 浏览器在运行后可能还没来得及保存就关掉了，打开画布时用它把漏掉的任务补回节点。
 */
export async function canvasTaskIds(userId: string, canvasId: string): Promise<Map<string, string[]>> {
  const rows = await getDb()
    .select({ id: tasks.id, input: tasks.input })
    .from(tasks)
    .where(and(eq(tasks.canvasId, canvasId), eq(tasks.userId, userId)))
    .orderBy(desc(tasks.createdAt))
    .limit(2000);
  const byNode = new Map<string, string[]>();
  for (const r of rows.reverse()) {
    const nodeId = r.input.nodeId;
    if (!nodeId) continue;
    byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), r.id].slice(-MAX_HISTORY));
  }
  return byNode;
}
