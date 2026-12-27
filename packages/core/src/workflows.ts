/**
 * 工作流：从画布发布，团队共享，交给批量生产使用。
 * 发布者（或管理员）可以覆盖更新和删除；批次保存了快照，删除工作流不影响已有批次。
 */
import { and, canvases, desc, eq, getDb, inArray, sql, uploads, users, workflows, type CanvasGraph, type Workflow } from "@feiai/db";
import { createCanvas } from "./canvases";
import type { GraphEdge, GraphNode, ImageRef } from "./canvas/graph";
import { CanvasRunError, graphLookups } from "./canvas/run";
import { checkForm, instantiate, planWorkflow, workflowScope, stripRuns, SAMPLE_PRODUCT, type WorkflowForm } from "./canvas/workflow";
import { AppError, resolveReferences } from "./tasks";

export interface PublishWorkflowArgs {
  groupId?: string;
  name: string;
  description: string;
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  form: WorkflowForm;
}

/** 发布（或覆盖更新）画布对应的工作流。 */
export async function publishWorkflow(userId: string, canvasId: string, args: PublishWorkflowArgs): Promise<Workflow> {
  const db = getDb();
  const [canvas] = await db
    .select({ id: canvases.id })
    .from(canvases)
    .where(and(eq(canvases.id, canvasId), eq(canvases.userId, userId)));
  if (!canvas) throw new AppError("not_found", "画布不存在");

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

  // 上传的参考图按发布者校验；之后其他成员用这个工作流时不再按他们的身份限制
  const refs = nodes.flatMap((n) => (n.type === "image" && n.data.ref ? [n.data.ref as ImageRef] : []));
  if (refs.length) await resolveReferences(userId, refs);

  const lk = await graphLookups([instantiate({ nodes, edges }, form, SAMPLE_PRODUCT, {})]);
  const plan = planWorkflow({ nodes, edges }, form, {}, lk);
  const problem = plan.problems[0];
  if (problem) {
    if (problem.node) throw new CanvasRunError(problem.message, problem.node);
    throw new AppError("invalid", problem.message);
  }

  const graph: CanvasGraph = { nodes, edges };
  const values = { name: args.name.trim(), description: args.description.trim(), graph, form };
  const [row] = await db
    .insert(workflows)
    .values({ ...values, userId, canvasId, scope: args.groupId ?? "" })
    .onConflictDoUpdate({
      target: [workflows.canvasId, workflows.scope],
      set: { ...values, version: sql`${workflows.version} + 1`, updatedAt: new Date() },
    })
    .returning();
  return row!;
}

export interface WorkflowSummary {
  scope: "canvas" | "group";
  id: string;
  name: string;
  description: string;
  version: number;
  author: string;
  mine: boolean;
  /** 只有发布者能看到来源画布 */
  canvasId: string | null;
  graph: CanvasGraph;
  form: WorkflowForm;
  updatedAt: Date;
}

/** 团队里的全部工作流，最近更新的在前。 */
export async function listWorkflows(viewerId: string): Promise<WorkflowSummary[]> {
  const rows = await getDb()
    .select({ w: workflows, author: users.name })
    .from(workflows)
    .innerJoin(users, eq(users.id, workflows.userId))
    .orderBy(desc(workflows.updatedAt))
    .limit(200);
  return rows.map(({ w, author }) => toSummary(w, author, viewerId));
}

function toSummary(w: Workflow, author: string, viewerId: string): WorkflowSummary {
  const mine = w.userId === viewerId;
  return {
    id: w.id,
    scope: w.scope ? "group" : "canvas",
    name: w.name,
    description: w.description,
    version: w.version,
    author,
    mine,
    canvasId: mine ? w.canvasId : null,
    graph: w.graph,
    form: w.form,
    updatedAt: w.updatedAt,
  };
}

export async function getWorkflow(id: string): Promise<Workflow> {
  const [row] = await getDb().select().from(workflows).where(eq(workflows.id, id));
  if (!row) throw new AppError("not_found", "工作流不存在或已被删除");
  return row;
}

/** 画布对应的工作流（画布页面用来显示「更新工作流」）。 */
export async function workflowsForCanvas(userId: string, canvasId: string) {
  return getDb().select().from(workflows).where(and(eq(workflows.canvasId, canvasId), eq(workflows.userId, userId)));
}

export async function workflowForCanvas(userId: string, canvasId: string): Promise<Workflow | null> {
  const [row] = await getDb()
    .select()
    .from(workflows)
    .where(and(eq(workflows.canvasId, canvasId), eq(workflows.userId, userId), eq(workflows.scope, "")));
  return row ?? null;
}

/** 发布者或管理员可以删除。已经用它跑的批次保留快照，不受影响。 */
export async function deleteWorkflow(user: { id: string; role: string }, id: string): Promise<void> {
  const w = await getWorkflow(id);
  if (w.userId !== user.id && user.role !== "admin") throw new AppError("not_found", "工作流不存在或已被删除");
  await getDb().delete(workflows).where(eq(workflows.id, id));
}

/**
 * 复制到自己的画布：可以在别人的流程上修改，再发布成自己的工作流。
 * 上传的参考图只有上传者能用，这里给复制的人各建一条上传记录（共用同一个文件），画布才能直接运行。
 */
export async function forkWorkflow(userId: string, id: string) {
  const w = await getWorkflow(id);
  const nodes = w.graph.nodes as GraphNode[];
  const uploadIds = [...new Set(nodes.flatMap((n) => (n.type === "image" && n.data.ref?.kind === "upload" ? [n.data.ref.id] : [])))];
  const remap = new Map<string, string>();
  if (uploadIds.length && w.userId !== userId) {
    const rows = await getDb().select().from(uploads).where(inArray(uploads.id, uploadIds));
    for (const u of rows) {
      const [copy] = await getDb()
        .insert(uploads)
        .values({ userId, storageKey: u.storageKey, mime: u.mime, width: u.width, height: u.height })
        .returning({ id: uploads.id });
      remap.set(u.id, copy!.id);
    }
  }
  const graphNodes = nodes.map((n): GraphNode => {
    if (n.type !== "image" || n.data.ref?.kind !== "upload" || !remap.has(n.data.ref.id)) return n;
    return { ...n, data: { ref: { ...n.data.ref, id: remap.get(n.data.ref.id)! } } };
  });
  return createCanvas(userId, w.name.slice(0, 60), { nodes: graphNodes, edges: w.graph.edges });
}
