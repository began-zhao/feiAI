"use client";

import "@xyflow/react/dist/style.css";
import "./canvas.css";
import * as Popover from "@radix-ui/react-popover";
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useViewport,
  type Connection,
  type Edge,
  type FinalConnectionState,
  type IsValidConnection,
  type Viewport,
} from "@xyflow/react";
import {
  ArrowLeft,
  ChevronDown,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  GitBranch,
  Hand,
  Image as ImageIcon,
  Keyboard,
  Layers,
  LayoutGrid,
  MousePointer2,
  Package,
  Play,
  Redo2,
  Sparkles,
  Star,
  Target,
  Trash2,
  Type,
  Undo2,
  Wand2,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { AssetView, ExportPresetView, ModelView, ProductView, TaskView, TemplateView } from "@/lib/types";
import { ExportDialog } from "../export-dialog";
import { ThemeToggle } from "../theme-toggle";
import { toast } from "../toast";
import { CanvasContextDock } from "./context-dock";
import { CanvasContext, type CanvasContextValue, type RunInfo } from "./context";
import {
  MAX_HISTORY,
  NODE_KINDS,
  NODE_META,
  NODE_PORTS,
  defaultData,
  exportInputs,
  isActive,
  isGen,
  isMultiInput,
  nodeRatio,
  nodeState,
  planRun,
  portOf,
  resolveInputs,
  wouldCycle,
  type CanvasEditOp,
  type FlowNode,
  type GenerateNodeData,
  type Lookups,
  type NodeKind,
  type PortType,
  type RunMode,
} from "./graph";
import { nodeTypes } from "./nodes";
import { WorkflowPanel, type PublishedWorkflow, type WorkflowDraft } from "./workflow-panel";
import { graphKey, initialForm, type WorkflowForm } from "@feiai/core/canvas-workflow";
import type { NodeRole } from "./context";

export interface CanvasEditorProps {
  canvas: { id: string; name: string; graph: { nodes: unknown[]; edges: unknown[]; viewport?: Viewport } };
  products: ProductView[];
  templates: TemplateView[];
  models: ModelView[];
  presets: ExportPresetView[];
  /** 这个画布发布过的工作流 */
  workflow: { id: string; name: string; description: string; version: number; form: WorkflowForm; graph: { nodes: unknown[]; edges: unknown[] } } | null;
}

const ICONS: Record<NodeKind, LucideIcon> = {
  product: Package,
  template: Layers,
  prompt: Type,
  image: ImageIcon,
  generate: Sparkles,
  edit: Wand2,
  video: Film,
  export: Download,
};

const PRIMARY_RAIL_KINDS: NodeKind[] = ["product", "generate", "edit", "video", "export"];
const AUX_RAIL_KINDS: NodeKind[] = ["template", "prompt", "image"];

const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: "节点",
    items: [
      ["双击", "添加节点"],
      ["⌘C", "复制节点"],
      ["⌘V", "粘贴节点"],
      ["⌘D", "快速克隆"],
    ],
  },
  {
    title: "编辑",
    items: [
      ["⌘Z", "撤销"],
      ["⇧⌘Z", "重做"],
      ["Del", "删除选中"],
      ["Esc", "取消 / 关闭"],
    ],
  },
  {
    title: "运行",
    items: [
      ["⌘↵", "运行节点"],
      ["拖线", "接续节点"],
    ],
  },
  {
    title: "视图",
    items: [
      ["滚轮", "缩放画布"],
      ["拖拽", "平移画布"],
    ],
  },
];

// 公网 HTTP 页面没有 crypto.randomUUID，getRandomValues 仍可用。
const newId = (kind: string) => `${kind}-${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(16).padStart(8, "0")}`;
const edgeClass = (handle: string | null | undefined) => `feiai-edge-${portOf(handle) ?? "image"}`;
const withClass = (e: Edge): Edge => ({ ...e, className: edgeClass(e.targetHandle) });

/** 存盘 / 提交运行用的纯数据：去掉 React Flow 的选中、尺寸等界面状态。 */
function toGraph(nodes: FlowNode[], edges: Edge[]) {
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      data: n.data,
    })) as FlowNode[],
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    })),
  };
}

/** 运行记录不参与撤销：撤销改的是图，不是把已经跑过的任务藏起来。 */
function stripRun(n: FlowNode): FlowNode {
  if (!isGen(n)) return n;
  const { taskIds: _t, cursor: _c, selected: _s, ...rest } = n.data;
  return { ...n, data: { ...rest, taskIds: [] } } as FlowNode;
}

/** 撤销历史的一步。 */
interface Snapshot {
  key: string;
  nodes: FlowNode[];
  edges: Edge[];
}
const MAX_UNDO = 100;

function snapshotOf(nodes: FlowNode[], edges: Edge[]): Snapshot {
  const g = toGraph(nodes.map(stripRun), edges);
  return { key: JSON.stringify(g), nodes: g.nodes, edges: g.edges };
}

/** 剪贴板里的节点（跨画布粘贴通过 localStorage）。 */
interface Clip {
  nodes: FlowNode[];
  edges: Edge[];
}
const CLIP_KEY = "feiai.canvas.clipboard";

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

/** 右键 / 双击 / 从端口拖到空白处时弹出的菜单。 */
type Menu =
  | {
      kind: "add";
      x: number;
      y: number;
      at: { x: number; y: number };
      kinds: NodeKind[];
      /** 从端口拖出来的：新节点要和它连上 */
      from?: { nodeId: string; handleType: "source" | "target"; port: PortType };
    }
  | { kind: "node"; x: number; y: number; nodeId: string };

export function CanvasEditor(props: CanvasEditorProps) {
  return (
    <ReactFlowProvider>
      <Editor {...props} />
    </ReactFlowProvider>
  );
}

type SaveState = "saved" | "dirty" | "saving" | "error";

function Editor({ canvas, products, templates, models, presets, workflow }: CanvasEditorProps) {
  const router = useRouter();
  const rf = useReactFlow<FlowNode, Edge>();
  const wrapper = useRef<HTMLDivElement>(null);

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(canvas.graph.nodes as FlowNode[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>((canvas.graph.edges as Edge[]).map(withClass));
  const [viewport, setViewport] = useState<Viewport | undefined>(canvas.graph.viewport);
  const [name, setName] = useState(canvas.name);
  const [tasks, setTasks] = useState<Map<string, TaskView>>(new Map());
  const [submitting, setSubmitting] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [previewing, setPreviewing] = useState<{ url: string; title: string } | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string[] | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [forceOpen, setForceOpen] = useState(false);
  const exportForm = useRef<HTMLFormElement>(null);
  const [published, setPublished] = useState<PublishedWorkflow | null>(() =>
    workflow
      ? {
          id: workflow.id,
          name: workflow.name,
          description: workflow.description,
          version: workflow.version,
          form: workflow.form,
          key: graphKey(workflow.graph as ReturnType<typeof toGraph>),
        }
      : null,
  );
  const [panel, setPanel] = useState<{ draft: WorkflowDraft; busy: boolean; error: string | null; done: boolean } | null>(null);

  // 回调里需要最新的值，用 ref 避免闭包拿到旧数据
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const tasksRef = useRef(tasks);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  tasksRef.current = tasks;

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const templateById = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);
  const lookups: Lookups = useMemo(() => ({ products: productById, templates: templateById, models, tasks }), [productById, templateById, models, tasks]);
  const lookupsRef = useRef(lookups);
  lookupsRef.current = lookups;

  // ---------- 主题：跟随页面的深浅色 ----------
  const [colorMode, setColorMode] = useState<"dark" | "light">("dark");
  useEffect(() => {
    const read = () => setColorMode(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  // ---------- 提示条 ----------
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // ---------- 任务：首次加载 + 轮询进行中的任务 ----------
  const mergeTasks = useCallback((list: TaskView[]) => {
    setTasks((prev) => {
      const next = new Map(prev);
      for (const t of list) next.set(t.id, t);
      return next;
    });
  }, []);

  useEffect(() => {
    const ids = [
      ...new Set(nodesRef.current.flatMap((n) => (isGen(n) ? [...n.data.taskIds].reverse() : []))),
    ].slice(0, 100);
    if (ids.length === 0) return;
    void api<{ tasks: TaskView[] }>(`/api/tasks?ids=${ids.join(",")}`).then((r) => r.ok && mergeTasks(r.data.tasks));
  }, [mergeTasks]);

  const activeIds = useMemo(() => [...tasks.values()].filter(isActive).map((t) => t.id), [tasks]);
  useEffect(() => {
    if (activeIds.length === 0) return;
    const timer = setInterval(async () => {
      const r = await api<{ tasks: TaskView[] }>(`/api/tasks?ids=${activeIds.slice(0, 100).join(",")}`);
      if (!r.ok) return;
      mergeTasks(r.data.tasks);
      // 有任务结束（成功会扣费确认，失败会退额度），刷新页头的额度
      if (r.data.tasks.some((t) => !isActive(t))) router.refresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [activeIds, mergeTasks, router]);

  // ---------- 自动保存 ----------
  const serialized = useMemo(() => JSON.stringify({ ...toGraph(nodes, edges), viewport }), [nodes, edges, viewport]);
  const lastSaved = useRef<string | null>(null);
  useEffect(() => {
    if (lastSaved.current === null) {
      lastSaved.current = serialized; // 首次渲染不保存
      return;
    }
    if (serialized === lastSaved.current) return;
    setSaveState("dirty");
    const timer = setTimeout(async () => {
      setSaveState("saving");
      const res = await api(`/api/canvases/${canvas.id}`, { method: "PATCH", body: { graph: JSON.parse(serialized) } });
      if (res.ok) {
        lastSaved.current = serialized;
        setSaveState("saved");
      } else {
        setSaveState("error");
        setNotice(`保存失败：${res.error}`);
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [serialized, canvas.id]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (saveState !== "saved") e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [saveState]);

  async function saveName() {
    const v = name.trim();
    if (!v || v === canvas.name) return setName(v || canvas.name);
    const res = await api(`/api/canvases/${canvas.id}`, { method: "PATCH", body: { name: v } });
    if (!res.ok) setNotice(res.error);
  }

  // ---------- 撤销 / 重做 ----------
  // 图停下来 400ms 记一步（连续输入、拖动合并成一步）；运行记录不参与撤销。
  const history = useRef<{ stack: Snapshot[]; index: number }>({ stack: [snapshotOf(nodes, edges)], index: 0 });
  const [histVersion, setHistVersion] = useState(0);
  const dragging = nodes.some((n) => n.dragging);

  const record = useCallback(() => {
    const h = history.current;
    const snap = snapshotOf(nodesRef.current, edgesRef.current);
    if (snap.key === h.stack[h.index]?.key) return;
    h.stack = [...h.stack.slice(0, h.index + 1), snap].slice(-MAX_UNDO);
    h.index = h.stack.length - 1;
    setHistVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (dragging) return;
    const t = setTimeout(record, 400);
    return () => clearTimeout(t);
  }, [nodes, edges, dragging, record]);

  const restore = useCallback(
    (snap: Snapshot) => {
      // 保留当前的运行记录，只恢复图本身
      const current = new Map(nodesRef.current.map((n) => [n.id, n]));
      setNodes(
        snap.nodes.map((n) => {
          const cur = current.get(n.id);
          if (isGen(n) && cur?.type === n.type) {
            const { taskIds, cursor, selected } = cur.data;
            return { ...n, data: { ...n.data, taskIds, cursor, selected } } as FlowNode;
          }
          return n;
        }),
      );
      setEdges(snap.edges.map(withClass));
    },
    [setNodes, setEdges],
  );

  const undo = useCallback(() => {
    record(); // 还没记下的修改先记一步，撤销才不会跳过它
    const h = history.current;
    if (h.index === 0) return;
    h.index -= 1;
    restore(h.stack[h.index]!);
    setHistVersion((v) => v + 1);
  }, [record, restore]);

  const redo = useCallback(() => {
    const h = history.current;
    if (h.index >= h.stack.length - 1) return;
    h.index += 1;
    restore(h.stack[h.index]!);
    setHistVersion((v) => v + 1);
  }, [restore]);

  const canUndo = histVersion >= 0 && history.current.index > 0;
  const canRedo = histVersion >= 0 && history.current.index < history.current.stack.length - 1;

  // ---------- 节点和连线 ----------
  const update = useCallback(
    (id: string, patch: Partial<FlowNode["data"]>) =>
      setNodes((ns) => ns.map((n) => (n.id === id ? ({ ...n, data: { ...n.data, ...patch } } as FlowNode) : n))),
    [setNodes],
  );

  const centerOfView = useCallback(() => {
    const r = wrapper.current?.getBoundingClientRect();
    const c = rf.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 800) / 2, y: (r?.top ?? 0) + (r?.height ?? 600) / 2 });
    const jitter = (nodesRef.current.length % 5) * 24;
    return { x: c.x - 130 + jitter, y: c.y - 90 + jitter };
  }, [rf]);

  const addNode = useCallback(
    (kind: NodeKind, at?: { x: number; y: number }, data?: FlowNode["data"]) => {
      const node = { id: newId(kind), type: kind, position: at ?? centerOfView(), data: data ?? defaultData(kind), selected: true } as FlowNode;
      setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), node]);
      return node.id;
    },
    [centerOfView, setNodes],
  );

  const isValidConnection: IsValidConnection<Edge> = useCallback((c) => {
    const sp = portOf(c.sourceHandle);
    if (!sp || sp !== portOf(c.targetHandle)) return false;
    return !wouldCycle(edgesRef.current, c.source, c.target);
  }, []);

  const connect = useCallback(
    (c: Connection) =>
      setEdges((eds) => {
        const port = portOf(c.targetHandle);
        if (!port || wouldCycle(eds, c.source, c.target)) return eds;
        // 单输入端口（商品、模板、视频首帧）新连线替换旧连线
        const kind = nodesRef.current.find((n) => n.id === c.target)?.type;
        const kept = isMultiInput(port, kind) ? eds : eds.filter((e) => !(e.target === c.target && e.targetHandle === c.targetHandle));
        return addEdge(withClass({ ...c, id: `e-${c.source}-${c.target}-${port}` }), kept);
      }),
    [setEdges],
  );

  /** 从端口拖到空白处：弹出能接上这个端口的节点。 */
  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      if (state.isValid || !state.fromHandle || !state.fromNode) return;
      const target = event.target as Element | null;
      if (!target?.classList.contains("react-flow__pane")) return;
      const port = portOf(state.fromHandle.id);
      if (!port) return;
      const handleType = state.fromHandle.type;
      const kinds = NODE_KINDS.filter((k) =>
        handleType === "source" ? NODE_PORTS[k].inputs.includes(port) : NODE_PORTS[k].output === port,
      );
      const point = "changedTouches" in event ? event.changedTouches[0]! : event;
      openAddMenu(point.clientX, point.clientY, kinds, { nodeId: state.fromNode.id, handleType, port });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  function openAddMenu(clientX: number, clientY: number, kinds: NodeKind[], from?: Extract<Menu, { kind: "add" }>["from"]) {
    const r = wrapper.current?.getBoundingClientRect();
    if (!r || kinds.length === 0) return;
    setMenu({
      kind: "add",
      x: Math.min(clientX - r.left, r.width - 180),
      y: Math.min(clientY - r.top, r.height - 40 - kinds.length * 34),
      at: rf.screenToFlowPosition({ x: clientX, y: clientY }),
      kinds,
      from,
    });
  }

  function addFromMenu(m: Extract<Menu, { kind: "add" }>, kind: NodeKind) {
    // 从输出端口拖出来的，新节点放在右边、端口对齐；从输入端口拖出来的放在左边
    const at = m.from?.handleType === "target" ? { x: m.at.x - 260, y: m.at.y - 24 } : { x: m.at.x, y: m.at.y - 24 };
    const id = addNode(kind, at);
    if (m.from) {
      const { nodeId, handleType, port } = m.from;
      connect(
        handleType === "source"
          ? { source: nodeId, sourceHandle: port, target: id, targetHandle: port }
          : { source: id, sourceHandle: port, target: nodeId, targetHandle: port },
      );
    }
    setMenu(null);
  }

  // ---------- 复制 / 粘贴 ----------
  const pasteCount = useRef(0);

  const copy = useCallback(() => {
    const sel = nodesRef.current.filter((n) => n.selected);
    if (sel.length === 0) return false;
    const ids = new Set(sel.map((n) => n.id));
    const clip: Clip = {
      nodes: toGraph(sel.map(stripRun), []).nodes,
      edges: toGraph([], edgesRef.current.filter((e) => ids.has(e.source) && ids.has(e.target))).edges,
    };
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
    } catch {
      // 存不下就只能在本页粘贴
    }
    clipRef.current = clip;
    pasteCount.current = 0;
    return true;
  }, []);
  const clipRef = useRef<Clip | null>(null);

  const paste = useCallback(() => {
    let clip = clipRef.current;
    try {
      const raw = localStorage.getItem(CLIP_KEY);
      if (raw) clip = JSON.parse(raw) as Clip;
    } catch {
      // 用本页的剪贴板
    }
    if (!clip?.nodes.length) return;
    pasteCount.current += 1;
    const offset = 40 * pasteCount.current;
    const idMap = new Map(clip.nodes.map((n) => [n.id, newId(n.type)]));
    const added = clip.nodes
      .filter((n) => (NODE_KINDS as string[]).includes(n.type))
      .map((n) => ({ ...n, id: idMap.get(n.id)!, position: { x: n.position.x + offset, y: n.position.y + offset }, selected: true }) as FlowNode);
    const addedEdges = clip.edges.flatMap((e) => {
      const source = idMap.get(e.source);
      const target = idMap.get(e.target);
      return source && target ? [withClass({ ...e, id: `e-${source}-${target}-${e.targetHandle}`, source, target })] : [];
    });
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...added]);
    setEdges((es) => [...es, ...addedEdges]);
  }, [setNodes, setEdges]);

  const deleteNodes = useCallback((ids: string[]) => void rf.deleteElements({ nodes: ids.map((id) => ({ id })) }), [rf]);

  // ---------- 运行 ----------
  const inputsOf = useCallback(
    (id: string): RunInfo => {
      const ns = nodesRef.current;
      const es = edgesRef.current;
      const plan = planRun(ns, es, lookupsRef.current, "nodes", [id]).run;
      const pending = new Set(plan.filter((x) => x !== id));
      const inp = resolveInputs(id, ns, es, lookupsRef.current, pending);
      const total = plan.reduce((sum, x) => sum + (x === id ? inp.cost : resolveInputs(x, ns, es, lookupsRef.current, pending).cost), 0);
      return { ...inp, upstream: pending.size, total };
    },
    // 图或任务变化时重新计算（ref 本身不触发更新）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, edges, lookups],
  );
  const stateOf = useCallback(
    (id: string) => nodeState(id, nodesRef.current, edgesRef.current, lookupsRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, edges, lookups],
  );

  const focusNode = useCallback(
    (id: string) => {
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
      void rf.fitView({ nodes: [{ id }], duration: 300, maxZoom: 1 });
    },
    [rf, setNodes],
  );

  const submit = useCallback(
    async (mode: RunMode, nodeIds: string[] = []) => {
      const ns = nodesRef.current;
      const es = edgesRef.current;
      const { run: plan, skipped } = planRun(ns, es, lookupsRef.current, mode, nodeIds);
      if (plan.length === 0) {
        if (skipped[0]) {
          focusNode(skipped[0]);
          setNotice(`生成节点：${resolveInputs(skipped[0], ns, es, lookupsRef.current).problems[0] ?? "无法运行"}`);
        } else setNotice(mode === "changed" ? "所有生成节点都是最新的" : "没有可以运行的生成节点");
        return;
      }
      setSubmitting((s) => new Set([...s, ...plan]));
      const res = await api<{ runs: { nodeId: string; taskId: string }[]; skipped: string[]; tasks: TaskView[] }>(`/api/canvases/${canvas.id}/run`, {
        body: { graph: toGraph(ns, es), mode, nodeIds },
      });
      setSubmitting((s) => new Set([...s].filter((x) => !plan.includes(x))));
      if (!res.ok) {
        setNotice(res.error);
        const nodeId = res.body?.nodeId;
        if (typeof nodeId === "string") focusNode(nodeId);
        return;
      }
      mergeTasks(res.data.tasks);
      if (res.data.skipped.length) setNotice(`${res.data.skipped.length} 个生成节点缺少输入，已跳过`);
      const ran = new Map(res.data.runs.map((r) => [r.nodeId, r.taskId]));
      setNodes((cur) =>
        cur.map((n) => {
          const taskId = ran.get(n.id);
          if (!taskId || !isGen(n)) return n;
          const data = {
            ...n.data,
            taskIds: [...n.data.taskIds, taskId].slice(-MAX_HISTORY),
            cursor: undefined,
            selected: undefined,
          };
          return { ...n, data } as FlowNode;
        }),
      );
      router.refresh();
    },
    [canvas.id, focusNode, mergeTasks, router, setNodes],
  );

  // 「运行」只跑输入变了的节点（借鉴 ComfyUI 的执行缓存），全部最新时可以选择全部重新生成
  const changed = useMemo(() => planRun(nodes, edges, lookups, "changed"), [nodes, edges, lookups]);
  const all = useMemo(() => planRun(nodes, edges, lookups, "all"), [nodes, edges, lookups]);
  const changedPlan = changed.run;
  const allPlan = all.run;
  const costOf = useCallback(
    (plan: string[]) => {
      const pending = new Set(plan);
      return plan.reduce((sum, id) => sum + resolveInputs(id, nodes, edges, lookups, pending).cost, 0);
    },
    [nodes, edges, lookups],
  );
  const busy = submitting.size > 0;

  // ---------- 图片节点：上传 / 从作品库选 / 从生成结果拆出 ----------
  const uploadImage = useCallback(
    async (id: string, file: File) => {
      const body = new FormData();
      body.set("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { id?: string; url?: string; error?: string };
      if (!res.ok || !json.id || !json.url) throw new Error(json.error ?? "上传失败");
      update(id, { ref: { kind: "upload", id: json.id, url: json.url } });
    },
    [update],
  );

  const detachResult = useCallback(
    (nodeId: string, result: { id: string; url: string }) => {
      // 放在源节点正下方，连续拆出的依次往右排
      const src = rf.getNode(nodeId);
      const siblings = nodesRef.current.filter((n) => n.type === "image" && n.data.ref?.kind === "result" && src && n.position.y > src.position.y).length;
      const at = src ? { x: src.position.x + (siblings % 4) * 270, y: src.position.y + (src.measured?.height ?? 480) + 40 } : undefined;
      addNode("image", at, { ref: { kind: "result", id: result.id, url: result.url } });
    },
    [addNode, rf],
  );

  // ---------- 导出 ----------
  const exportCount = useCallback(
    (id: string) => exportInputs(id, nodesRef.current, edgesRef.current, tasksRef.current).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nodes, edges, tasks],
  );
  const openExport = useCallback((id: string) => {
    setExporting(exportInputs(id, nodesRef.current, edgesRef.current, tasksRef.current));
  }, []);

  // ---------- 快捷键 ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(null);
        setForceOpen(false);
      }
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) undo();
      else if ((key === "z" && e.shiftKey) || key === "y") redo();
      else if (key === "c") {
        if (!copy()) return;
      } else if (key === "v") paste();
      else if (key === "d") {
        if (copy()) paste();
      } else if (key === "enter") {
        const sel = nodesRef.current.filter((n) => n.selected && isGen(n)).map((n) => n.id);
        if (sel.length === 0) return;
        void submit("nodes", sel);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, copy, paste, submit]);

  // ---------- 一键自动整理（按 DAG 拓扑分层，可一键撤销） ----------
  const [arrangeBanner, setArrangeBanner] = useState(false);
  const arrangeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const arrangeNodes = useCallback(() => {
    const curNodes = nodesRef.current;
    const curEdges = edgesRef.current;
    if (curNodes.length === 0) return;
    record();

    const inDeg = new Map<string, number>();
    const outMap = new Map<string, string[]>();
    for (const n of curNodes) {
      inDeg.set(n.id, 0);
      outMap.set(n.id, []);
    }
    for (const e of curEdges) {
      if (!inDeg.has(e.source) || !inDeg.has(e.target)) continue;
      inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
      outMap.get(e.source)!.push(e.target);
    }

    const col = new Map<string, number>();
    const q: string[] = [];
    for (const n of curNodes) {
      if ((inDeg.get(n.id) ?? 0) === 0) {
        col.set(n.id, 0);
        q.push(n.id);
      }
    }
    while (q.length > 0) {
      const u = q.shift()!;
      const c = col.get(u) ?? 0;
      for (const v of outMap.get(u) ?? []) {
        col.set(v, Math.max(col.get(v) ?? 0, c + 1));
        const nextDeg = (inDeg.get(v) ?? 1) - 1;
        inDeg.set(v, nextDeg);
        if (nextDeg === 0) q.push(v);
      }
    }
    for (const n of curNodes) {
      if (!col.has(n.id)) col.set(n.id, 0);
    }

    const byCol = new Map<number, FlowNode[]>();
    for (const n of curNodes) {
      const c = col.get(n.id) ?? 0;
      const list = byCol.get(c) ?? [];
      list.push(n);
      byCol.set(c, list);
    }

    const posMap = new Map<string, { x: number; y: number }>();
    const COL_GAP = 300;
    const ROW_GAP = 28;
    for (const [c, list] of [...byCol.entries()].sort((a, b) => a[0] - b[0])) {
      list.sort((a, b) => a.position.y - b.position.y);
      let y = 0;
      for (const n of list) {
        posMap.set(n.id, { x: c * COL_GAP, y });
        const measuredH = rf.getNode(n.id)?.measured?.height ?? (isGen(n) ? 260 : 140);
        y += Math.max(120, measuredH) + ROW_GAP;
      }
    }

    setNodes((ns) => ns.map((n) => ({ ...n, position: posMap.get(n.id) ?? n.position })));
    setTimeout(() => rf.fitView({ padding: 0.18, duration: 280 }), 40);

    setArrangeBanner(true);
    if (arrangeTimer.current) clearTimeout(arrangeTimer.current);
    arrangeTimer.current = setTimeout(() => setArrangeBanner(false), 6000);
  }, [record, rf, setNodes]);

  // ---------- 示例 ----------
  function loadStarter() {
    const p = products.find((x) => x.imageUrl) ?? products[0];
    const t = templates.find((x) => x.tool === "scene") ?? templates[0];
    const ids = { p: newId("product"), t: newId("template"), g: newId("generate"), g2: newId("generate"), e: newId("export") };
    const gen = (prompt: string): GenerateNodeData => ({ ...defaultData("generate"), prompt });
    const ns: FlowNode[] = [
      { id: ids.p, type: "product", position: { x: 0, y: 0 }, data: { productId: p?.id } },
      { id: ids.t, type: "template", position: { x: 0, y: 190 }, data: { templateId: t?.id } },
      { id: ids.g, type: "generate", position: { x: 340, y: 0 }, data: gen("画面右侧留出文字区域") },
      { id: ids.g2, type: "generate", position: { x: 700, y: 60 }, data: gen("保持商品和构图，改成夜晚暖光氛围") },
      { id: ids.e, type: "export", position: { x: 1060, y: 160 }, data: {} },
    ];
    const link = (s: string, tg: string, port: PortType): Edge =>
      withClass({ id: `e-${s}-${tg}-${port}`, source: s, target: tg, sourceHandle: port, targetHandle: port });
    setNodes(ns);
    setEdges([link(ids.p, ids.g, "product"), link(ids.t, ids.g, "template"), link(ids.g, ids.g2, "image"), link(ids.g2, ids.e, "image")]);
    setTimeout(() => rf.fitView({ padding: 0.2, duration: 300 }), 50);
  }

  // ---------- 发布为工作流 ----------
  const graphNow = useMemo(() => toGraph(nodes, edges), [nodes, edges]);
  const dirty = !!published && graphKey(graphNow) !== published.key;

  function openPanel() {
    setMenu(null);
    setForceOpen(false);
    const g = toGraph(nodesRef.current, edgesRef.current);
    setPanel({
      draft: {
        name: published?.name ?? name,
        description: published?.description ?? "",
        form: initialForm(g, published?.form ?? null, (id) => templateById.get(id)?.name),
      },
      busy: false,
      error: null,
      done: false,
    });
  }

  async function publish() {
    if (!panel) return;
    const g = toGraph(nodesRef.current, edgesRef.current);
    setPanel({ ...panel, busy: true, error: null, done: false });
    const { draft } = panel;
    const res = await api<{ id: string; version: number }>(`/api/canvases/${canvas.id}/workflow`, {
      body: { name: draft.name, description: draft.description, graph: g, form: draft.form },
    });
    if (!res.ok) {
      setPanel((p) => p && { ...p, busy: false, error: res.error });
      const nodeId = res.body?.nodeId;
      if (typeof nodeId === "string") focusNode(nodeId);
      return;
    }
    setPublished({ id: res.data.id, version: res.data.version, name: draft.name.trim(), description: draft.description.trim(), form: draft.form, key: graphKey(g) });
    setPanel((p) => p && { ...p, busy: false, done: true });
  }

  const roleForm = panel?.draft.form ?? published?.form ?? null;
  const roleOf = useCallback(
    (id: string): NodeRole | null => {
      if (!roleForm) return null;
      const node = nodesRef.current.find((n) => n.id === id);
      if (node?.type === "product") return { tone: "input", label: "批量输入", hint: "批量生产时换成选中的每个商品" };
      const out = roleForm.outputs.find((o) => o.node === id);
      if (out) return { tone: "output", label: `输出 · ${out.label}`, hint: "结果进入审核矩阵的这一列" };
      const fields = roleForm.fields.filter((f) => f.node === id);
      if (fields.length) return { tone: "field", label: `可调 · ${fields.map((f) => f.label).join("、")}`, hint: "批量时可以修改" };
      return null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleForm, nodes],
  );

  // ---------- 原型交互态：画布参考状态锁 / 右侧画布产物抽屉 / 抓手模式 / 隐藏连线 ----------
  const [selectLockNode, setSelectLockNode] = useState<string | null>(null);
  const [assetDrawerOpen, setAssetDrawerOpen] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [hideEdges, setHideEdges] = useState(false);

  // Escape 同时退出皇家蓝「画布参考」状态锁
  useEffect(() => {
    if (!selectLockNode) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectLockNode(null);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [selectLockNode]);

  const openNodeMenu = useCallback((nodeId: string, clientX: number, clientY: number) => {
    const r = wrapper.current?.getBoundingClientRect();
    if (!r) return;
    setMenu({
      kind: "node",
      x: Math.max(12, Math.min(clientX - r.left, r.width - 200)),
      y: Math.max(12, Math.min(clientY - r.top, r.height - 200)),
      nodeId,
    });
  }, []);

  const starResult = useCallback(async (resultId: string) => {
    const res = await api(`/api/results/${resultId}`, { method: "PATCH", body: { picked: true } });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("★ 已标星沉淀到资产中心");
  }, []);

  /** 从底部上下文工作台一键为生成/视频节点切换、挂载或清除风格模板节点 */
  const pickTemplateForGen = useCallback(
    (genNodeId: string, templateId: string | undefined) => {
      const existingEdge = edgesRef.current.find((e) => e.target === genNodeId && e.targetHandle === "template");
      if (!templateId) {
        if (existingEdge) {
          setEdges((es) => es.filter((e) => e.id !== existingEdge.id));
          toast("已清除风格模板，切换为自由生成");
        }
        return;
      }
      if (existingEdge) {
        update(existingEdge.source, { templateId });
        toast.success("已切换当前生成节点的风格模板");
        return;
      }
      const genNode = nodesRef.current.find((n) => n.id === genNodeId);
      const tplId = newId("template");
      const pos = genNode ? { x: genNode.position.x - 270, y: genNode.position.y + 80 } : { x: 40, y: 240 };
      const newTplNode: FlowNode = { id: tplId, type: "template", position: pos, data: { templateId } };
      const newEdge: Edge = withClass({
        id: `e-${tplId}-${genNodeId}-template`,
        source: tplId,
        target: genNodeId,
        sourceHandle: "template",
        targetHandle: "template",
      });
      setNodes((ns) => [...ns, newTplNode]);
      setEdges((es) => [...es, newEdge]);
      toast.success("已自动挂载并连入风格模板节点");
    },
    [setEdges, setNodes, update],
  );

  /** 画布原地派生下游精修节点（超清 / 扩图 / 抠图零跳转，保持用户注意力留在画布内） */
  const spawnEditNode = useCallback(
    (sourceNodeId: string, op: CanvasEditOp) => {
      const src = nodesRef.current.find((n) => n.id === sourceNodeId);
      const id = newId("edit");
      const pos = src ? { x: src.position.x + 300, y: src.position.y + 20 } : { x: 420, y: 120 };
      const newEditNode: FlowNode = {
        id,
        type: "edit",
        position: pos,
        selected: true,
        data: { ...defaultData("edit"), op, ...(op === "upscale" ? { scale: 2 } : {}) },
      };
      const newEdge: Edge = withClass({
        id: `e-${sourceNodeId}-${id}-image`,
        source: sourceNodeId,
        target: id,
        sourceHandle: "image",
        targetHandle: "image",
      });
      setNodes((ns) => [...ns.map((n) => (n.selected ? { ...n, selected: false } : n)), newEditNode]);
      setEdges((es) => [...es, newEdge]);
      toast.success(`已在画布派生下游「${op === "upscale" ? "超清 2×" : op === "outpaint" ? "智能扩图" : "精修"}」节点`);
    },
    [setEdges, setNodes],
  );

  /** 接收来自图片精修台「完成并带回画布」的精修成图，自动落点为新图片节点 */
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("feiai_edit_return");
      if (!raw) return;
      const payload = JSON.parse(raw) as { canvasId?: string; id?: string; url?: string };
      if (payload.canvasId !== canvas.id || !payload.id || !payload.url) return;
      sessionStorage.removeItem("feiai_edit_return");
      const rightMost = nodesRef.current.reduce((max, n) => Math.max(max, n.position.x), 80);
      addNode("image", { x: rightMost + 280, y: 120 }, { ref: { kind: "result", id: payload.id, url: payload.url } });
      toast.success("✨ 已将精修成图作为新节点带回画布");
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas.id]);

  // 当前画布所有节点已产出的全部成片（供右侧「资产管理」抽屉一键查看与打包导出）
  const canvasOutputs = useMemo(() => {
    const items: { id: string; url: string; posterUrl: string | null; type: "image" | "video"; label: string }[] = [];
    const seen = new Set<string>();
    for (const n of nodes) {
      if (!isGen(n)) continue;
      for (const tid of n.data.taskIds) {
        const t = tasks.get(tid);
        if (!t || t.status !== "succeeded") continue;
        for (const r of t.results) {
          if (seen.has(r.id)) continue;
          seen.add(r.id);
          items.push({ id: r.id, url: r.url, posterUrl: r.posterUrl, type: r.type, label: NODE_META[n.type].label });
        }
      }
    }
    return items;
  }, [nodes, tasks]);

  const ctx: CanvasContextValue = {
    products,
    productById,
    templates,
    templateById,
    models,
    tasks,
    update,
    inputsOf,
    stateOf,
    nodeRatio: (id) => nodeRatio(id, nodesRef.current, edgesRef.current),
    run: (id) => void submit("nodes", [id]),
    submitting,
    exportCount,
    openExport,
    pickImage: setPicking,
    uploadImage,
    preview: (url, title) => setPreviewing({ url, title }),
    detachResult,
    roleOf,
    openNodeMenu,
    enterSelectMode: (nodeId) => setSelectLockNode((cur) => (cur === nodeId ? null : nodeId)),
    starResult,
    quickExport: (resultIds) => setExporting(resultIds),
    canvasId: canvas.id,
    canvasName: name,
    spawnEditNode,
  };

  const selectedNode = useMemo(() => nodes.find((n) => n.selected) ?? null, [nodes]);
  const liveVp = useViewport();
  const zoomPct = Math.round(liveVp.zoom * 100);

  // 实时跟踪画布舞台宽高，用于让上下文操作台紧贴选中节点下方并智能避让四周安全区
  const [stageSize, setStageSize] = useState({ w: 1200, h: 800 });
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const sync = () => setStageSize({ w: el.clientWidth || 1200, h: el.clientHeight || 800 });
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dockPos = useMemo(() => {
    if (!selectedNode) return null;
    const isWide = selectedNode.type === "generate" || selectedNode.type === "video" || selectedNode.type === "edit";
    const nw = selectedNode.measured?.width ?? (selectedNode.type === "export" ? 176 : isGen(selectedNode) ? 236 : 220);
    const nh = selectedNode.measured?.height ?? (selectedNode.type === "generate" ? 290 : isGen(selectedNode) ? 220 : 124);
    const nodeCenterX = (selectedNode.position.x + nw / 2) * liveVp.zoom + liveVp.x;
    const nodeBottomY = (selectedNode.position.y + nh) * liveVp.zoom + liveVp.y;
    const dw = Math.max(280, Math.min(isWide ? 660 : 480, stageSize.w - 88));
    const dh = selectedNode.type === "generate" || selectedNode.type === "video" ? 156 : selectedNode.type === "edit" ? 118 : 104;
    const minLeft = stageSize.w < 640 ? 12 : 72;
    const maxLeft = Math.max(minLeft, stageSize.w - dw - 16);
    const maxTop = Math.max(68, stageSize.h - dh - 58);
    return {
      width: dw,
      left: Math.round(Math.min(Math.max(nodeCenterX - dw / 2, minLeft), maxLeft)),
      top: Math.round(Math.min(Math.max(nodeBottomY + 14, 68), maxTop)),
    };
  }, [selectedNode, liveVp.x, liveVp.y, liveVp.zoom, stageSize.w, stageSize.h]);

  const saveLabel = { saved: "已保存", dirty: "有修改", saving: "保存中…", error: "保存失败" }[saveState];
  const hasGenerate = all.run.length + all.skipped.length > 0;
  const runLabel = busy
    ? "提交中…"
    : changedPlan.length
      ? `运行 ${changedPlan.length} 个节点 · ${costOf(changedPlan)} 点`
      : changed.skipped.length
        ? `${changed.skipped.length} 个节点缺少输入`
        : hasGenerate
          ? "全部已是最新"
          : "运行";
  const menuNode = menu?.kind === "node" ? nodes.find((n) => n.id === menu.nodeId) : undefined;

  return (
    <CanvasContext.Provider value={ctx}>
      <div className="flex h-full min-w-0 flex-1 overflow-hidden">
      <div
        ref={wrapper}
        className={`feiai-flow relative h-full min-w-0 flex-1 ${selectLockNode ? "canvas-select-mode" : ""}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("application/feiai-node")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => {
          const kind = e.dataTransfer.getData("application/feiai-node") as NodeKind;
          if (!NODE_KINDS.includes(kind)) return;
          e.preventDefault();
          const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          addNode(kind, { x: at.x - 120, y: at.y - 20 });
        }}
        onDoubleClick={(e) => {
          if ((e.target as Element).classList.contains("react-flow__pane")) openAddMenu(e.clientX, e.clientY, NODE_KINDS);
        }}
      >
        <ReactFlow<FlowNode, Edge>
          nodes={nodes}
          edges={hideEdges ? [] : edges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={connect}
          onConnectEnd={onConnectEnd}
          isValidConnection={isValidConnection}
          panOnDrag={panMode ? true : [1, 2]}
          selectionOnDrag={!panMode}
          onPaneClick={() => {
            setMenu(null);
            setForceOpen(false);
          }}
          onPaneContextMenu={(e) => {
            e.preventDefault();
            openAddMenu(e.clientX, e.clientY, NODE_KINDS);
          }}
          onNodeContextMenu={(e, node) => {
            e.preventDefault();
            openNodeMenu(node.id, e.clientX, e.clientY);
          }}
          onMoveStart={() => setMenu(null)}
          defaultViewport={canvas.graph.viewport}
          fitView={!canvas.graph.viewport && nodes.length > 0}
          onMoveEnd={(_, vp) => setViewport({ x: Math.round(vp.x), y: Math.round(vp.y), zoom: Math.round(vp.zoom * 1000) / 1000 })}
          colorMode={colorMode}
          deleteKeyCode={["Backspace", "Delete"]}
          zoomOnDoubleClick={false}
          minZoom={0.2}
          maxZoom={2}
          proOptions={{ hideAttribution: true }}
          defaultEdgeOptions={{ type: "default" }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
          {!panel && !assetDrawerOpen && <MiniMap pannable zoomable position="bottom-right" className="max-xl:!hidden" />}
        </ReactFlow>

        {/* 顶部悬浮极简双簇工具栏（原型同款 .glass-sm 黑曜通透玻璃） */}
        <div className="pointer-events-none absolute inset-x-4 top-3.5 z-20 flex flex-wrap items-center justify-between gap-2">
          <div className="glass-sm pointer-events-auto flex h-10 items-center gap-1 rounded-2xl pr-2.5 pl-1.5">
            <Link href="/assets?tab=canvases" className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg">
              <ArrowLeft className="size-3.5" strokeWidth={1.75} />
              <span>返回</span>
            </Link>
            <span className="h-4 w-px bg-line" />
            <input
              aria-label="画布名称"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
              className="h-7 w-28 rounded-lg bg-transparent px-2 text-xs font-semibold text-fg outline-none hover:bg-hover focus:bg-hover xl:w-44"
            />
            <span className={`inline-flex items-center gap-1 text-[11px] whitespace-nowrap ${saveState === "error" ? "text-danger" : "text-fg-3"}`}>
              <span className={`size-1.5 rounded-full ${saveState === "saved" ? "bg-success" : saveState === "error" ? "bg-danger" : "bg-accent"}`} />
              <span className="max-md:hidden">{saveLabel}</span>
            </span>
            <span className="mx-1 h-4 w-px bg-line max-sm:hidden" />
            <button
              type="button"
              onClick={undo}
              disabled={!canUndo}
              title="撤销（Ctrl / ⌘ + Z）"
              aria-label="撤销"
              className="grid size-7 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35 max-sm:hidden"
            >
              <Undo2 className="size-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={!canRedo}
              title="重做（Ctrl / ⌘ + Shift + Z）"
              aria-label="重做"
              className="grid size-7 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35 max-sm:hidden"
            >
              <Redo2 className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setPanel(null);
                setAssetDrawerOpen((v) => !v);
              }}
              className={`glass-sm inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
                assetDrawerOpen ? "!border-cta-bg/40 !bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
              }`}
            >
              <FolderOpen className="size-3.5" strokeWidth={1.75} />
              <span className="max-sm:hidden">资产管理</span>
              {canvasOutputs.length > 0 && <span className="rounded-full bg-pill px-1.5 text-[10.5px] tabular-nums">{canvasOutputs.length}</span>}
            </button>

            <div className="glass-sm relative flex h-9 items-stretch rounded-xl text-fg">
              <button
                type="button"
                onClick={() => void submit("changed")}
                disabled={!!selectLockNode || busy || (changedPlan.length === 0 && changed.skipped.length === 0)}
                title={selectLockNode ? "画布参考状态锁开启中，按 ESC 返回后再运行" : "增量运行改动过或未出图的节点"}
                className="inline-flex items-center gap-1.5 rounded-l-xl px-3 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                <Play className="size-3 fill-current" strokeWidth={2} />
                <span className="max-md:hidden">{runLabel}</span>
                <span className="md:hidden">运行</span>
              </button>
              <button
                type="button"
                aria-label="更多运行选项"
                aria-expanded={forceOpen}
                disabled={!!selectLockNode || busy || allPlan.length === 0}
                onClick={() => setForceOpen((v) => !v)}
                className="grid w-7 place-items-center rounded-r-xl border-l border-line text-fg-3 hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                <ChevronDown className="size-3.5" strokeWidth={2} />
              </button>
              {forceOpen && (
                <div className="glass fade-in absolute top-11 right-0 z-30 w-60 rounded-2xl p-1.5 text-fg">
                  <button
                    type="button"
                    onClick={() => {
                      setForceOpen(false);
                      void submit("all");
                    }}
                    className="flex w-full flex-col items-start rounded-xl px-3 py-2 text-left transition-colors hover:bg-hover"
                  >
                    <span className="text-xs font-semibold text-fg">全部重新生成 · {costOf(allPlan)} 点</span>
                    <span className="mt-0.5 text-[11px] text-fg-3">无论是否改动，重跑全部 {allPlan.length} 个生成节点</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setAssetDrawerOpen(false);
                if (panel) setPanel(null);
                else openPanel();
              }}
              aria-expanded={!!panel}
              aria-label={published ? `工作流 v${published.version}${dirty ? "（有未发布的修改）" : ""}` : "发布工作流"}
              className="relative inline-flex h-9 items-center gap-1.5 rounded-xl bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg shadow-float transition-opacity hover:opacity-90"
            >
              <GitBranch className="size-3.5" strokeWidth={2} />
              <span>{published ? `工作流 v${published.version}` : "发布工作流"}</span>
              {dirty && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-accent ring-2 ring-bg" />}
            </button>

            <div className="glass-sm hidden rounded-xl p-0.5 sm:block">
              <ThemeToggle />
            </div>
          </div>
        </div>

        {/* 皇家蓝状态锁 Banner（LibTV 画布参考/标记模式 — 防误扣费） */}
        {selectLockNode && (
          <div
            role="status"
            className="fade-in absolute top-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2 text-xs font-medium text-white"
            style={{ background: "#2563eb", boxShadow: "0 12px 32px rgba(37,99,235,0.45)" }}
          >
            <Target className="size-3.5 shrink-0" />
            <span>从画布或资产选择局部参考（运行按钮已锁定防误扣费）</span>
            <button
              type="button"
              onClick={() => setSelectLockNode(null)}
              className="rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] transition-colors hover:bg-white/30"
            >
              返回节点 (ESC)
            </button>
          </div>
        )}

        {/* 可逆自动整理确认条（原型 1:1：还原 / 保留） */}
        {arrangeBanner && !selectLockNode && (
          <div
            role="status"
            className="glass fade-in absolute top-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full py-1.5 pr-2 pl-4 text-xs text-fg"
          >
            <span>已自动对齐画布节点，是否保留此次整理结果？</span>
            <button
              type="button"
              onClick={() => {
                setArrangeBanner(false);
                undo();
                toast("已还原节点布局");
              }}
              className="h-7 rounded-full border border-border-strong px-3 text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              还原
            </button>
            <button
              type="button"
              onClick={() => {
                setArrangeBanner(false);
                toast.success("已保留整理结果");
              }}
              className="h-7 rounded-full bg-cta-bg px-3 font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              保留
            </button>
          </div>
        )}

        {/* 左侧悬浮细胶囊工具轨（原型 .glass-sm + 即梦式悬停统一展开文字标签） */}
        <div
          role="toolbar"
          aria-label="添加节点"
          className="glass-sm canvas-rail-wrap absolute top-1/2 left-4 z-30 flex -translate-y-1/2 flex-col gap-0.5 rounded-2xl p-1.5"
        >
          {PRIMARY_RAIL_KINDS.map((kind) => {
            const NodeIcon = ICONS[kind];
            return (
              <button
                key={kind}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/feiai-node", kind);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => addNode(kind)}
                title={`${NODE_META[kind].label}：${NODE_META[kind].hint}`}
                aria-label={`添加${NODE_META[kind].label}节点`}
                className="group flex h-9 items-center rounded-xl text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
                <span className="grid size-9 shrink-0 place-items-center">
                  <NodeIcon className="size-[17px]" strokeWidth={1.75} />
                </span>
                <span className="canvas-rail-label text-xs font-medium group-hover:font-semibold group-hover:text-fg">
                  {NODE_META[kind].label}
                </span>
              </button>
            );
          })}
          <div className="mx-1.5 my-1 h-px bg-line" />
          {AUX_RAIL_KINDS.map((kind) => {
            const NodeIcon = ICONS[kind];
            return (
              <button
                key={kind}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/feiai-node", kind);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => addNode(kind)}
                title={`${NODE_META[kind].label}：${NODE_META[kind].hint}`}
                aria-label={`添加${NODE_META[kind].label}节点`}
                className="group flex h-9 items-center rounded-xl text-fg-3 transition-colors hover:bg-hover hover:text-fg"
              >
                <span className="grid size-9 shrink-0 place-items-center">
                  <NodeIcon className="size-4" strokeWidth={1.75} />
                </span>
                <span className="canvas-rail-label text-xs font-medium group-hover:font-semibold group-hover:text-fg">
                  {NODE_META[kind].label}
                </span>
              </button>
            );
          })}
          <div className="mx-1.5 my-1 h-px bg-line" />
          <button
            type="button"
            onClick={() => {
              const id = addNode("image");
              setPicking(id);
            }}
            title="从资产中心导入图片节点"
            aria-label="从资产中心导入图片"
            className="group flex h-9 items-center rounded-xl text-accent transition-colors hover:bg-hover"
          >
            <span className="grid size-9 shrink-0 place-items-center">
              <FolderOpen className="size-[17px]" strokeWidth={1.75} />
            </span>
            <span className="canvas-rail-label text-xs font-semibold text-accent">资产导入</span>
          </button>
        </div>

        {/* 左下角悬浮画布控制条 + 4 列键帽快捷键 Popover（原型同款 .glass-sm） */}
        <div className="glass-sm absolute bottom-3.5 left-4 z-30 flex items-center gap-0.5 rounded-xl p-1 text-xs">
          <button
            type="button"
            onClick={() => setPanMode((v) => !v)}
            title={panMode ? "切换回框选/选择模式" : "切换为抓手拖动画布"}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-pill-active px-2.5 font-medium text-fg transition-colors"
          >
            {panMode ? <Hand className="size-3.5" /> : <MousePointer2 className="size-3.5" />}
            <span>{panMode ? "抓手" : "选择"}</span>
          </button>
          <button
            type="button"
            onClick={arrangeNodes}
            disabled={nodes.length === 0}
            className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35"
          >
            <LayoutGrid className="size-3.5" />
            <span className="max-sm:hidden">整理画布</span>
          </button>
          <button
            type="button"
            onClick={() => setHideEdges((v) => !v)}
            className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            {hideEdges ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            <span className="max-md:hidden">{hideEdges ? "显示连线" : "隐藏连线"}</span>
          </button>
          <span className="mx-0.5 h-4 w-px bg-line" />
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label="快捷键一览"
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
                <Keyboard className="size-3.5" />
                <span className="max-sm:hidden">快捷键</span>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                side="top"
                sideOffset={12}
                className="glass fade-in z-50 w-[min(540px,92vw)] rounded-2xl p-4 text-fg"
              >
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {SHORTCUT_GROUPS.map((group) => (
                    <div key={group.title} className="space-y-2">
                      <div className="text-[11px] font-semibold text-fg-3">{group.title}</div>
                      <ul className="space-y-1.5">
                        {group.items.map(([k, desc]) => (
                          <li key={k} className="flex items-center justify-between gap-2 text-[11px] whitespace-nowrap">
                            <span className="text-fg-2">{desc}</span>
                            <kbd className="shrink-0 rounded-md border border-border-strong bg-pill px-1.5 py-0.5 font-mono text-[10px] text-fg">{k}</kbd>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <button
            type="button"
            onClick={() => rf.fitView({ padding: 0.24, duration: 260 })}
            title="适应屏幕显示全部节点"
            className="h-7 rounded-lg px-2 text-fg-2 tabular-nums transition-colors hover:bg-hover hover:text-fg"
          >
            {zoomPct}%
          </button>
        </div>

        {/* 节点就近悬浮上下文操作台（紧贴所点节点下方，自动夹紧于安全区不越界、不遮挡左工具轨与底控制条） */}
        {selectedNode && dockPos && (
          <div
            style={{ left: dockPos.left, top: dockPos.top, width: dockPos.width }}
            className="pointer-events-none absolute z-20"
          >
            <CanvasContextDock
              node={selectedNode}
              products={products}
              productById={productById}
              templates={templates}
              templateById={templateById}
              models={models}
              inputsOf={inputsOf}
              update={update}
              onPickTemplateForGen={pickTemplateForGen}
              run={(id) => void submit("nodes", [id])}
              submitting={submitting}
              exportCount={exportCount}
              openExport={openExport}
              pickImage={setPicking}
              uploadImage={uploadImage}
              locked={selectLockNode !== null}
              onToggleSelectMode={(id) => setSelectLockNode((cur) => (cur === id ? null : id))}
              onClose={() => setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)))}
            />
          </div>
        )}

        {/* 右键 / 双击 / 拖线到空白处的上下文菜单 */}
        {menu && (
          <div
            role="menu"
            aria-label={menu.kind === "add" ? "添加节点" : "节点操作"}
            style={{ left: menu.x, top: menu.y }}
            className="glass fade-in absolute z-30 w-44 rounded-2xl p-1.5"
          >
            {menu.kind === "add" ? (
              <>
                <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-fg-3">{menu.from ? "接续节点" : "添加节点"}</div>
                {menu.kinds.map((kind) => {
                  const NodeIcon = ICONS[kind];
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="menuitem"
                      autoFocus={kind === menu.kinds[0]}
                      onClick={() => addFromMenu(menu, kind)}
                      className="flex h-8 w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-medium text-fg transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none"
                    >
                      <NodeIcon className="size-3.5 text-fg-2" strokeWidth={1.75} />
                      {NODE_META[kind].label}
                    </button>
                  );
                })}
              </>
            ) : (
              menuNode && (
                <>
                  {isGen(menuNode) && (
                    <MenuItem icon={Sparkles} onClick={() => (setMenu(null), void submit("nodes", [menuNode.id]))}>
                      运行此节点
                    </MenuItem>
                  )}
                  <MenuItem
                    icon={Copy}
                    onClick={() => {
                      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === menuNode.id })));
                      nodesRef.current = nodesRef.current.map((n) => ({ ...n, selected: n.id === menuNode.id }));
                      if (copy()) paste();
                      setMenu(null);
                    }}
                  >
                    创建副本
                  </MenuItem>
                  <MenuItem icon={Trash2} danger onClick={() => (setMenu(null), deleteNodes([menuNode.id]))}>
                    删除节点
                  </MenuItem>
                </>
              )
            )}
          </div>
        )}

        {/* 空画布引导 */}
        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="pointer-events-auto max-w-sm rounded-2xl border border-border bg-elevated/95 p-6 text-center shadow-float backdrop-blur-md">
              <div className="mx-auto mb-3 grid size-11 place-items-center rounded-2xl bg-pill text-fg">
                <Workflow className="size-5 text-accent" strokeWidth={1.75} />
              </div>
              <h2 className="text-sm font-semibold text-fg">从左侧拖入节点开始编排</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-fg-2">
                将商品与风格模板连到「生成」节点出图，串联精修与视频节点，最后连到「导出」。双击画布空白处或从端口拖线亦可快捷添加。
              </p>
              <button
                type="button"
                onClick={loadStarter}
                className="mt-4 inline-flex h-8.5 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
              >
                <Sparkles className="size-3.5" strokeWidth={2} />
                加载标准电商示例
              </button>
            </div>
          </div>
        )}

        {notice && (
          <div role="status" className="fade-in absolute top-16 left-1/2 z-20 -translate-x-1/2 rounded-full border border-border bg-elevated px-4 py-2 text-xs text-fg shadow-float">
            {notice}
          </div>
        )}

        {/* 移动端小屏轻量提示 */}
        <div className="pointer-events-none absolute right-3 bottom-3 z-10 hidden max-md:block">
          <span className="rounded-full border border-border bg-elevated/90 px-3 py-1 text-[11px] text-fg-2 shadow-float backdrop-blur">
            复杂连线建议在桌面宽屏操作
          </span>
        </div>
      </div>

      {/* 右侧停靠栏：当前画布产物抽屉（Flex 独立分栏，零压盖画布与底部操作台） */}
      {assetDrawerOpen && (
        <aside className="fade-in z-20 flex h-full w-[292px] shrink-0 flex-col border-l border-line bg-panel p-3.5 max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:shadow-float">
          <div className="flex items-center justify-between border-b border-line pb-2.5">
            <div>
              <div className="text-xs font-semibold text-fg">当前画布产物 ({canvasOutputs.length})</div>
              <div className="text-[11px] text-fg-3">一键打包导出或标星沉淀</div>
            </div>
            <button
              type="button"
              onClick={() => setAssetDrawerOpen(false)}
              aria-label="关闭资产抽屉"
              className="grid size-7 place-items-center rounded-lg text-fg-2 hover:bg-hover hover:text-fg"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="thin-scroll flex-1 overflow-y-auto py-3">
            {canvasOutputs.length === 0 ? (
              <div className="py-12 text-center text-xs text-fg-3">运行画布节点后，成片将自动汇聚于此</div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {canvasOutputs.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setPreviewing({ url: item.url, title: item.label })}
                    className="group relative cursor-pointer overflow-hidden rounded-xl border border-border bg-card"
                  >
                    <div className="aspect-square overflow-hidden bg-surface">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={item.type === "video" ? item.posterUrl ?? item.url : item.url} alt="" className="size-full object-cover" />
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void starResult(item.id);
                      }}
                      title="标星沉淀至资产中心"
                      className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:text-accent"
                    >
                      <Star className="size-3" />
                    </button>
                    <div className="truncate px-2 py-1 text-[11px] text-fg-2">{item.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={canvasOutputs.length === 0}
            onClick={() => setExporting(canvasOutputs.map((x) => x.id))}
            className="h-8.5 w-full shrink-0 rounded-xl bg-cta-bg text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:opacity-35"
          >
            打包导出全部成片
          </button>
        </aside>
      )}

      {/* 右侧停靠栏：工作流发布面板（Flex 独立分栏，零压盖画布与底部操作台） */}
      {panel && (
        <WorkflowPanel
          graph={graphNow}
          lookups={lookups}
          templateById={templateById}
          draft={panel.draft}
          onChange={(draft) => setPanel((p) => p && { ...p, draft, done: false, error: null })}
          published={published}
          dirty={dirty}
          busy={panel.busy}
          error={panel.error}
          done={panel.done}
          onPublish={() => void publish()}
          onClose={() => setPanel(null)}
          onLocate={focusNode}
        />
      )}
      </div>

      {picking && (
        <AssetPicker
          onClose={() => setPicking(null)}
          onPick={(a) => {
            update(picking, { ref: { kind: "result", id: a.id, url: a.url } });
            setPicking(null);
          }}
        />
      )}

      {previewing && <Preview {...previewing} onClose={() => setPreviewing(null)} />}

      <ExportDialog
        open={exporting !== null}
        onClose={() => setExporting(null)}
        count={exporting?.length ?? 0}
        videoCount={exporting ? [...tasks.values()].flatMap((t) => t.results).filter((r) => r.type === "video" && exporting.includes(r.id)).length : 0}
        presets={presets}
        onExport={(c) => {
          const f = exportForm.current;
          if (!f || !exporting) return;
          (f.elements.namedItem("resultIds") as HTMLInputElement).value = exporting.join(",");
          (f.elements.namedItem("presets") as HTMLInputElement).value = c.presets.join(",");
          (f.elements.namedItem("fit") as HTMLInputElement).value = c.fit;
          (f.elements.namedItem("layoutId") as HTMLInputElement).value = c.layoutId ?? "";
          f.submit();
          setExporting(null);
        }}
      />
      <form ref={exportForm} method="post" action="/api/exports" target="canvas-export-frame" className="hidden">
        <input type="hidden" name="resultIds" />
        <input type="hidden" name="presets" />
        <input type="hidden" name="fit" />
        <input type="hidden" name="layoutId" />
      </form>
      <iframe name="canvas-export-frame" title="导出" className="hidden" />
    </CanvasContext.Provider>
  );
}

function MenuItem({ icon: ItemIcon, danger, onClick, children }: { icon: LucideIcon; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex h-8 w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-medium transition-colors hover:bg-hover ${danger ? "text-danger" : "text-fg"}`}
    >
      <ItemIcon className={`size-3.5 ${danger ? "" : "text-fg-2"}`} strokeWidth={1.75} />
      {children}
    </button>
  );
}

function AssetPicker({ onClose, onPick }: { onClose: () => void; onPick: (a: AssetView) => void }) {
  const [scope, setScope] = useState<"mine" | "team">("mine");
  const [items, setItems] = useState<AssetView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (s: "mine" | "team", cursor?: string | null) => {
    setLoading(true);
    const r = await api<{ items: AssetView[]; next: string | null }>(`/api/assets?scope=${s}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    setLoading(false);
    if (!r.ok) return;
    setItems((prev) => (cursor ? [...prev, ...r.data.items] : r.data.items));
    setNext(r.data.next);
  }, []);

  useEffect(() => {
    void load(scope);
  }, [scope, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="从资产中心选图"
      className="fixed inset-0 z-50 grid place-items-center bg-backdrop p-4 backdrop-blur-xs"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="flex max-h-[82dvh] w-[min(780px,100%)] flex-col rounded-2xl border border-border bg-elevated shadow-float">
        <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[15px] font-semibold text-fg">从资产中心选图</h2>
          <div role="radiogroup" className="grid grid-cols-2 gap-0.5 rounded-full bg-pill p-0.5">
            {(["mine", "team"] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={scope === s}
                onClick={() => setScope(s)}
                className={`h-6.5 rounded-full px-3 text-xs font-medium transition-colors ${scope === s ? "bg-pill-active text-fg shadow-xs" : "text-fg-2 hover:text-fg"}`}
              >
                {s === "mine" ? "我的" : "团队"}
              </button>
            ))}
          </div>
          <span className="flex-1" />
          <button type="button" onClick={onClose} aria-label="关闭" className="grid size-8 place-items-center rounded-lg text-fg-2 hover:bg-hover hover:text-fg">
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="overflow-y-auto p-4">
          {items.length === 0 && !loading ? (
            <p className="py-16 text-center text-[13px] text-fg-3">还没有作品</p>
          ) : (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2.5">
              {items.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => onPick(a)} className="group block w-full text-left">
                    <span className="checker block aspect-square overflow-hidden rounded-lg ring-accent group-hover:ring-2">
                      {/* eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files */}
                      <img src={a.url} alt="" loading="lazy" className="size-full object-contain" />
                    </span>
                    <span className="mt-1 block truncate text-[11px] text-fg-2">
                      {a.sku ?? "未关联商品"} · {a.templateName ?? a.tool}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {next && (
            <div className="mt-4 text-center">
              <button type="button" disabled={loading} onClick={() => load(scope, next)} className="h-8 rounded-lg border border-border px-3 text-xs text-fg-btn hover:bg-hover disabled:opacity-50">
                {loading ? "加载中…" : "加载更多"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Preview({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} onClick={onClose} className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-6">
      <div className="checker overflow-hidden rounded-xl">
        {/* eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files */}
        <img src={url} alt={title} className="block max-h-[calc(100dvh-48px)] max-w-[calc(100vw-48px)] object-contain" />
      </div>
    </div>
  );
}
