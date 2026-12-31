/**
 * 工作流：把画布保存成可以反复使用的流程，交给批量生产。纯函数，浏览器和服务端共用。
 *
 * 借鉴 InvokeAI 的「工作流 + 表单」：
 * - 画布里的商品节点就是输入：批量时每个选中的商品都会把整张图跑一遍
 * - 输出：哪些生成 / 编辑 / 视频节点的结果进入审核矩阵（每个输出是矩阵的一列）
 * - 可调参数：批量时允许修改的字段（提示词、模板、模型、比例、张数、视频时长），其余保持发布时的样子
 */
import {
  bindSubjects,imageBinding, SAMPLE_PRODUCT,
  MAX_COUNT,
  NODE_META,
  RATIOS,
  VIDEO_DURATIONS,
  defaultData,
  generateOrder,
  isGen,
  isGenKind,
  nodeRatio,
  planRun,
  resolveInputs,
  type GraphEdge,
  type GraphNode,
  type Lookups,
  type NodeKind,
  type Ratio,
} from "./graph";

export type FieldKey = "text" | "templateId" | "prompt" | "modelKey" | "ratio" | "count" | "duration";

/** 每种可调参数属于哪种节点、默认叫什么。kind 为 generate 的字段，视频节点也有。 */
export const FIELD_META: Record<FieldKey, { kind: NodeKind; label: string }> = {
  text: { kind: "prompt", label: "提示词" },
  templateId: { kind: "template", label: "模板" },
  prompt: { kind: "generate", label: "描述" },
  modelKey: { kind: "generate", label: "模型" },
  ratio: { kind: "generate", label: "比例" },
  count: { kind: "generate", label: "张数" },
  duration: { kind: "video", label: "时长" },
};
const FIELD_KEYS = Object.keys(FIELD_META) as FieldKey[];

/** 这个字段能不能用在这种节点上。 */
export function fieldApplies(key: FieldKey, kind: string | undefined): boolean {
  const k = FIELD_META[key]?.kind;
  // 编辑节点的输出尺寸跟着原图走，没有比例
  if (key === "ratio") return kind === "generate" || kind === "video";
  return k === "generate" ? isGenKind(kind) : k === kind;
}

export interface WorkflowField {
  node: string;
  key: FieldKey;
  label: string;
}
export interface WorkflowOutput {
  node: string;
  label: string;
}
export interface WorkflowForm {
  fields: WorkflowField[];
  outputs: WorkflowOutput[];
}
/** 批量时填的参数值，key 为 fieldId(field)。 */
export type FieldValues = Record<string, string | number>;

export const MAX_OUTPUTS = 8;
export const MAX_FIELDS = 12;

export const fieldId = (f: { node: string; key: FieldKey }) => `${f.node}.${f.key}`;

type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };

export function workflowScope(graph: Graph, groupId?: string) {
  if (!groupId) return graph;
  const ids = new Set(graph.nodes.filter(n => n.groupId === groupId).map(n => n.id));
  const parents = new Map<string, string[]>();
  for (const e of graph.edges) parents.set(e.target, [...(parents.get(e.target) ?? []), e.source]);
  for (const id of ids) for (const parent of parents.get(id) ?? []) ids.add(parent);
  return {
    nodes: graph.nodes.filter(n => ids.has(n.id)),
    edges: graph.edges.filter(e => ids.has(e.source) && ids.has(e.target)),
  };
}

/** 去掉运行记录（任务、翻页、选中的图）。工作流只保存图本身。 */
export function stripRuns(nodes: GraphNode[]): GraphNode[] {
  return nodes.map((n): GraphNode => {
    if (n.type === "image" && n.data.derived) return { ...n, data: { ref: n.data.ref } };
    if (n.type === "generate") return { ...n, data: { ...defaultData("generate"), ...n.data, taskIds: [], cursor: undefined, selected: undefined } };
    if (n.type === "edit") return { ...n, data: { ...defaultData("edit"), ...n.data, taskIds: [], cursor: undefined, selected: undefined } };
    if (n.type === "video") return { ...n, data: { ...defaultData("video"), ...n.data, taskIds: [], cursor: undefined, selected: undefined } };
    return n;
  });
}

/** 生成 / 视频节点按执行顺序编号，用来在提示里称呼它们。 */
export function generateNames(graph: Graph, form?: WorkflowForm): Map<string, string> {
  const names = new Map<string, string>();
  const kind = new Map(graph.nodes.map((n) => [n.id, n.type]));
  generateOrder(graph.nodes, graph.edges).forEach((id, i) => {
    const k = kind.get(id);
    names.set(id, `${NODE_META[k === "video" || k === "edit" ? k : "generate"].label} ${i + 1}`);
  });
  for (const o of form?.outputs ?? []) names.set(o.node, o.label);
  return names;
}

/** 默认的输出：连到导出节点的生成节点；没有导出节点时，取没有下游生成节点的那些。 */
export function defaultOutputs(graph: Graph): string[] {
  const kind = new Map(graph.nodes.map((n) => [n.id, n.type]));
  const order = generateOrder(graph.nodes, graph.edges);
  const exported = new Set(graph.edges.filter((e) => kind.get(e.target) === "export" && isGenKind(kind.get(e.source))).map((e) => e.source));
  if (exported.size) return order.filter((id) => exported.has(id));
  const feeds = new Set(graph.edges.filter((e) => isGenKind(kind.get(e.target)) && isGenKind(kind.get(e.source))).map((e) => e.source));
  return order.filter((id) => !feeds.has(id));
}

/** 画布里可以开放给批量时修改的字段。 */
export function exposableFields(graph: Graph): { node: string; key: FieldKey }[] {
  const order = new Map(generateOrder(graph.nodes, graph.edges).map((id, i) => [id, i]));
  const rank = (n: GraphNode) => (isGen(n) ? 10 + (order.get(n.id) ?? 0) : n.type === "template" ? 0 : n.type === "prompt" ? 1 : 99);
  return [...graph.nodes]
    .filter((n) => n.type === "template" || n.type === "prompt" || isGen(n))
    .sort((a, b) => rank(a) - rank(b) || a.position.y - b.position.y)
    // 视频节点一次最多 2 条，「张数」不开放
    .flatMap((n) => FIELD_KEYS.filter((k) => fieldApplies(k, n.type) && !(n.type === "video" && k === "count")).map((key) => ({ node: n.id, key })));
}

/** 工作流结构本身的问题（和商品、参数值无关）。为空表示可以发布。 */
export function checkForm(graph: Graph, form: WorkflowForm): string[] {
  const problems: string[] = [];
  if (graph.nodes.some((n) => n.type === "audio" || n.type === "movie")) {
    problems.push("工作流暂不支持音频和成片节点。请将图片或视频制作步骤单独编组，再发布该分组。");
  }
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  if (!graph.nodes.some((n) => n.type === "product")) problems.push("至少要有一个商品节点：批量时它会换成选中的每个商品");
  if (form.outputs.length === 0) problems.push("至少选一个输出：它的结果会进入审核矩阵");
  if (form.outputs.length > MAX_OUTPUTS) problems.push(`输出最多 ${MAX_OUTPUTS} 个`);
  if (form.fields.length > MAX_FIELDS) problems.push(`可调参数最多 ${MAX_FIELDS} 个`);
  const outs = new Set<string>();
  for (const o of form.outputs) {
    if (!isGen(byId.get(o.node))) problems.push("输出必须是生成、编辑或视频节点");
    if (outs.has(o.node)) problems.push("同一个节点不能重复作为输出");
    if (!o.label.trim()) problems.push("每个输出都要有名称");
    outs.add(o.node);
  }
  const labels = form.outputs.map((o) => o.label.trim());
  if (new Set(labels).size !== labels.length) problems.push("输出的名称不能重复");
  const seen = new Set<string>();
  for (const f of form.fields) {
    const n = byId.get(f.node);
    if (!n) problems.push("可调参数对应的节点不存在");
    else if (!fieldApplies(f.key, n.type)) problems.push(`「${f.label}」不能用在${n.type === "product" ? "商品" : "这个"}节点上`);
    if (!f.label.trim()) problems.push("每个可调参数都要有名称");
    if (seen.has(fieldId(f))) problems.push("同一个参数不能开放两次");
    seen.add(fieldId(f));
  }
  return [...new Set(problems)];
}

/** 当前图里这个参数的值（作为批量表单的默认值）。 */
export function fieldDefault(graph: Graph, f: { node: string; key: FieldKey }): string | number | undefined {
  const n = graph.nodes.find((x) => x.id === f.node);
  if (!n) return undefined;
  if (n.type === "prompt" && f.key === "text") return n.data.text;
  if (n.type === "template" && f.key === "templateId") return n.data.templateId;
  if (isGen(n)) {
    if (f.key === "prompt") return n.data.prompt ?? "";
    if (f.key === "modelKey") return n.data.modelKey;
    if (f.key === "ratio" && n.type !== "edit") return n.data.ratio;
    if (f.key === "count") return n.data.count;
    if (f.key === "duration" && n.type === "video") return n.data.duration;
  }
  return undefined;
}

/** 校验参数值的类型和范围，返回只包含已开放字段的干净值。值不合法时抛出说明。 */
export function cleanValues(form: WorkflowForm, raw: FieldValues): FieldValues {
  const out: FieldValues = {};
  for (const f of form.fields) {
    const id = fieldId(f);
    const v = raw[id];
    if (v === undefined) continue;
    const bad = () => new Error(`「${f.label}」的值不对`);
    switch (f.key) {
      case "text":
      case "prompt":
        if (typeof v !== "string" || v.length > 2000) throw bad();
        out[id] = v;
        break;
      case "templateId":
      case "modelKey":
        if (typeof v !== "string" || v.length > 200) throw bad();
        out[id] = v;
        break;
      case "ratio":
        if (!RATIOS.includes(v as Ratio)) throw bad();
        out[id] = v;
        break;
      case "count":
        if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > MAX_COUNT) throw bad();
        out[id] = v;
        break;
      case "duration":
        if (!(VIDEO_DURATIONS as readonly unknown[]).includes(v)) throw bad();
        out[id] = v;
        break;
    }
  }
  return out;
}

/** 某个商品的一次运行：商品节点换成这个商品，套用参数值，去掉运行记录。 */
export function instantiate(graph: Graph, form: WorkflowForm, productId: string, values: FieldValues): Graph {
  const set = new Map(form.fields.flatMap((f) => (values[fieldId(f)] !== undefined ? [[fieldId(f), values[fieldId(f)]!] as const] : [])));
  const nodes = stripRuns(graph.nodes).map((n): GraphNode => {
    const v = (key: FieldKey) => set.get(`${n.id}.${key}`);
    switch (n.type) {
      case "image": {
        const binding = imageBinding(n,graph.edges);
        return binding ? {...n,data:{binding}} : n;
      }
      case "product":
        return { ...n, data: { productId } };
      case "prompt":
        return v("text") !== undefined ? { ...n, data: { text: String(v("text")) } } : n;
      case "template":
        return v("templateId") !== undefined ? { ...n, data: { templateId: String(v("templateId")) || undefined } } : n;
      case "generate":
      case "edit":
      case "video": {
        const d = { ...n.data };
        if (v("prompt") !== undefined) d.prompt = String(v("prompt"));
        if (v("modelKey") !== undefined) d.modelKey = String(v("modelKey"));
        if (v("ratio") !== undefined) (d as { ratio: Ratio }).ratio = v("ratio") as Ratio;
        if (v("count") !== undefined) d.count = Number(v("count"));
        if (n.type === "video" && v("duration") !== undefined) (d as typeof n.data).duration = Number(v("duration"));
        return { ...n, data: d } as GraphNode;
      }
      default:
        return n;
    }
  });
  return { nodes, edges: bindSubjects(graph.nodes,graph.edges) };
}

/** 估算和检查用的占位商品：resolveInputs 只看有没有选商品，不查商品本身。 */
export { SAMPLE_PRODUCT };

export interface WorkflowPlan extends Graph {
  /** 每个商品要跑的生成节点，按拓扑顺序 */
  run: string[];
  /** 每个商品的预计消耗 */
  cost: number;
  /** 每个商品生成的图片数（含中间步骤） */
  images: number;
  /** 每个商品生成的视频数 */
  videos: number;
  /** 每个输出节点的比例和张数；视频输出带时长 */
  outputs: Map<string, { ratio: Ratio; count: number; model?: string; duration?: number }>;
  /** 不能运行的原因，带上节点名 */
  problems: { node?: string; message: string }[];
}

/**
 * 一个商品跑这个工作流的计划：整张图全部运行。
 * 有节点缺输入时不跳过（批量里缺一步结果就不完整），而是作为问题返回。
 */
export function planWorkflow(graph: Graph, form: WorkflowForm, values: FieldValues, lk: Lookups, productId = SAMPLE_PRODUCT): WorkflowPlan {
  const g = instantiate(graph, form, productId, values);
  if (productId === SAMPLE_PRODUCT) lk = {...lk,structural:true};
  const names = generateNames(graph, form);
  const problems: WorkflowPlan["problems"] = checkForm(graph, form).map((message) => ({ message }));
  const { run, skipped } = planRun(g.nodes, g.edges, lk, "all");
  const pending = new Set(run);
  for (const id of skipped) {
    const p = resolveInputs(id, g.nodes, g.edges, lk, pending).problems[0] ?? "上游节点缺少输入";
    problems.push({ node: id, message: `${names.get(id) ?? "生成节点"}：${p}` });
  }
  let cost = 0;
  let images = 0;
  let videos = 0;
  const outputs: WorkflowPlan["outputs"] = new Map();
  const outIds = new Set(form.outputs.map((o) => o.node));
  for (const id of run) {
    const inp = resolveInputs(id, g.nodes, g.edges, lk, pending);
    const n = g.nodes.find((x) => x.id === id);
    const count = inp.count;
    cost += inp.cost;
    if (n?.type === "video") videos += count;
    else images += count;
    if (outIds.has(id) && isGen(n))
      outputs.set(id, {
        ratio: nodeRatio(id, g.nodes, g.edges),
        count,
        model: inp.model ? `${inp.model.providerId}::${inp.model.id}` : undefined,
        duration: n.type === "video" ? n.data.duration : undefined,
      });
  }
  return { ...g, run, cost, images, videos, outputs, problems };
}

// ---------- 发布面板用 ----------

/**
 * 图的「内容指纹」：只看节点类型、数据和连线，不看位置和运行记录。
 * 用来判断画布在发布之后有没有改动（挪动节点不算）。
 */
export function graphKey(graph: Graph): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .filter(([k, x]) => x !== undefined && k !== "url")
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, canon(x)]),
          )
        : v;
  const nodes = stripRuns(graph.nodes)
    .map((n) => {
      const { taskIds: _t, cursor: _c, selected: _s, ...data } = n.data as Record<string, unknown>;
      return [n.id, n.type, canon(data)];
    })
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const edges = graph.edges
    .map((e) => [e.source, e.sourceHandle ?? "", e.target, e.targetHandle ?? "", e.purpose ?? "",e.subjectId ?? ""])
    .sort((a, b) => a.join("|").localeCompare(b.join("|")));
  return JSON.stringify([nodes, edges]);
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** 输出的默认名称：连着的模板名，其次节点里的描述，最后「生成 N」。 */
export function suggestOutputLabel(graph: Graph, nodeId: string, templateName: (id: string) => string | undefined): string {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const e of graph.edges) {
    if (e.target !== nodeId || e.targetHandle !== "template") continue;
    const src = byId.get(e.source);
    const name = src?.type === "template" && src.data.templateId ? templateName(src.data.templateId) : undefined;
    if (name) return short(name, 20);
  }
  const self = byId.get(nodeId);
  const prompt = isGen(self) ? self.data.prompt?.trim() : "";
  if (prompt) return short(prompt.replace(/[，,。.\s]+.*$/, ""), 12) || short(prompt, 12);
  return generateNames(graph).get(nodeId) ?? "输出";
}

/** 可调参数的默认名称：只有一个生成节点时直接叫「比例」，多个时带上节点名。 */
export function suggestFieldLabel(graph: Graph, form: WorkflowForm, f: { node: string; key: FieldKey }): string {
  const base = FIELD_META[f.key].label;
  if (!isGenKind(FIELD_META[f.key].kind)) {
    const same = graph.nodes.filter((n) => n.type === FIELD_META[f.key].kind).length;
    if (same <= 1) return base;
    const n = graph.nodes.find((x) => x.id === f.node);
    const hint = n?.type === "prompt" ? short(n.data.text.trim(), 6) : "";
    return short(hint ? `${base}（${hint}）` : `${base} ${graph.nodes.filter((x) => x.type === n?.type).indexOf(n!) + 1}`, 20);
  }
  if (graph.nodes.filter(isGen).length <= 1) return base;
  return short(`${generateNames(graph, form).get(f.node) ?? "生成"} · ${base}`, 20);
}

/** 打开发布面板时的表单：已经发布过就沿用（去掉已删除的节点），否则用默认输出。 */
export function initialForm(graph: Graph, published: WorkflowForm | null, templateName: (id: string) => string | undefined): WorkflowForm {
  const ids = new Set(graph.nodes.map((n) => n.id));
  if (published) {
    const outputs = published.outputs.filter((o) => ids.has(o.node));
    return {
      outputs: outputs.length ? outputs : defaultOutputs(graph).map((node) => ({ node, label: suggestOutputLabel(graph, node, templateName) })),
      fields: published.fields.filter((f) => ids.has(f.node)),
    };
  }
  const outputs: WorkflowOutput[] = [];
  for (const node of defaultOutputs(graph).slice(0, MAX_OUTPUTS)) {
    let label = suggestOutputLabel(graph, node, templateName);
    // 名称不能重复
    for (let i = 2; outputs.some((o) => o.label === label); i++) label = `${short(label, 17)} ${i}`;
    outputs.push({ node, label });
  }
  return { outputs, fields: [] };
}
