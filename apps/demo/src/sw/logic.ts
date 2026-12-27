/**
 * 业务逻辑，逐个对应 packages/core 里访问数据库的函数，数据来自内存里的演示状态。
 * 校验、提示词、额度、画布编译、工作流展开都直接调用 core 的纯函数，和正式版一致。
 */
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
  type EditNodeData,
  type GraphNode,
  type ImageRef,
  type Lookups,
  type ResolvedInputs,
  type RunMode,
  type TaskLike,
} from "@feiai/core/canvas-graph";
import {
  SAMPLE_PRODUCT,
  checkForm,
  cleanValues,
  generateNames,
  instantiate,
  planWorkflow,
  workflowScope, stripRuns,
  type FieldValues,
  type WorkflowForm,
} from "@feiai/core/canvas-workflow";
import { defaultLayoutDoc, type LayoutDoc } from "@feiai/core/layout";
import { batchColumns, batchStats, cellKeyOf, fileUrl, latestPerCell } from "@feiai/core/shared";
import { AppError, MAX_REFERENCES, buildEditSpec, buildSpec, type Lookup, type ReferenceRef, type TaskSpec, type TaskSpecArgs, type VideoFrameRef } from "@feiai/core/task-spec";
import type { Batch, BatchWorkflow, Canvas, CanvasGraph, Layout, LayoutSample, Task, TaskInput, TaskRefSlot, Workflow } from "@feiai/db";
import { NodeError } from "./http";
import { enqueueTasks, me, releaseBlocked, tasksWhere, type TaskWithResults } from "./sim";
import type { DemoState } from "./store";

type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

const BATCH_PRIORITY = 10;
export const MAX_BATCH_IMAGES = 400;

const uuid = () => crypto.randomUUID();
const now = () => new Date();

// ---------------------------------------------------------------- 任务

export function lookup(s: DemoState): Lookup {
  return {
    products: new Map(s.data.products.map((p) => [p.id, p])),
    templates: new Map(s.data.templates.map((t) => [t.id, t])),
    models: s.data.models,
  };
}

/** 对应 resolveReferences：作品库的结果都能用，上传的图只能用自己的（trusted 时不限制），商品图直接取原图或抠图。 */
export function resolveReferences(s: DemoState, refs: VideoFrameRef[], trusted = false): Map<string, string> {
  const meId = s.data.meId;
  const keys = new Map<string, string>();
  for (const r of refs) {
    let key: string | null | undefined;
    if (r.kind === "result") {
      key = s.data.results.find((x) => x.id === r.id && x.type === "image")?.storageKey;
    } else if (r.kind === "upload") {
      key = s.data.uploads.find((u) => u.id === r.id && (trusted || u.userId === meId))?.storageKey;
    } else {
      const prod = s.data.products.find((p) => p.id === r.id);
      key = prod?.originalImageKey ?? prod?.cutoutImageKey;
    }
    if (!key) throw new AppError("not_found", "参考图不存在或无权使用");
    keys.set(r.id, key);
  }
  return keys;
}

export function createTask(
  s: DemoState,
  args: TaskSpecArgs & { firstFrame?: VideoFrameRef; lastFrame?: VideoFrameRef; references?: VideoFrameRef[] },
): Task {
  const { firstFrame, lastFrame, references, ...rest } = args;
  let specArgs: TaskSpecArgs = rest;
  const toResolve: VideoFrameRef[] = [];
  if (specArgs.videoMode === "omni_ref" && references?.length) {
    toResolve.push(...references);
  } else {
    if (firstFrame) toResolve.push(firstFrame);
    if (lastFrame) toResolve.push(lastFrame);
  }
  if (toResolve.length) {
    const keys = resolveReferences(s, toResolve);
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
  const spec = buildSpec(specArgs, lookup(s));
  if (toResolve.length) spec.input.frames = { firstFrame, lastFrame, references };
  return enqueueTasks(s, [spec])[0]!;
}

// ---------------------------------------------------------------- 画布编译（对应 canvas/run.ts）

const toTaskLike = (t: TaskWithResults): TaskLike => ({
  id: t.id,
  status: t.status,
  results: t.results.map((r) => ({ id: r.id })),
  sig: savedTaskSignature(t) ?? null,
});

export function graphLookups(s: DemoState, known: TaskWithResults[] = []): Lookups {
  return {
    references:new Map(Object.entries(s.productRefs ?? {}).map(([id,rows])=>[id,rows.map(r=>({...r,key:r.url.slice("/api/files/".length)}))])),
    products: new Map(s.data.products.map((p) => [p.id, canvasProduct(p)])),
    templates: new Map(s.data.templates.map((t) => [t.id, t])),
    models: s.data.models,
    tasks: new Map(known.map((t) => [t.id, toTaskLike(t)])),
  };
}

interface CompileJob extends Graph {
  lk: Lookups;
  plan: string[];
  names?: Map<string, string>;
  rowProductId?: string;
}

function nodeLabel(nodes: GraphNode[], nodeId: string): string {
  const kind = nodes.find((n) => n.id === nodeId)?.type;
  return `${NODE_META[kind === "video" || kind === "edit" ? kind : "generate"].label}节点`;
}

export function compileJobs(s: DemoState, jobs: CompileJob[], trustedRefs = false): { specs: TaskSpec[]; ids: Map<string, string> }[] {
  const label = (job: CompileJob, nodeId: string) => job.names?.get(nodeId) ?? nodeLabel(job.nodes, nodeId);
  const resolved = jobs.map((job) => {
    const pending = new Set(job.plan);
    return job.plan.map((nodeId) => {
      const inp = resolveInputs(nodeId, job.nodes, job.edges, job.lk, pending);
      if (inp.problems.length || !inp.model) throw new NodeError(`${label(job, nodeId)}：${inp.problems[0] ?? "无法运行"}`, nodeId);
      return { nodeId, inp, model: inp.model };
    });
  });
  const fixed = resolved.flat().flatMap(({ inp }) => inp.refs.filter((r): r is ImageRef => "kind" in r));
  const keys = resolveReferences(s, fixed, trustedRefs);
  const lk = lookup(s);

  return jobs.map((job, j) => {
    const ids = new Map(job.plan.map((id) => [id, uuid()]));
    const byId = new Map(job.nodes.map((n) => [n.id, n]));
    const specs = resolved[j]!.map(({ nodeId, inp, model }): TaskSpec => {
      const node = byId.get(nodeId);
      const linked = inp.refs.map((r): TaskRefSlot => {
        if ("node" in r) return { task: ids.get(r.node)! };
        if ("task" in r) return { task: r.task };
        if ("reference" in r) return {key:r.key!,referenceId:r.id};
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
          lk,
        );
      } catch (err) {
        if (err instanceof AppError) throw new NodeError(`${label(job, nodeId)}：${err.message}`, nodeId);
        throw err;
      }
      const product: TaskRefSlot[] = (spec.input.referenceImageKeys ?? []).map((key) => ({ key, product: true }));
      const refPlan: TaskRefSlot[] = video ? (linked.length ? linked.slice(0, 1) : product) : [...product, ...linked].slice(0, MAX_REFERENCES);
      return finish(spec, nodeId, inp.sig, refPlan);
    });
    return { specs, ids };

    function finish(spec: TaskSpec, nodeId: string, sig: string | null, refPlan: TaskRefSlot[]): TaskSpec {
      const blocked = refPlan.some((x) => "task" in x);
      return {
        ...spec,
        id: ids.get(nodeId)!,
        status: blocked ? "blocked" : "queued",
        input: {
          ...spec.input,
          productId: job.rowProductId ?? spec.input.productId,
          nodeId,
          refPlan,
          referenceImageKeys: blocked ? [] : refPlan.map((x) => ("key" in x ? x.key : "")),
          sig: blocked ? undefined : (sig ?? undefined),
        },
      };
    }

    /** 编辑节点（对应 canvas/run.ts 的 editSpec） */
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
          lk.models,
        );
      } catch (err) {
        if (err instanceof AppError) throw new NodeError(`${label(job, nodeId)}：${err.message}`, nodeId);
        throw err;
      }
      return finish(spec, nodeId, inp.sig, src ? [src] : []);
    }
  });
}

function enqueueAndRelease(s: DemoState, specs: TaskSpec[], opts: { canvasId?: string; batchId?: string; priority?: number }) {
  const rows = enqueueTasks(s, specs, opts);
  const blocked = rows.filter((t) => t.status === "blocked").map((t) => t.id);
  if (blocked.length) releaseBlocked(s, { ids: blocked });
  const ids = new Set(rows.map((t) => t.id));
  return tasksWhere(s, (t) => ids.has(t.id));
}

export function runCanvas(s: DemoState, canvasId: string, graph: Graph, mode: RunMode, nodeIds: string[], expected?: { ids: string[]; cost: number }) {
  ownCanvas(s, canvasId);
  const { nodes, edges } = graph;
  const meId = s.data.meId;
  const taskIds = new Set(nodes.flatMap((n) => (isGen(n) ? n.data.taskIds : [])));
  const known = tasksWhere(s, (t) => t.userId === meId && taskIds.has(t.id));
  const lk = graphLookups(s, known);

  const { run: plan, skipped } = planRun(nodes, edges, lk, mode, nodeIds);
  if (plan.length === 0) {
    if (skipped.length) {
      const first = resolveInputs(skipped[0]!, nodes, edges, lk).problems[0] ?? "无法运行";
      throw new NodeError(`${nodeLabel(nodes, skipped[0]!)}：${first}`, skipped[0]!);
    }
    throw new AppError("invalid", mode === "changed" ? "所有生成节点都是最新的" : "没有可以运行的生成节点");
  }
  const [{ specs, ids }] = compileJobs(s, [{ nodes, edges, lk, plan }]) as [{ specs: TaskSpec[]; ids: Map<string, string> }];
  if (expected && (JSON.stringify(plan) !== JSON.stringify(expected.ids) || specs.reduce((sum, spec) => sum + spec.cost, 0) !== expected.cost))
    throw new AppError("invalid", "运行范围或费用已变化，请刷新后重新确认");
  const rows = enqueueAndRelease(s, specs, { canvasId });
  return { runs: plan.map((nodeId) => ({ nodeId, taskId: ids.get(nodeId)! })), skipped, tasks: rows };
}

// ---------------------------------------------------------------- 画布

export function ownCanvas(s: DemoState, id: string): Canvas {
  const c = s.data.canvases.find((x) => x.id === id && x.userId === s.data.meId);
  if (!c) throw new AppError("not_found", "画布不存在");
  return c;
}

export function listCanvases(s: DemoState) {
  const meId = s.data.meId;
  const covers = new Map<string, string>();
  const taskCovers = new Map<string, string>();
  const tasks = new Map(s.data.tasks.filter(t => t.userId === meId).map(t => [t.id, t.canvasId]));
  const results = [...s.data.results].sort((a, b) =>
    Number(b.picked) - Number(a.picked) || b.createdAt.getTime() - a.createdAt.getTime() || a.index - b.index
  );
  for (const r of results) {
    if (!tasks.has(r.taskId)) continue;
    const canvasId = tasks.get(r.taskId);
    const url = fileUrl(r.type === "video" ? r.posterKey : r.storageKey);
    if (!url) continue;
    if (!taskCovers.has(r.taskId)) taskCovers.set(r.taskId, url);
    if (canvasId && !covers.has(canvasId)) covers.set(canvasId, url);
  }
  return s.data.canvases
    .filter((c) => c.userId === meId)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, 100)
    .map((c) => ({
      id: c.id,
      name: c.name,
      nodes: c.graph.nodes.length,
      cover: covers.get(c.id) ?? c.graph.nodes.flatMap(n => Array.isArray(n.data.taskIds) ? n.data.taskIds : [])
        .reverse().map(id => taskCovers.get(id)).find(Boolean) ?? null,
      outline: c.graph.nodes.map(n=>n.position),
      tasks: s.data.tasks.filter((t) => t.canvasId === c.id).length,
      workflowVersion: Math.max(0, ...s.data.workflows.filter(w => w.canvasId === c.id).map(w => w.version)) || null,
      updatedAt: c.updatedAt,
    }));
}

export function createCanvas(s: DemoState, name: string, graph: CanvasGraph = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }): Canvas {
  const row: Canvas = { id: uuid(), userId: s.data.meId, name: name.trim(), graph, createdAt: now(), updatedAt: now() };
  s.data.canvases.push(row);
  return row;
}

export function updateCanvas(s: DemoState, id: string, patch: { name?: string; graph?: CanvasGraph }): Date {
  const c = ownCanvas(s, id);
  if (patch.name !== undefined) c.name = patch.name.trim();
  if (patch.graph) c.graph = patch.graph;
  c.updatedAt = now();
  return c.updatedAt;
}

export function deleteCanvas(s: DemoState, id: string) {
  ownCanvas(s, id);
  s.data.canvases = s.data.canvases.filter((c) => c.id !== id);
  // 和外键一致：任务保留（canvasId 置空），工作流保留（来源画布置空）
  for (const t of s.data.tasks) if (t.canvasId === id) t.canvasId = null;
  for (const w of s.data.workflows) if (w.canvasId === id) w.canvasId = null;
}

/** 对应 canvasTaskIds：以任务表为准的每个节点的运行记录。 */
export function canvasTaskIds(s: DemoState, canvasId: string): Map<string, string[]> {
  const meId = s.data.meId;
  const rows = s.data.tasks
    .filter((t) => t.canvasId === canvasId && t.userId === meId)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const byNode = new Map<string, string[]>();
  for (const r of rows) {
    const nodeId = r.input.nodeId;
    if (nodeId) byNode.set(nodeId, [...(byNode.get(nodeId) ?? []), r.id].slice(-MAX_HISTORY));
  }
  return byNode;
}

// ---------------------------------------------------------------- 工作流

export function getWorkflow(s: DemoState, id: string): Workflow {
  const w = s.data.workflows.find((x) => x.id === id);
  if (!w) throw new AppError("not_found", "工作流不存在或已被删除");
  return w;
}

export function listWorkflows(s: DemoState) {
  const meId = s.data.meId;
  const names = new Map(s.data.users.map((u) => [u.id, u.name]));
  return [...s.data.workflows]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .map((w) => {
      const mine = w.userId === meId;
      return {
        id: w.id,
        scope: w.scope ? "group" as const : "canvas" as const,
        name: w.name,
        description: w.description,
        version: w.version,
        author: names.get(w.userId) ?? "",
        mine,
        canvasId: mine ? w.canvasId : null,
        graph: w.graph,
        form: w.form as WorkflowForm,
        updatedAt: w.updatedAt,
      };
    });
}

export function publishWorkflow(s: DemoState, canvasId: string, args: { groupId?: string; name: string; description: string; graph: Graph; form: WorkflowForm }): Workflow {
  ownCanvas(s, canvasId);
  const scoped = workflowScope(args.graph, args.groupId);
  const nodes = stripRuns(scoped.nodes);
  const ids = new Set(nodes.map((n) => n.id));
  const edges = scoped.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  const form: WorkflowForm = {
    outputs: args.form.outputs.map((o) => ({ node: o.node, label: o.label.trim() })),
    fields: args.form.fields.map((f) => ({ node: f.node, key: f.key, label: f.label.trim() })),
  };
  const structural = checkForm({ nodes, edges }, form);
  if (structural.length) throw new AppError("invalid", structural[0]!);
  const refs = nodes.flatMap((n) => (n.type === "image" && n.data.ref ? [n.data.ref as ImageRef] : []));
  if (refs.length) resolveReferences(s, refs);

  const plan = planWorkflow({ nodes, edges }, form, {}, graphLookups(s));
  const problem = plan.problems[0];
  if (problem) {
    if (problem.node) throw new NodeError(problem.message, problem.node);
    throw new AppError("invalid", problem.message);
  }

  const graph: CanvasGraph = { nodes, edges };
  const existing = s.data.workflows.find((w) => w.canvasId === canvasId && (w.scope ?? "") === (args.groupId ?? ""));
  if (existing) {
    Object.assign(existing, { name: args.name.trim(), description: args.description.trim(), graph, form, version: existing.version + 1, updatedAt: now() });
    return existing;
  }
  const row: Workflow = {
    scope: args.groupId ?? "",
    id: uuid(),
    userId: s.data.meId,
    canvasId,
    name: args.name.trim(),
    description: args.description.trim(),
    graph,
    form,
    version: 1,
    createdAt: now(),
    updatedAt: now(),
  };
  s.data.workflows.push(row);
  return row;
}

export function deleteWorkflow(s: DemoState, id: string) {
  const w = getWorkflow(s, id);
  const user = me(s);
  if (w.userId !== user.id && user.role !== "admin") throw new AppError("not_found", "工作流不存在或已被删除");
  s.data.workflows = s.data.workflows.filter((x) => x.id !== id);
  for (const b of s.data.batches) if (b.workflowId === id) b.workflowId = null;
}

export function forkWorkflow(s: DemoState, id: string): Canvas {
  const w = getWorkflow(s, id);
  const meId = s.data.meId;
  const nodes = w.graph.nodes as GraphNode[];
  const remap = new Map<string, string>();
  if (w.userId !== meId) {
    for (const n of nodes) {
      if (n.type !== "image" || n.data.ref?.kind !== "upload" || remap.has(n.data.ref.id)) continue;
      const u = s.data.uploads.find((x) => x.id === n.data.ref!.id);
      if (!u) continue;
      const copy = { ...u, id: uuid(), userId: meId, createdAt: now() };
      s.data.uploads.push(copy);
      remap.set(u.id, copy.id);
    }
  }
  const graphNodes = nodes.map((n): GraphNode => {
    if (n.type !== "image" || n.data.ref?.kind !== "upload" || !remap.has(n.data.ref.id)) return n;
    return { ...n, data: { ref: { ...n.data.ref, id: remap.get(n.data.ref.id)! } } };
  });
  return createCanvas(s, w.name.slice(0, 60), { nodes: graphNodes, edges: w.graph.edges });
}

// ---------------------------------------------------------------- 批量

/** 批量只能选没归档的商品（和服务端一致） */
function assertActiveProducts(s: DemoState, productIds: string[]) {
  for (const id of productIds) {
    const p = s.data.products.find((x) => x.id === id);
    if (!p) throw new AppError("not_found", "有商品不存在或已被删除");
    if (p.archivedAt) throw new AppError("invalid", `商品 ${p.sku} 已归档，恢复后才能用于批量生产`);
  }
}

export function createBatch(
  s: DemoState,
  args: {
    name: string;
    tool: "scene" | "white_bg";
    providerId: string;
    modelId: string;
    productIds: string[];
    templateIds: string[];
    aspectRatio: TaskInput["aspectRatio"];
    countPerItem: number;
    userPrompt?: string;
  },
): Batch {
  const productIds = [...new Set(args.productIds)];
  const templateIds = [...new Set(args.templateIds)];
  const images = productIds.length * templateIds.length * args.countPerItem;
  if (images === 0) throw new AppError("invalid", "请至少选择一个商品和一个模板");
  if (images > MAX_BATCH_IMAGES) throw new AppError("invalid", `单个批次最多 ${MAX_BATCH_IMAGES} 张，当前选择会生成 ${images} 张`);
  assertActiveProducts(s, productIds);
  const lk = lookup(s);
  const specs = productIds.flatMap((productId) =>
    templateIds.map((templateId) =>
      buildSpec(
        {
          tool: args.tool,
          providerId: args.providerId,
          modelId: args.modelId,
          productId,
          templateId,
          userPrompt: args.userPrompt,
          aspectRatio: args.aspectRatio,
          count: args.countPerItem,
        },
        lk,
      ),
    ),
  );
  const batch: Batch = {
    id: uuid(),
    userId: s.data.meId,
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
    workflowId: null,
    workflow: null,
    createdAt: now(),
  };
  enqueueTasks(s, specs, { batchId: batch.id, priority: BATCH_PRIORITY });
  s.data.batches.push(batch);
  return batch;
}

const graphOf = (w: { graph: unknown }) => w.graph as Graph;

export function createWorkflowBatch(s: DemoState, args: { name: string; workflowId: string; productIds: string[]; values: FieldValues }): Batch {
  const wf = getWorkflow(s, args.workflowId);
  const productIds = [...new Set(args.productIds)];
  if (productIds.length === 0) throw new AppError("invalid", "请至少选择一个商品");
  const form = wf.form as WorkflowForm;
  let values: FieldValues;
  try {
    values = cleanValues(form, args.values);
  } catch (err) {
    throw new AppError("invalid", (err as Error).message);
  }
  assertActiveProducts(s, productIds);

  const graph = graphOf(wf);
  const lk = graphLookups(s);
  const plan = planWorkflow(graph, form, values, lk);
  if (plan.problems[0]) throw new AppError("invalid", plan.problems[0].message);
  for(const pid of productIds){
    const problem=planWorkflow(graph,form,values,lk,pid).problems[0];
    if(problem)throw new AppError("invalid", (s.data.products.find(p=>p.id===pid)?.sku ?? pid)+" · "+problem.message);
  }
  const images = (plan.images + plan.videos) * productIds.length;
  if (images > MAX_BATCH_IMAGES) {
    throw new AppError("invalid", `单个批次最多 ${MAX_BATCH_IMAGES} 个结果（含中间步骤），当前选择会生成 ${images} 个`);
  }
  const names = generateNames(graph, form);
  const compiled = compileJobs(
    s,
    productIds.map((productId) => ({ ...instantiate(graph, form, productId, values), lk, plan: plan.run, names, rowProductId: productId })),
    true,
  );
  const snapshot: BatchWorkflow = { id: wf.id, name: wf.name, version: wf.version, graph: wf.graph, form, values };
  const batch: Batch = {
    id: uuid(),
    userId: s.data.meId,
    name: args.name.trim(),
    kind: "workflow",
    tool: null,
    provider: null,
    model: null,
    aspectRatio: null,
    countPerItem: null,
    userPrompt: null,
    productIds,
    templateIds: [],
    workflowId: wf.id,
    workflow: snapshot,
    createdAt: now(),
  };
  enqueueTasks(
    s,
    compiled.flatMap((c) => c.specs),
    { batchId: batch.id, priority: BATCH_PRIORITY },
  );
  s.data.batches.push(batch);
  return batch;
}

export function ownBatch(s: DemoState, id: string): Batch {
  const b = s.data.batches.find((x) => x.id === id && x.userId === s.data.meId);
  if (!b) throw new AppError("not_found", "批次不存在");
  return b;
}

export function listBatches(s: DemoState) {
  const meId = s.data.meId;
  return s.data.batches
    .filter((b) => b.userId === meId)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 50)
    .map((b) => {
      const list = tasksWhere(s, (t) => t.batchId === b.id);
      return {
        ...b,
        cells: b.productIds.length * batchColumns(b).length,
        ...batchStats(b, list),
        credits: list.filter((t) => t.status !== "failed").reduce((n, t) => n + t.cost, 0),
      };
    });
}

export function rerunCell(s: DemoState, batchId: string, productId: string, column: string): Task {
  const batch = ownBatch(s, batchId);
  if(batch.tool==="edit")throw new AppError("invalid","请在精修中重新应用工作流");
  if (!batch.productIds.includes(productId) || !batchColumns(batch).includes(column)) throw new AppError("invalid", "这一格不属于该批次");
  if (batch.kind !== "workflow") {
    const spec = buildSpec(
      {
        tool: batch.tool!,
        providerId: batch.provider!,
        modelId: batch.model!,
        productId,
        templateId: column,
        userPrompt: batch.userPrompt ?? undefined,
        aspectRatio: batch.aspectRatio as TaskInput["aspectRatio"],
        count: batch.countPerItem!,
        seed: 1 + Math.floor(Math.random() * (2 ** 31 - 2)),
      },
      lookup(s),
    );
    return enqueueTasks(s, [spec], { batchId: batch.id, priority: 0 })[0]!;
  }

  const wf = batch.workflow!;
  const graph = graphOf(wf);
  const form = wf.form as WorkflowForm;
  const g = instantiate(graph, form, productId, wf.values);
  const mine = tasksWhere(s, (t) => t.batchId === batch.id && t.input.productId === productId);
  const latest = new Map<string, TaskWithResults>();
  for (const t of mine) {
    const n = t.input.nodeId;
    if (n && (!latest.get(n) || latest.get(n)!.createdAt < t.createdAt)) latest.set(n, t);
  }
  const nodes = g.nodes.map((n): GraphNode => {
    const t = latest.get(n.id);
    return isGen(n) && t ? ({ ...n, data: { ...n.data, taskIds: [t.id] } } as GraphNode) : n;
  });
  const lk = graphLookups(s, [...latest.values()]);
  const { run: plan } = planRun(nodes, g.edges, lk, "nodes", [column]);
  if(!plan.includes(column))throw new AppError("invalid","当前输出缺少输入，请检查商品参考图和上游素材");
  let compiled;
  try {
    compiled = compileJobs(s, [{ nodes, edges: g.edges, lk, plan, names: generateNames(graph, form), rowProductId: productId }], true);
  } catch (err) {
    if (err instanceof NodeError) throw new AppError("invalid", err.message);
    throw err;
  }
  const rows = enqueueAndRelease(s, compiled[0]!.specs, { batchId: batch.id, priority: 0 });
  return rows.find((t) => t.input.nodeId === column)!;
}

export function setPicked(s: DemoState, resultId: string, picked: boolean) {
  const r = s.data.results.find((x) => x.id === resultId);
  const t = r && s.data.tasks.find((x) => x.id === r.taskId);
  if (!r || !t || t.userId !== s.data.meId) throw new AppError("not_found", "结果不存在");
  r.picked = picked;
}

export function autoPickFirst(s: DemoState, batchId: string): number {
  const batch = ownBatch(s, batchId);
  const list = tasksWhere(s, (t) => t.batchId === batchId);
  const pickedCells = new Set(list.filter((t) => t.results.some((r) => r.picked)).flatMap((t) => cellKeyOf(batch, t.input) ?? []));
  let n = 0;
  for (const [key, task] of latestPerCell(batch, list)) {
    if (pickedCells.has(key) || task.status !== "succeeded") continue;
    const first = s.data.results.find((r) => r.id === task.results[0]?.id);
    if (first) {
      first.picked = true;
      n++;
    }
  }
  return n;
}

export interface FileItem {
  id: string;
  storageKey: string;
  folder: string;
  base: string;
  productId: string | null;
}

export function pickedFiles(s: DemoState, batchId: string): { batch: Batch; files: FileItem[] } {
  const batch = ownBatch(s, batchId);
  const tasks = new Map(s.data.tasks.filter((t) => t.batchId === batchId).map((t) => [t.id, t]));
  const sku = new Map(s.data.products.map((p) => [p.id, p.sku]));
  const columns = batchColumns(batch);
  const names = new Map<string, string>();
  if (batch.kind === "workflow") for (const o of batch.workflow?.form.outputs ?? []) names.set(o.node, o.label);
  else for (const t of s.data.templates) if (columns.includes(t.id)) names.set(t.id, t.name);

  const files = s.data.results.flatMap((r) => {
    const t = tasks.get(r.taskId);
    if (!t || !r.picked || !r.storageKey || !t.input.productId) return [];
    const col = batch.tool==="edit"?"retouch":batch.kind === "workflow" ? t.input.nodeId : t.input.templateId;
    if (!col) return [];
    return [{ r, t, col, sku: sku.get(t.input.productId) ?? "未知商品" }];
  });
  files.sort(
    (a, b) =>
      a.sku.localeCompare(b.sku) ||
      columns.indexOf(a.col) - columns.indexOf(b.col) ||
      a.t.createdAt.getTime() - b.t.createdAt.getTime() ||
      a.r.index - b.r.index,
  );
  return {
    batch,
    files: files.map(({ r, t, col, sku }) => ({
      id: r.id,
      storageKey: r.storageKey!,
      folder: sku,
      base: names.get(col) ?? "图片",
      productId: t.input.productId ?? null,
    })),
  };
}

// ---------------------------------------------------------------- 作品库（对应 assets.ts）

export type AssetRow = import("@feiai/core").AssetRow;

function assetRows(s: DemoState): AssetRow[] {
  const tasks = new Map(s.data.tasks.map((t) => [t.id, t]));
  const users = new Map(s.data.users.map((u) => [u.id, u]));
  const products = new Map(s.data.products.map((p) => [p.id, p]));
  const templates = new Map(s.data.templates.map((t) => [t.id, t]));
  return s.data.results.flatMap((r) => {
    const t = tasks.get(r.taskId);
    const u = t && users.get(t.userId);
    if (!t || !u || !r.storageKey || (r.type !== "image" && r.type !== "video" && r.type !== "audio")) return [];
    const p = t.input.productId ? products.get(t.input.productId) : undefined;
    const tpl = t.input.templateId ? templates.get(t.input.templateId) : undefined;
    return [
      {
        id: r.id,
        storageKey: r.storageKey,
        mime: r.mime,
        width: r.width,
        height: r.height,
        type: r.type,
        posterKey: r.posterKey,
        durationMs: r.durationMs,
        picked: r.picked,
        createdAt: r.createdAt,
        taskId: t.id,
        tool: t.tool,
        model: t.model,
        provider: t.provider,
        userPrompt: t.input.userPrompt ?? null,
        aspectRatio: t.input.aspectRatio,
        templateId: tpl?.id ?? null,
        sourceResultId: t.sourceResultId,
        batchId: t.batchId,
        userId: u.id,
        userName: u.name,
        productId: p?.id ?? null,
        sku: p?.sku ?? null,
        productName: p?.name ?? null,
        templateName: tpl?.name ?? null,
      },
    ];
  });
}

const desc = (a: AssetRow, b: AssetRow) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export function listAssets(
  s: DemoState,
  q: { userId?: string; tool?: string; media?: "image" | "video" | "audio" | "all"; q?: string; pickedOnly?: boolean; cursor?: string; limit?: number },
): { items: AssetRow[]; next: string | null } {
  const limit = Math.min(Math.max(q.limit ?? 60, 1), 200);
  const text = q.q?.trim().toLowerCase();
  const media = q.media ?? "image";
  const [cTime, cId] = q.cursor?.split("|") ?? [];
  const cursor = cTime && cId ? { at: new Date(cTime).getTime(), id: cId } : null;
  const rows = assetRows(s)
    .filter(
      (a) =>
        (!q.userId || a.userId === q.userId) &&
        (!q.tool || a.tool === q.tool) &&
        (media === "all" || a.type === media) &&
        (!q.pickedOnly || a.picked) &&
        (!text || !!a.sku?.toLowerCase().includes(text) || !!a.productName?.toLowerCase().includes(text)) &&
        (!cursor || a.createdAt.getTime() < cursor.at || (a.createdAt.getTime() === cursor.at && a.id < cursor.id)),
    )
    .sort(desc);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page, next: rows.length > limit && last ? `${last.createdAt.toISOString()}|${last.id}` : null };
}

export function assetsByIds(s: DemoState, ids: string[]): AssetRow[] {
  const order = new Map(ids.map((id, i) => [id, i]));
  return assetRows(s)
    .filter((a) => order.has(a.id))
    .sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}

// ---------------------------------------------------------------- 排版（对应 layouts.ts）

export function getLayout(s: DemoState, id: string): Layout & { doc: LayoutDoc } {
  const row = s.data.layouts.find((l) => l.id === id);
  if (!row) throw new AppError("not_found", "排版不存在或已被删除");
  return row as Layout & { doc: LayoutDoc };
}

export function canEditLayout(s: DemoState, row: { userId: string }) {
  const u = me(s);
  return row.userId === u.id || u.role === "admin";
}

export function listLayouts(s: DemoState) {
  const names = new Map(s.data.users.map((u) => [u.id, u.name]));
  return [...s.data.layouts]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    .slice(0, 200)
    .map((l) => {
      const doc = l.doc as unknown as LayoutDoc;
      return {
        id: l.id,
        name: l.name,
        width: doc.width,
        height: doc.height,
        layerCount: doc.layers?.length ?? 0,
        author: names.get(l.userId) ?? "",
        canEdit: canEditLayout(s, l),
        updatedAt: l.updatedAt,
      };
    });
}

export function createLayout(s: DemoState, args: { name: string; width: number; height: number }): Layout {
  const row: Layout = {
    id: uuid(),
    userId: s.data.meId,
    name: args.name,
    doc: defaultLayoutDoc(args.width, args.height) as unknown as Layout["doc"],
    sample: {},
    createdAt: now(),
    updatedAt: now(),
  };
  s.data.layouts.push(row);
  return row;
}

export function updateLayout(s: DemoState, id: string, patch: { name?: string; doc?: LayoutDoc; sample?: LayoutSample }): Layout {
  const row = getLayout(s, id);
  if (!canEditLayout(s, row)) throw new AppError("invalid", "只有创建者和管理员可以修改这个排版，可以复制一份再改");
  if (patch.doc) {
    // 上传图片的地址以服务端为准，不信任前端传的值
    const keys = new Map(s.data.uploads.map((u) => [u.id, u.storageKey]));
    for (const l of patch.doc.layers) {
      if (l.type === "image" && l.source.kind === "upload" && !keys.has(l.source.id)) throw new AppError("invalid", "有图片已经不存在，请重新上传");
    }
    (row as Layout).doc = {
      ...patch.doc,
      layers: patch.doc.layers.map((l) =>
        l.type === "image" && l.source.kind === "upload" ? { ...l, source: { ...l.source, url: fileUrl(keys.get(l.source.id))! } } : l,
      ),
    } as unknown as Layout["doc"];
  }
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.sample) row.sample = patch.sample;
  row.updatedAt = now();
  return row;
}

export function duplicateLayout(s: DemoState, id: string): Layout {
  const src = getLayout(s, id);
  const row: Layout = {
    id: uuid(),
    userId: s.data.meId,
    name: `${src.name} 副本`.slice(0, 40),
    doc: structuredClone(src.doc) as unknown as Layout["doc"],
    sample: { ...src.sample },
    createdAt: now(),
    updatedAt: now(),
  };
  s.data.layouts.push(row);
  return row;
}

export function deleteLayout(s: DemoState, id: string) {
  const row = getLayout(s, id);
  if (!canEditLayout(s, row)) throw new AppError("invalid", "只有创建者和管理员可以删除这个排版");
  s.data.layouts = s.data.layouts.filter((l) => l.id !== id);
}

// ---------------------------------------------------------------- 成员与用量（对应 admin.ts）

export const monthStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1);

export function listMembers(s: DemoState) {
  const since = monthStart().getTime();
  const deps = new Map(s.data.departments.map((d) => [d.id, d.name]));
  return [...s.data.users]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      disabled: u.disabled,
      department: u.departmentId ? (deps.get(u.departmentId) ?? null) : null,
      creditBalance: u.creditBalance,
      monthCredits: s.data.tasks
        .filter((t) => t.userId === u.id && t.status !== "failed" && t.createdAt.getTime() >= since)
        .reduce((n, t) => n + t.cost, 0),
      lastLoginAt: u.lastLoginAt,
    }));
}

export function usageOverview(s: DemoState) {
  const since = monthStart();
  const recent = s.data.tasks.filter((t) => t.createdAt >= since);
  const by = new Map<string, { provider: string; model: string; tasks: number; failed: number; credits: number }>();
  for (const t of recent) {
    const k = `${t.provider}\u0000${t.model}`;
    const row = by.get(k) ?? { provider: t.provider, model: t.model, tasks: 0, failed: 0, credits: 0 };
    row.tasks++;
    if (t.status === "failed") row.failed++;
    else row.credits += t.cost;
    by.set(k, row);
  }
  const byModel = [...by.values()].sort((a, b) => b.credits - a.credits);
  const ids = new Set(recent.map((t) => t.id));
  return {
    since,
    credits: byModel.reduce((n, r) => n + r.credits, 0),
    tasks: byModel.reduce((n, r) => n + r.tasks, 0),
    failed: byModel.reduce((n, r) => n + r.failed, 0),
    images: s.data.results.filter((r) => ids.has(r.taskId)).length,
    byModel,
  };
}

/** 后台「模型渠道」里每个模型最近 7 天的任务统计（和 core 的 channelStats 一致）。 */
export function channelStats(s: DemoState, days = 7) {
  const since = new Date(Date.now() - days * 86_400_000);
  const by = new Map<string, { provider: string; model: string; total: number; succeeded: number; failed: number; secs: number[]; errs: Map<string, { code: string | null; message: string; count: number }> }>();
  for (const t of s.data.tasks) {
    if (new Date(t.createdAt) < since) continue;
    const k = `${t.provider}\u0000${t.model}`;
    const row = by.get(k) ?? { provider: t.provider, model: t.model, total: 0, succeeded: 0, failed: 0, secs: [] as number[], errs: new Map() };
    row.total++;
    if (t.status === "succeeded") {
      row.succeeded++;
      if (t.startedAt && t.finishedAt) row.secs.push((new Date(t.finishedAt).getTime() - new Date(t.startedAt).getTime()) / 1000);
    }
    if (t.status === "failed") {
      row.failed++;
      const message = (t.error ?? "").slice(0, 120);
      const e = row.errs.get(`${t.errorCode}\u0000${message}`) ?? { code: t.errorCode, message, count: 0 };
      e.count++;
      row.errs.set(`${t.errorCode}\u0000${message}`, e);
    }
    by.set(k, row);
  }
  return [...by.values()].map(({ secs, errs, ...r }) => ({
    ...r,
    avgSeconds: secs.length ? Math.round((secs.reduce((a, b) => a + b, 0) / secs.length) * 10) / 10 : null,
    errors: [...errs.values()].sort((a, b) => b.count - a.count).slice(0, 3),
  }));
}

/** 演示里生成的「密码」只是示意，演示站没有登录。 */
export function demoPassword(): string {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(14)), (b) => abc[b % abc.length]).join("");
}

export { SAMPLE_PRODUCT };
