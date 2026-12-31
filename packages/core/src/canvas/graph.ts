/**
 * 画布的图计算：纯函数，不依赖数据库、Node 或 React。
 * 浏览器（编辑器显示、预估消耗、判断哪些节点需要重跑）和服务端（把画布编译成任务）共用这一份，
 * 保证两边算出来的输入、签名和运行计划完全一致。
 *
 * 端口类型：product（商品）、template（模板）、text（提示词）、image（图片）、video（视频）。
 * 只有同类型端口可以相连；生成节点输出 image，可以接到下一个生成节点作为参考图，也可以接到视频节点当首帧。
 * 视频节点（图生视频）和生成节点共用运行记录、签名、上游等待这一套，只是工具、端口和参数不同。
 * 编辑节点（扩图、高清放大、指令编辑、去文字、抠图）也一样：连一张图进来，输出编辑后的图。
 * 需要涂抹蒙版的消除、局部重绘只在图片编辑页里做。
 *
 * 借鉴 ComfyUI 的执行缓存：每次运行记录一个输入签名，「运行全部」只重跑签名变了的节点和它们的下游。
 */
import type { AudioData,MovieData } from "./movie";
export * from "./movie";
import type { Task } from "@feiai/db";
import { buildPrompt } from "../prompt";
import { fileUrl } from "../shared";
import { EDIT_META, editSigExtra, expandIsEmpty, expandedSize, nearestRatio, type Expand } from "../edit/ops";

export type Ratio = "1:1" | "3:4" | "9:16" | "16:9";
export const RATIOS: Ratio[] = ["1:1", "3:4", "9:16", "16:9"];
export type PortType = "product" | "template" | "text" | "image" | "video" | "audio";
export type Tool = "scene" | "white_bg" | "free" | "edit" | "video";

/** 已经有图的参考：作品库里的结果，或者上传的图。 */
export type ImageRef = { kind: "result" | "upload"; id: string; url?: string };
/**
 * 生成节点的一个参考图位置。
 * - ImageRef：已经确定的图
 * - node：同一次提交里要先跑的上游生成节点
 * - task：上游节点正在跑的任务（排队、生成中或等待它自己的上游）
 */
export type RefSlot = ImageRef | { reference: true; id:string; key?: string } | { node: string } | { task: string };

export type ProductNodeData = { productId?: string };
export type TemplateNodeData = { templateId?: string };
export type PromptNodeData = { text: string };
export type ReferenceBinding = { angle: string; productId?: string; id?: string };
export type ImageNodeData = { binding?: ReferenceBinding; ref?: ImageRef; derived?: { node: string; result?: string } };
/** 会产生任务的节点共有的运行记录。 */
export type RunData = {
  skill?: { name: string; prompt: string };
  /** 节点自带的提示词；连进来的提示词节点会拼在后面 */
  prompt?: string;
  modelKey?: string;
  count: number;
  /** 这个节点每次运行产生的任务，最新的在最后（最多保留 MAX_HISTORY 次） */
  taskIds: string[];
  /** 正在查看第几次运行，默认最新一次 */
  cursor?: number;
  /** 选中的输出图（传给下游），默认当前那次运行的第一张 */
  selected?: string;
};
export type GenerateNodeData = RunData & { ratio: Ratio };
/** 视频节点：首帧是连进来的那张图（没有时用商品图），模板是镜头模板。 */
export type VideoNodeData = GenerateNodeData & {
  /** 秒 */
  duration: number;
  audio?: boolean;
};
/** 画布里能用的编辑操作（不需要涂抹蒙版的那些） */
export type CanvasEditOp = "outpaint" | "upscale" | "instruct" | "remove_text" | "cutout";
export const CANVAS_EDIT_OPS: CanvasEditOp[] = ["outpaint", "upscale", "instruct", "remove_text", "cutout"];
/** 编辑节点：输入一张图（连进来的图片或上游节点的输出），按操作输出编辑后的图。 */
export type EditNodeData = RunData & {
  op: CanvasEditOp;
  /** 扩图：四边各扩出原图宽 / 高的多少（0–1） */
  expand?: Expand;
  /** 高清放大倍数 */
  scale?: number;
};
export type ExportNodeData = Record<string, never>;

export interface NodeDataMap {
  product: ProductNodeData;
  template: TemplateNodeData;
  prompt: PromptNodeData;
  audio: AudioData;
  movie: MovieData;
  media: {id:string;source?:string;node?:string};
  image: ImageNodeData;
  generate: GenerateNodeData;
  edit: EditNodeData;
  video: VideoNodeData;
  export: ExportNodeData;
}
export type NodeKind = keyof NodeDataMap;
export const NODE_KINDS: NodeKind[] = ["product", "template", "prompt", "image", "generate", "edit", "video", "audio", "movie", "export"];
/** 会产生任务的节点：生成（图片）、编辑和视频。 */
export type GenKind = "generate" | "edit" | "video";
export const isGenKind = (kind: string | undefined): kind is GenKind => kind === "generate" || kind === "edit" || kind === "video";
/** 输出图片的节点（可以当下游的参考图、首帧或编辑原图）。 */
export const outputsImage = (kind: string | undefined): kind is "generate" | "edit" => kind === "generate" || kind === "edit";

export type GroupInfo = { section?: string; groupId?: string; groupColor?: string };
type NodeOf<K extends NodeKind> = GroupInfo & { label?:string; id: string; type: K; position: { x: number; y: number }; data: NodeDataMap[K] };
export type GraphNode = { [K in NodeKind]: NodeOf<K> }[NodeKind];
export type GenNode = NodeOf<"generate"> | NodeOf<"edit"> | NodeOf<"video">;
export const isGen = (n: GraphNode | undefined): n is GenNode => isGenKind(n?.type);
export interface GraphEdge {
  subjectId?:string;
  purpose?: "商品主体" | "风格" | "构图" | "场景";
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

/** 图计算只需要任务的这几个字段。 */
export interface TaskLike {
  id: string;
  status: string;
  results: { id: string; url?: string }[];
  /** 这次运行的输入签名 */
  sig?: string | null;
}
export interface ModelLike {
  providerId: string;
  id: string;
  tools: string[];
  creditsPerImage: number;
  supportsReference: boolean;
  /** 勾了「图片编辑」的模型能做的操作 */
  editOps?: string[];
}
export function canvasProduct(p: { name: string; sellingPoints: string[]; cutoutImageKey: string | null; originalImageKey: string | null }) {
  return {
    name: p.name,
    sellingPoints: p.sellingPoints,
    imageUrl: fileUrl(p.cutoutImageKey ?? p.originalImageKey),
    originalUrl: fileUrl(p.originalImageKey),
  };
}

export type AngleRef = { angle: string; id: string; url?: string; key?: string };
export const SAMPLE_PRODUCT = "00000000-0000-4000-8000-000000000000";

export function imageBinding(n: GraphNode, edges: GraphEdge[]): ReferenceBinding | undefined {
  if (n.type !== "image") return;
  if (n.data.binding) return n.data.binding;
  const legacy = /^(正面|侧面|45°|俯视|特写)参考图$/.exec(n.label ?? "");
  if (legacy && edges.some(e => e.source === n.id && e.purpose === "商品主体")) return {angle:legacy[1]!};
}

export function matchAngle(binding: ReferenceBinding, productId:string | undefined, refs?: Map<string, AngleRef[]>) {
  const rows = productId && refs?.get(productId);
  if (!rows) return;
  return rows.find(r => r.angle === binding.angle &&
    (!binding.id || binding.productId !== productId || r.id === binding.id));
}

export function bindSubjects(nodes: GraphNode[],edges:GraphEdge[]) {
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const products=new Map<string,string>();
  for(const e of edges){
    const source=byId.get(e.source);
    if(portOf(e.targetHandle)==="product"&&source?.type==="product"&&source.data.productId)products.set(e.target,source.data.productId);
  }
  return edges.map(e=>e.purpose==="商品主体"&&!e.subjectId&&byId.get(e.source)?.type==="image"&&!imageBinding(byId.get(e.source)!,edges)
    ? {...e,subjectId:products.get(e.target)} : e);
}

export interface Lookups {
  structural?: boolean;
  references?: Map<string, AngleRef[]>;
  products?: Map<string, ReturnType<typeof canvasProduct>>;
  templates: Map<string, { tool: string; prompt?: string }>;
  models: ModelLike[];
  tasks: Map<string, TaskLike>;
}

export const MAX_HISTORY = 20;
export const MAX_REFS = 4;
export const MAX_COUNT = 4;
export const MAX_VIDEO_COUNT = 2;
export const VIDEO_DURATIONS = [5, 10] as const;

export const NODE_META: Record<NodeKind, { label: string; hint: string }> = {
  product: { label: "商品", hint: "从商品库选一个 SKU，提供商品图和卖点" },
  template: { label: "模板", hint: "场景或白底模板，决定画面风格" },
  prompt: { label: "提示词", hint: "可以复用的描述，能连到多个生成节点" },
  audio:{label:"音频创作",hint:"配音、配乐、音效与音色设计"},
  movie:{label:"成片",hint:"编排商品镜头、声音和字幕"},
  media:{label:"影音素材",hint:"从资产中心引用视频或音频"},
  image: { label: "图片", hint: "上传参考图，或从作品库选" },
  generate: { label: "生成", hint: "按连进来的商品、模板、提示词和参考图出图" },
  edit: { label: "编辑", hint: "对连进来的一张图扩图、高清放大、改图、去文字或抠图" },
  video: { label: "视频", hint: "图生视频：连一张图当首帧，再连镜头模板或写画面里的运动" },
  export: { label: "导出", hint: "把连进来的图按平台尺寸打包下载" },
};

/** 每种节点的输入端口和输出端口。 */
export const NODE_PORTS: Record<NodeKind, { inputs: PortType[]; output?: PortType }> = {
  product: { inputs: [], output: "product" },
  template: { inputs: [], output: "template" },
  prompt: { inputs: [], output: "text" },
  audio:{inputs:[],output:"audio"},
  movie:{inputs:["image","video","audio"]},
  media: {inputs:[]},
  image: { inputs: [], output: "image" },
  generate: { inputs: ["product", "template", "text", "image"], output: "image" },
  edit: { inputs: ["text", "image"], output: "image" },
  video: { inputs: ["product", "template", "text", "image"], output: "video" },
  export: { inputs: ["image", "video"] },
};

export function defaultData<K extends NodeKind>(kind: K): NodeDataMap[K] {
  const data: { [P in NodeKind]: NodeDataMap[P] } = {
    product: {},
    template: {},
    prompt: { text: "" },
    media:{id:""},
    audio:{versions:[],role:"配音",text:"",name:"",offset:0,length:5,speed:1,gain:1,fade:0,loop:false},
    movie:{clips:[],versions:[],native:false,duck:true,captions:true,linked:true,font:"黑体",size:31,keyword:""},
    image: {},
    generate: { prompt: "", ratio: "1:1", count: 2, taskIds: [] },
    edit: { op: "upscale", prompt: "", count: 1, scale: 2, taskIds: [] },
    video: { prompt: "", ratio: "3:4", count: 1, duration: 5, audio: false, taskIds: [] },
    export: {},
  };
  return structuredClone(data[kind]);
}

/** 端口 id 就是端口类型。 */
export function portOf(handle: string | null | undefined): PortType | null {
  return handle === "product" || handle === "template" || handle === "text" || handle === "image" || handle === "video" || handle === "audio" ? handle : null;
}

/** 端口能不能连多条线：text、image、video 可以多条，商品、模板新连线会替换旧的；视频的首帧、编辑的原图只要一张图。 */
export function isMultiInput(port: PortType, kind?: NodeKind) {
  if ((kind === "video" || kind === "edit") && port === "image") return false;
  return port === "text" || port === "image" || port === "video" || port === "audio";
}

/** 新连线 source → target 是否会形成环。 */
export function wouldCycle(edges: GraphEdge[], source: string, target: string): boolean {
  if (source === target) return true;
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
  const stack = [target];
  const seen = new Set<string>();
  while (stack.length) {
    const n = stack.pop()!;
    if (n === source) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...(out.get(n) ?? []));
  }
  return false;
}

export function isActive(t: TaskLike | undefined) {
  return t?.status === "queued" || t?.status === "running" || t?.status === "blocked";
}

export function currentTask(data: RunData, tasks: Map<string, TaskLike>): TaskLike | undefined {
  if (data.taskIds.length === 0) return undefined;
  const i = Math.min(Math.max(data.cursor ?? data.taskIds.length - 1, 0), data.taskIds.length - 1);
  return tasks.get(data.taskIds[i]!);
}

/** 生成节点传给下游的图：用户选中的，否则当前那次运行的第一张。 */
export function outputOf(data: RunData, tasks: Map<string, TaskLike>) {
  const t = currentTask(data, tasks);
  if (!t || t.status !== "succeeded") return undefined;
  return t.results.find((r) => r.id === data.selected) ?? t.results[0];
}

export interface ResolvedInputs {
  tool: Tool;
  productId?: string;
  templateId?: string;
  text: string;
  /** 连进来的、有内容的提示词节点数 */
  linkedTexts: number;
  /** 按连线顺序（源节点从上到下）排列的参考图 */
  refs: RefSlot[];
  model?: ModelLike;
  /** 实际生成的张数（编辑里扩图以外的操作一次只出一张） */
  count: number;
  cost: number;
  /** 输入签名；有还没出图的上游时为 null */
  sig: string | null;
  /** 为什么现在不能运行；为空表示可以运行 */
  problems: string[];
}

export function byPosition(nodes: Map<string, GraphNode>) {
  return (a: GraphEdge, b: GraphEdge) =>
    (nodes.get(a.source)?.position.y ?? 0) - (nodes.get(b.source)?.position.y ?? 0) ||
    (nodes.get(a.source)?.position.x ?? 0) - (nodes.get(b.source)?.position.x ?? 0);
}

const modelKey = (m: ModelLike) => `${m.providerId}::${m.id}`;

/**
 * 计算一个生成节点的输入、模型、预计消耗和签名。
 * pending：同一次提交里会先跑的生成节点，它们的输出用 { node } 占位。
 */
export function resolveInputs(
  nodeId: string,
  nodes: GraphNode[],
  edges: GraphEdge[],
  lk: Lookups,
  pending: ReadonlySet<string> = new Set(),
): ResolvedInputs {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const self = byId.get(nodeId);
  const video = self?.type === "video";
  const edit = self?.type === "edit" ? self.data : undefined;
  const data: RunData = isGen(self) ? self.data : defaultData("generate");
  const incoming = edges.filter((e) => e.target === nodeId).sort(byPosition(byId));
  const problems: string[] = [];

  const linkedProduct = incoming.filter(e => portOf(e.targetHandle) === "product").map(e => byId.get(e.source)).find(n => n?.type === "product");
  let productId = linkedProduct?.data.productId;
  let templateId: string | undefined;
  let productLinked = false;
  let templateLinked = false;
  const texts: string[] = [];
  if (data.skill) texts.push(data.skill.prompt);
  if (data.prompt?.trim()) texts.push(data.prompt.trim());
  let linkedTexts = 0;
  const refs: RefSlot[] = [];
  let unresolved = false;

  for (const e of incoming) {
    const src = byId.get(e.source);
    if (!src) continue;
    const port = portOf(e.targetHandle);
    if (port === "product" && src.type === "product") {
      productLinked = true;
      productId = src.data.productId;
    } else if (port === "template" && src.type === "template") {
      templateLinked = true;
      templateId = src.data.templateId;
    } else if (port === "text" && src.type === "prompt") {
      if (src.data.text.trim()) {
        texts.push(src.data.text.trim());
        linkedTexts++;
      }
    } else if (port === "image" && src.type === "image") {
      const binding = imageBinding(src,edges);
      if (binding) {
        const r = matchAngle(binding,productId,lk.references);
        if (productId === SAMPLE_PRODUCT && lk.structural) refs.push({reference:true,id:src.id});
        else if (r) refs.push({reference:true,id:r.id,key:r.key});
        else problems.push("请为当前商品补充" + binding.angle + "参考图，或移除此连线");
      } else if (e.purpose==="商品主体" && productId && e.subjectId!==productId && !lk.structural) {
        problems.push("商品已更换，请重新选择商品主体图或移除引用");
      } else if (src.data.ref) refs.push(src.data.ref);
      else problems.push("有图片节点还没有选图");
    } else if (port === "image" && outputsImage(src.type) && isGen(src)) {
      // 只接图片输出（生成、编辑节点），视频不能再当参考图
      if (pending.has(src.id)) {
        refs.push({ node: src.id });
        unresolved = true;
        continue;
      }
      const out = outputOf(src.data, lk.tasks);
      const cur = currentTask(src.data, lk.tasks);
      if (out) refs.push({ kind: "result", id: out.id, url: out.url });
      else if (cur && isActive(cur)) {
        refs.push({ task: cur.id });
        unresolved = true;
      } else problems.push("上游生成节点还没有出图");
    }
  }

  if (!video && !edit) {
    incoming.filter(e => e.targetHandle === "image").forEach((edge, i) => {
      if (edge.purpose) texts.push(`参考图${i + 1}用于${edge.purpose}参考`);
    });
  }
  if (edit) return resolveEdit(edit, texts, linkedTexts, refs, unresolved, problems, lk);

  const product = productId ? lk.products?.get(productId) : undefined;
  const template = templateId ? lk.templates.get(templateId) : undefined;
  const tool: Tool = video ? "video" : template?.tool === "scene" || template?.tool === "white_bg" ? template.tool : "free";
  const text = texts.join("，");
  const candidates = lk.models.filter((m) => m.tools.includes(tool));
  const model = candidates.find((m) => modelKey(m) === data.modelKey) ?? candidates[0];
  const vd = self?.type === "video" ? self.data : undefined;

  if (template && video && template.tool !== "video") problems.push("视频节点要连镜头模板");
  if (template && !video && template.tool === "video") problems.push("镜头模板只能连到视频节点");
  if (video) {
    if (refs.length > 1) problems.push("视频节点只能连一张首帧图");
    if (refs.length === 0 && !productId) problems.push("连一张图当首帧，或者连商品（用商品图）");
    if (!template && !text) problems.push("连一个镜头模板，或者写画面里的运动");
  }

  if (productLinked && !productId) problems.push("商品节点还没有选商品");
  if (templateLinked && !templateId) problems.push("模板节点还没有选模板");
  if (templateLinked && templateId && !template) problems.push("模板已被删除");
  if (tool === "free" && !text) problems.push("写提示词，或者连一个模板");
  if (refs.length > MAX_REFS) problems.push(`参考图最多 ${MAX_REFS} 张`);
  if (!model) problems.push(video ? "还没有可用的视频模型" : "没有支持这个工具的模型");
  else if (!video && refs.length > 0 && !model.supportsReference) problems.push("这个模型不支持参考图");

  const sig =
    model && !unresolved
      ? taskSignature({
          tool,
          providerId: model.providerId,
          modelId: model.id,
          ratio: (data as GenerateNodeData).ratio,
          count: data.count,
          productId,
          templateId,
          prompt: buildPrompt({ tool, product, template: template?.prompt ? { prompt: template.prompt } : undefined, userPrompt: text }),
          productImage: video ? (refs.length ? null : product?.originalUrl ?? product?.imageUrl) : model.supportsReference ? product?.imageUrl : null,
          text,
          refIds: refs.map((r) => ("id" in r ? r.id : "")),
          extra: vd ? videoSigExtra(vd.duration, vd.audio) : undefined,
        })
      : null;

  const cost = (model?.creditsPerImage ?? 0) * data.count * (vd ? vd.duration : 1);
  return { tool, productId, templateId, text, linkedTexts, refs, model, count: data.count, cost, sig, problems };
}

/** 扩图的几种常用方向（画布里不知道原图尺寸，按原图边长的比例扩）。 */
export const EXPAND_PRESETS: { id: string; label: string; expand: Expand }[] = [
  { id: "around", label: "四周各扩 25%", expand: { top: 0.25, bottom: 0.25, left: 0.25, right: 0.25 } },
  { id: "wide", label: "左右各扩 50%（变宽）", expand: { top: 0, bottom: 0, left: 0.5, right: 0.5 } },
  { id: "tall", label: "上下各扩 50%（变高）", expand: { top: 0.5, bottom: 0.5, left: 0, right: 0 } },
  { id: "top", label: "上方扩 50%（留标题区）", expand: { top: 0.5, bottom: 0, left: 0, right: 0 } },
];
export const DEFAULT_EXPAND = EXPAND_PRESETS[0]!.expand;

function resolveEdit(
  d: EditNodeData,
  texts: string[],
  linkedTexts: number,
  refs: RefSlot[],
  unresolved: boolean,
  problems: string[],
  lk: Lookups,
): ResolvedInputs {
  const meta = EDIT_META[d.op];
  const expand = d.op === "outpaint" ? (d.expand ?? DEFAULT_EXPAND) : undefined;
  const text = meta?.prompt === "none" ? "" : texts.join("，");
  const candidates = lk.models.filter((m) => m.tools.includes("edit") && m.editOps?.includes(d.op));
  const model = candidates.find((m) => modelKey(m) === d.modelKey) ?? candidates[0];
  const count = meta?.multi ? d.count : 1;

  if (refs.length === 0) problems.push("连一张要编辑的图");
  if (refs.length > 1) problems.push("编辑节点只能连一张图");
  if (meta?.prompt === "required" && !text) problems.push("写上要怎么改");
  if (!meta?.canvas) problems.push("画布里不支持这个操作");
  else if (expand && expandIsEmpty(expand)) problems.push("扩图至少要往一个方向扩");
  if (meta && !model) problems.push(`没有支持「${meta.label}」的模型`);

  const sig =
    model && !unresolved
      ? taskSignature({
          tool: "edit",
          providerId: model.providerId,
          modelId: model.id,
          // 编辑的输出尺寸跟着原图走，签名里不带比例
          ratio: "",
          count,
          text,
          refIds: refs.map((r) => ("id" in r ? r.id : "")),
          extra: editSigExtra({ op: d.op, expand, scale: d.scale }),
        })
      : null;
  return { tool: "edit", text, linkedTexts, refs, model, count, cost: (model?.creditsPerImage ?? 0) * count, sig, problems };
}

/**
 * 节点输出的大致比例（占位格子、工作流输出列用）。编辑节点跟着原图走：
 * 沿着图片连线往上找到生成节点的比例，扩图再按扩出的边换算；原图是上传图时不知道尺寸，按 1:1。
 */
export function nodeRatio(nodeId: string, nodes: GraphNode[], edges: GraphEdge[], seen = new Set<string>()): Ratio {
  const n = nodes.find((x) => x.id === nodeId);
  if (n?.type === "generate" || n?.type === "video") return n.data.ratio;
  if (n?.type !== "edit" || seen.has(nodeId)) return "1:1";
  seen.add(nodeId);
  const e = edges.find((x) => x.target === nodeId && portOf(x.targetHandle) === "image");
  const base = e ? nodeRatio(e.source, nodes, edges, seen) : "1:1";
  if (n.data.op !== "outpaint") return base;
  const [w, h] = base.split(":").map(Number) as [number, number];
  const out = expandedSize(w * 100, h * 100, n.data.expand ?? DEFAULT_EXPAND);
  return nearestRatio(out.width, out.height);
}

/** 视频任务的签名里额外带上时长和声音。 */
export function videoSigExtra(duration: number | undefined, audio: boolean | undefined): string {
  return `${duration ?? 5}s${audio ? "+a" : ""}`;
}

/** 按提交时的快照重建签名，旧画布也能识别商品图和模板变化。 */
export function savedTaskSignature(t: Pick<Task, "input" | "tool" | "provider" | "model">, plan = t.input.refPlan) {
  const { input, tool } = t;
  if (!plan || plan.some((slot) => "task" in slot)) return input.sig;
  const product = plan.find((slot) => "key" in slot && slot.product);
  return taskSignature({
    tool,
    providerId: t.provider,
    modelId: t.model,
    ratio: tool === "edit" ? "" : input.aspectRatio,
    count: input.count,
    productId: input.productId,
    templateId: input.templateId,
    prompt: input.prompt,
    productImage: product && "key" in product ? fileUrl(product.key) : null,
    text: input.userPrompt ?? "",
    refIds: plan.flatMap((slot) => ("key" in slot && !slot.product ? [slot.resultId ?? slot.uploadId ?? slot.referenceId ?? ""] : [])),
    extra: tool === "video" ? videoSigExtra(input.duration, input.audio) : input.edit ? editSigExtra(input.edit) : undefined,
  });
}

/**
 * 一次生成的输入签名。服务端在任务的参考图全部确定后写入，浏览器用同一个函数算当前输入，
 * 两者相同就说明这个节点的结果是最新的。
 */
export function taskSignature(p: {
  tool: string;
  providerId: string;
  modelId: string;
  ratio: string;
  count: number;
  productId?: string | null;
  templateId?: string | null;
  prompt?: string;
  productImage?: string | null;
  text: string;
  refIds: string[];
  /** 工具特有的参数（视频的时长、声音等） */
  extra?: string;
}): string {
  const base = [p.tool, p.providerId, p.modelId, p.ratio, p.count, p.productId ?? "", p.templateId ?? "", p.text, p.refIds];
  if (p.productId || p.templateId) base.push(p.prompt ?? "", p.productImage ?? "");
  const s = JSON.stringify(p.extra ? [...base, p.extra] : base);
  // cyrb53：足够区分输入变化，不需要加密强度
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** 导出节点收到的图和视频：上游生成 / 视频节点当前那次运行的全部结果，加上作品库里选的图。 */
export function exportInputs(nodeId: string, nodes: GraphNode[], edges: GraphEdge[], tasks: Map<string, TaskLike>) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const ids: string[] = [];
  for (const e of edges.filter((x) => x.target === nodeId).sort(byPosition(byId))) {
    const src = byId.get(e.source);
    if (isGen(src)) {
      const t = currentTask(src.data, tasks);
      if (t?.status === "succeeded") ids.push(...t.results.map((r) => r.id));
    } else if (src?.type === "image" && src.data.ref?.kind === "result") ids.push(src.data.ref.id);
  }
  return [...new Set(ids)];
}

/** 生成（含视频）节点之间的依赖：target → 它直接依赖的上游生成节点。 */
function generateDeps(nodes: GraphNode[], edges: GraphEdge[]) {
  const gen = new Set(nodes.filter(isGen).map((n) => n.id));
  const up = new Map<string, string[]>();
  const down = new Map<string, string[]>();
  for (const id of gen) {
    up.set(id, []);
    down.set(id, []);
  }
  for (const e of edges) {
    if (gen.has(e.source) && gen.has(e.target)) {
      up.get(e.target)!.push(e.source);
      down.get(e.source)!.push(e.target);
    }
  }
  return { gen, up, down };
}

/** 生成节点的拓扑顺序（上游在前）。 */
export function generateOrder(nodes: GraphNode[], edges: GraphEdge[]): string[] {
  const { gen, up } = generateDeps(nodes, edges);
  const order: string[] = [];
  const done = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id)) return;
    done.add(id);
    up.get(id)!.forEach(visit);
    order.push(id);
  };
  [...gen].forEach(visit);
  return order;
}

export type RunMode =
  /** 运行指定的节点；上游还没出图的节点会一起跑 */
  | "nodes"
  /** 只跑输入变了（或还没出过图）的节点，以及它们的下游 */
  | "changed"
  /** 全部重新生成 */
  | "all";

export type NodeState = "fresh" | "stale" | "active" | "empty";

/** 一个生成节点的结果是否还是最新的。 */
export function nodeState(nodeId: string, nodes: GraphNode[], edges: GraphEdge[], lk: Lookups): NodeState {
  const node = nodes.find((n) => n.id === nodeId);
  if (!isGen(node)) return "empty";
  const cur = currentTask(node.data, lk.tasks);
  if (cur && isActive(cur)) return "active";
  if (!cur || cur.status !== "succeeded") return "empty";
  // 用户翻到历史运行时，以那次为准，不算过期
  if (node.data.cursor !== undefined && node.data.cursor < node.data.taskIds.length - 1) return "fresh";
  const sig = resolveInputs(nodeId, nodes, edges, lk).sig;
  return sig !== null && sig === cur.sig ? "fresh" : "stale";
}

export interface RunPlan {
  /** 要跑的节点，按拓扑顺序 */
  run: string[];
  /** 本来要跑、但缺输入（或上游被跳过）而跳过的节点 */
  skipped: string[];
}

/**
 * 这次要跑哪些生成节点。
 * - nodes：用户点名的节点一定会跑（有问题时服务端会报错并定位到它）
 * - changed / all：跳过缺输入的节点和依赖它们的下游，其余照常运行
 */
export function planRun(nodes: GraphNode[], edges: GraphEdge[], lk: Lookups, mode: RunMode, targets: string[] = []): RunPlan {
  const order = generateOrder(nodes, edges);
  const { up } = generateDeps(nodes, edges);
  const want = new Set<string>();

  if (mode === "all") order.forEach((id) => want.add(id));
  else if (mode === "changed") {
    const states = new Map(order.map((id) => [id, nodeState(id, nodes, edges, lk)]));
    // 按拓扑顺序传播：上游要重跑，下游也要重跑
    for (const id of order) {
      const s = states.get(id);
      if (s === "stale" || s === "empty" || up.get(id)!.some((u) => want.has(u))) want.add(id);
    }
  } else {
    const stack = targets.filter((id) => up.has(id));
    while (stack.length) {
      const id = stack.pop()!;
      if (want.has(id)) continue;
      want.add(id);
      // 上游没有可用的图、也不在跑，就一起跑
      for (const u of up.get(id)!) if (nodeState(u, nodes, edges, lk) === "empty") stack.push(u);
    }
    return { run: order.filter((id) => want.has(id)), skipped: [] };
  }

  // 限定范围时只补齐确实需要的上游，不触发同画布其他分支。
  if (targets.length) {
    const scope = new Set(targets);
    for (const id of [...order].reverse()) {
      if (!scope.has(id) || !want.has(id)) continue;
      for (const parent of up.get(id)!) {
        if (nodeState(parent, nodes, edges, lk) !== "active" &&
            (mode === "changed" || nodeState(parent, nodes, edges, lk) === "empty")) scope.add(parent);
      }
    }
    for (const id of want) if (!scope.has(id)) want.delete(id);
  }
  const run: string[] = [];
  const skipped: string[] = [];
  const pending = new Set<string>();
  for (const id of order) {
    if (!want.has(id)) continue;
    // 上游这次本该重跑却被跳过：它手上的旧图已经过期，下游不能拿着继续跑
    const upSkipped = up.get(id)!.some((u) => skipped.includes(u));
    if (upSkipped || resolveInputs(id, nodes, edges, lk, pending).problems.length) skipped.push(id);
    else {
      run.push(id);
      pending.add(id);
    }
  }
  return { run, skipped };
}

/** 所有下游生成节点（直接或间接）。 */
export function downstreamGenerates(nodeId: string, nodes: GraphNode[], edges: GraphEdge[]): string[] {
  const { down } = generateDeps(nodes, edges);
  const result = new Set<string>();
  const stack = [...(down.get(nodeId) ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    stack.push(...(down.get(id) ?? []));
  }
  return [...result];
}
