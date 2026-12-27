/**
 * 把画布编译成任务，一次提交。
 *
 * 借鉴 ComfyUI / InvokeAI：整张图交给服务端执行，浏览器只负责编辑和展示。
 * 上游还没出图的生成节点，下游任务先是 blocked，worker 完成上游后自动接上（见 releaseBlocked），
 * 所以关掉页面也会跑完整条链路。工作流批次（每个商品一张图）也用这里的 compileJobs。
 */
import { and, productReferences, canvases, desc, eq, getDb, inArray, tasks, type TaskRefSlot } from "@feiai/db";
import { randomUUID } from "node:crypto";
import { buildEditSpec } from "../task-spec";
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
  DEFAULT_EXPAND,
  MAX_HISTORY,
  NODE_META,
  canvasProduct,
  savedTaskSignature,
  isGen,
  planRun,
  resolveInputs,
  type GraphEdge,
  type GraphNode,
  type EditNodeData,
  type ImageRef,
  type Lookups,
  type ResolvedInputs,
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
  return { id: t.id, status: t.status, results: t.results.map((r) => ({ id: r.id })), sig: savedTaskSignature(t) ?? null };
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

/** 画布里用于计算输入签名的商品、模板和模型；已经跑过的任务由调用方提供。 */
export async function graphLookups(graphs: { nodes: GraphNode[] }[], known: TaskWithResults[] = []): Promise<Lookups> {
  const all = graphs.flatMap((g) => g.nodes);
  const templateIds = [...new Set(all.flatMap((n) => (n.type === "template" && n.data.templateId ? [n.data.templateId] : [])))];
  const productIds = [...new Set(all.flatMap((n) => (n.type === "product" && n.data.productId ? [n.data.productId] : [])))];
  const need = new Map<string, { providerId: string; modelId: string }>();
  for (const n of all) {
    if (!isGen(n) || !n.data.modelKey) continue;
    const [providerId, modelId] = n.data.modelKey.split("::");
    if (providerId && modelId) need.set(n.data.modelKey, { providerId, modelId });
  }
  const { products, templates, models } = await loadLookup(productIds, templateIds, [...need.values()]);
  const references: NonNullable<Lookups["references"]> = new Map();
  if (productIds.length && all.some(n => n.type === "image")) {
    const rows = await getDb().select().from(productReferences)
      .where(inArray(productReferences.productId,productIds)).orderBy(productReferences.createdAt,productReferences.id);
    for (const r of rows) {
      const list = references.get(r.productId) ?? [];
      list.push({id:r.id,angle:r.angle,key:r.storageKey});
      references.set(r.productId,list);
    }
  }
  return {
    references,
    products: new Map([...products].map(([id, p]) => [id, canvasProduct(p)])),
    templates,
    models,
    tasks: new Map(known.map((t) => [t.id, toTaskLike(t)])),
  };
}

/** 要编译成任务的一张图。 */
export interface CompileJob {
  nodes: GraphNode[];
  edges: GraphEdge[];
  lk: Lookups;
  /** 要跑的生成节点，按拓扑顺序（planRun 的结果） */
  plan: string[];
  /** 报错时怎么称呼节点（工作流里用输出名），默认「生成节点」 */
  names?: Map<string, string>;
  /** 工作流批次：这一行的商品，写进每个任务，方便按 SKU 归档和挑图 */
  rowProductId?: string;
}

export interface CompiledJob {
  specs: TaskSpec[];
  /** 节点 id → 新任务 id */
  ids: Map<string, string>;
}

/**
 * 把若干张图编译成待入库的任务。多张图（工作流批次里每个商品一张）一起查库，不会按商品重复查询。
 * trustedRefs：图来自服务端保存的工作流快照，里面的上传图已在发布时校验过权限。
 */
export async function compileJobs(userId: string, jobs: CompileJob[], opts: { trustedRefs?: boolean } = {}): Promise<CompiledJob[]> {
  const label = (job: CompileJob, nodeId: string) => job.names?.get(nodeId) ?? nodeLabel(job.nodes, nodeId);
  const resolved = jobs.map((job) => {
    const pending = new Set(job.plan);
    return job.plan.map((nodeId) => {
      const inp = resolveInputs(nodeId, job.nodes, job.edges, job.lk, pending);
      if (inp.problems.length || !inp.model) throw new CanvasRunError(`${label(job, nodeId)}：${inp.problems[0] ?? "无法运行"}`, nodeId);
      return { nodeId, inp, model: inp.model };
    });
  });

  // 已经有图的参考：校验权限并换成存储 key
  const fixed = resolved.flat().flatMap(({ inp }) => inp.refs.filter((r): r is ImageRef => "kind" in r));
  const keys = await resolveReferences(userId, fixed, { trusted: opts.trustedRefs });
  const lookup = await loadLookup(
    [...new Set(resolved.flat().flatMap(({ inp }) => (inp.productId ? [inp.productId] : [])))],
    [...new Set(resolved.flat().flatMap(({ inp }) => (inp.templateId ? [inp.templateId] : [])))],
    resolved.flat().map(({ model }) => ({ providerId: model.providerId, modelId: model.id })),
  );

  return jobs.map((job, j) => {
    const ids = new Map(job.plan.map((id) => [id, randomUUID()]));
    const byId = new Map(job.nodes.map((n) => [n.id, n]));
    const specs = resolved[j]!.map(({ nodeId, inp, model }): TaskSpec => {
      const node = byId.get(nodeId);
      const linked = inp.refs.map((r): TaskRefSlot => {
        if ("node" in r) return { task: ids.get(r.node)! };
        if ("task" in r) return { task: r.task };
        if ("reference" in r) {
          if (!r.key) throw new CanvasRunError("商品参考图已失效，请重新选择",nodeId);
          return {key:r.key,referenceId:r.id};
        }
        return r.kind === "result" ? { key: keys.get(r.id)!, resultId: r.id } : { key: keys.get(r.id)!, uploadId: r.id };
      });
      if (node?.type === "edit") return editSpec(node.data, nodeId, inp, linked);
      const data = node?.type === "generate" || node?.type === "video" ? node.data : undefined;
      const video = node?.type === "video" ? node.data : undefined;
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
            ...(video ? { duration: video.duration, audio: video.audio ?? false, linkedFrame: inp.refs.length > 0 } : {}),
          },
          lookup,
        );
      } catch (err) {
        if (err instanceof AppError) throw new CanvasRunError(`${label(job, nodeId)}：${err.message}`, nodeId);
        throw err;
      }
      const product: TaskRefSlot[] = (spec.input.referenceImageKeys ?? []).map((key) => ({ key, product: true }));
      // 视频只有一张首帧：连进来的图，没有时才用商品图
      const refPlan: TaskRefSlot[] = video ? (linked.length ? linked.slice(0, 1) : product) : [...product, ...linked].slice(0, MAX_REFERENCES);
      return finish(spec, nodeId, inp.sig, refPlan);
    });
    return { specs, ids };

    function finish(spec: TaskSpec, nodeId: string, sig: string | null, refPlan: TaskRefSlot[]): TaskSpec {
      const blocked = refPlan.some((s) => "task" in s);
      return {
        ...spec,
        id: ids.get(nodeId)!,
        status: blocked ? "blocked" : "queued",
        input: {
          ...spec.input,
          productId: job.rowProductId ?? spec.input.productId,
          nodeId,
          refPlan,
          referenceImageKeys: blocked ? [] : refPlan.map((s) => ("key" in s ? s.key : "")),
          sig: blocked ? undefined : (sig ?? undefined),
        },
      };
    }

    /** 编辑节点：原图是连进来的那一张；上游还没出图时先 blocked，原图尺寸由 worker 读取。 */
    function editSpec(d: EditNodeData, nodeId: string, inp: ResolvedInputs, linked: TaskRefSlot[]): TaskSpec {
      const src = linked[0];
      let spec: TaskSpec;
      try {
        spec = buildEditSpec(
          {
            op: d.op,
            providerId: inp.model!.providerId,
            modelId: inp.model!.id,
            sourceKey: src && "key" in src ? src.key : undefined,
            sourceResultId: src && "resultId" in src ? src.resultId : undefined,
            origin: src && "uploadId" in src && src.uploadId ? { kind: "upload", id: src.uploadId } : undefined,
            linkedSource: !!src && "task" in src,
            expand: d.op === "outpaint" ? (d.expand ?? DEFAULT_EXPAND) : undefined,
            scale: d.op === "upscale" ? (d.scale ?? 2) : undefined,
            userPrompt: inp.text || undefined,
            count: d.count,
          },
          lookup.models,
        );
      } catch (err) {
        if (err instanceof AppError) throw new CanvasRunError(`${label(job, nodeId)}：${err.message}`, nodeId);
        throw err;
      }
      return finish(spec, nodeId, inp.sig, src ? [src] : []);
    }
  });
}

export async function runCanvas(
  userId: string,
  canvasId: string,
  graph: { nodes: GraphNode[]; edges: GraphEdge[] },
  mode: RunMode,
  nodeIds: string[] = [],
  expected?: { ids: string[]; cost: number },
): Promise<CanvasRun> {
  await assertOwnCanvas(userId, canvasId);
  const { nodes, edges } = graph;

  // 只认自己的任务：别人的任务 id 混进来会被当成没跑过
  const taskIds = [...new Set(nodes.flatMap((n) => (isGen(n) ? n.data.taskIds : [])))];
  const known = taskIds.length ? await listTasksWhere(and(eq(tasks.userId, userId), inArray(tasks.id, taskIds))) : [];
  const lk = await graphLookups([graph], known);

  const { run: plan, skipped } = planRun(nodes, edges, lk, mode, nodeIds);
  if (plan.length === 0) {
    if (skipped.length) {
      const first = resolveInputs(skipped[0]!, nodes, edges, lk).problems[0] ?? "无法运行";
      throw new CanvasRunError(`${nodeLabel(nodes, skipped[0]!)}：${first}`, skipped[0]!);
    }
    throw new AppError("invalid", mode === "changed" ? "所有生成节点都是最新的" : "没有可以运行的生成节点");
  }
  const [{ specs, ids }] = (await compileJobs(userId, [{ nodes, edges, lk, plan }])) as [CompiledJob];
  if (expected && (JSON.stringify(plan) !== JSON.stringify(expected.ids) || specs.reduce((sum, spec) => sum + spec.cost, 0) !== expected.cost))
    throw new AppError("invalid", "运行范围或费用已变化，请刷新后重新确认");
  const rows = await enqueueAndRelease(userId, specs, { canvasId });
  return { runs: plan.map((nodeId) => ({ nodeId, taskId: ids.get(nodeId)! })), skipped, tasks: rows };
}

function nodeLabel(nodes: GraphNode[], nodeId: string): string {
  const kind = nodes.find((n) => n.id === nodeId)?.type;
  return `${NODE_META[kind === "video" || kind === "edit" ? kind : "generate"].label}节点`;
}

/** 一次性入库（预扣额度），再补查一次 blocked 任务：上游可能恰好在提交过程中完成。 */
export async function enqueueAndRelease(
  userId: string,
  specs: TaskSpec[],
  opts: { canvasId?: string; batchId?: string; priority?: number },
): Promise<TaskWithResults[]> {
  const rows = await getDb().transaction((tx) => enqueueTasks(tx, userId, specs, opts));
  const blockedIds = rows.filter((t) => t.status === "blocked").map((t) => t.id);
  if (blockedIds.length) await releaseBlocked({ ids: blockedIds });
  return listTasksWhere(inArray(tasks.id, rows.map((t) => t.id)));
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
