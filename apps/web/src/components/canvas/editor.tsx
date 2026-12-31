"use client";

import "@xyflow/react/dist/style.css";
import "./canvas.css";
import "./film/film.css";
import { AudioPanel, recentSoundMode } from "./film/audio";
import { SoundDock, type SoundTool } from "./film/sound-dock";
import { MovieEditor, type FilmMode } from "./film/editor";
import { type AudioData, type MovieData, fitsTimeline, sequence } from "./graph";
import { takePlayback,type Source, makeClip, spoken, captionsFor } from "./film/media";
import { Modal } from "../library/parts";
import { Lightbox } from "../assets/lightbox";
import { ReviewInbox } from "../library/review-inbox";
import { Works, Compare, type Shelf } from "./works";
import { collectWorks, type Work } from "./results";
import { Colors, GroupForm, GroupFrame, arrangeGroup, groupOf, loadGroups } from "./groups";
import { Side } from "./side";
import { formatDuration } from "../video-tile";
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
  useStoreApi,
  useViewport,
  type OnConnectStart,
  type Connection,
  ViewportPortal,
  type FinalConnectionState,
  type IsValidConnection,
  type Viewport,
} from "@xyflow/react";
import {
  ArrowLeft,
  CircleAlert,
  Loader2,
  Plus,
  Minus,
  ListTree,
  FolderPlus,
  List,
  Check,
  Search,
  Pencil,
  Map as MapIcon,
  ChevronDown,
  Copy,
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  AudioLines, Film, Clapperboard,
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
import { QuickSkills } from "../library/skills";
import { renderPrompt } from "@/lib/library";
import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { AssetView, ResultView, ExportPresetView, ModelView, ProductView, TaskView, TemplateView } from "@/lib/types";
import { ExportDialog } from "../export-dialog";
import { ThemeToggle } from "../theme-toggle";
import { useToolRail } from "../use-tool-rail";
import { toast } from "../toast";
import { Blocks } from "lucide-react";
import { useLibrary } from "../library/context";
import { CreativeTools, accepts, type CreativeState, type Material, type Branch } from "./creative-tools";
import { taskLabel } from "../edit/process";
import { editSourceParam } from "@/lib/edit-source";
import { CanvasContextDock } from "./context-dock";
import { CanvasContext, type CanvasContextValue, type RunInfo } from "./context";
import {
  bindSubjects,imageBinding, matchAngle, type AngleRef,
  MAX_HISTORY,
  MAX_REFS,
  availablePosition,
  byPosition,
  currentTask,
  outputOf,
  type CanvasEdge as Edge,
  type ImageRef,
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
import { linkHit, linkIssue, LinkPreview, replacementLabel, type LinkStart } from "./connections";
import { WorkflowPanel, type PublishedWorkflow, type WorkflowDraft } from "./workflow-panel";
import { workflowScope, graphKey, initialForm, type WorkflowForm } from "@feiai/core/canvas-workflow";
import type { NodeRole } from "./context";

export interface CanvasEditorProps {
  canvas: { id: string; name: string; graph: { nodes: unknown[]; edges: unknown[]; viewport?: Viewport } };
  products: ProductView[];
  templates: TemplateView[];
  models: ModelView[];
  presets: ExportPresetView[];
  /** 这个画布发布过的工作流 */
  groupWorkflows?: (NonNullable<CanvasEditorProps["workflow"]> & { scope: string })[];
  workflow: {
    id: string;
    name: string;
    description: string;
    version: number;
    form: WorkflowForm;
    graph: { nodes: unknown[]; edges: unknown[] };
  } | null;
}

const ICONS: Record<NodeKind, LucideIcon> = {
  product: Package,
  template: Layers,
  prompt: Type,
  image: ImageIcon,
  generate: Sparkles,
  edit: Wand2,
  audio:AudioLines, movie:Clapperboard,
  media: Film,
  video: Film,
  export: Download,
};

const PRIMARY_RAIL_ITEMS = [
  ["product", "商品输入"],
  ["image", "参考图片"],
  ["generate", "图片生成"],
  ["video", "视频生成"],
  ["audio", "音频创作"],
] as const;

const MORE_RAIL_ITEMS = [
  ["template", "风格模板"],
  ["prompt", "提示词"],
  ["edit", "图片编辑"],
  ["export", "多平台导出"],
] as const;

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
      ["拖线到节点", "直接连接"],
      ["拖线到空白处", "添加节点"],
      ["选中连线", "拖动端点改接"],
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
function temporarySound(n: FlowNode) {
  return n.type === "audio" && !n.data.versions.length && n.data.draft?.forms.length === 0;
}

function toGraph(nodes: FlowNode[], edges: Edge[]) {
  const temporary = new Set(nodes.filter(temporarySound).map((n) => n.id));
  if (temporary.size) {
    nodes = nodes.filter((n) => !temporary.has(n.id));
    edges = edges.filter((e) => !temporary.has(e.source) && !temporary.has(e.target));
  }
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label,
      ...groupOf(n),
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      data: n.data,
    })) as FlowNode[],
    edges: edges.map((e) => ({
      id: e.id,
      purpose: e.purpose,
      subjectId:e.subjectId,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    })),
  };
}

function copyMovie(data: MovieData, ids: Map<string, string>): MovieData {
  return {
    ...data,
    versions: [],
    bindings: data.bindings?.flatMap((id) => ids.get(id) ?? []),
    clips: data.clips.map((c) => ({ ...c, source: c.source ? ids.get(c.source) : undefined })),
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
      from?: LinkStart;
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

function Editor({ canvas, products, templates, models, presets, workflow, groupWorkflows = [] }: CanvasEditorProps) {
  const router = useRouter();
  const rf = useReactFlow<FlowNode, Edge>();
  const wrapper = useRef<HTMLDivElement>(null);

  const [initialNodes] = useState(() => loadGroups(canvas.graph.nodes as FlowNode[]).map((n):FlowNode=>{
    const binding = imageBinding(n,canvas.graph.edges as Edge[]);
    return binding && n.type==="image" ? {...n,data:{binding}} : n;
  }));
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>((bindSubjects(initialNodes,canvas.graph.edges as Edge[]) as Edge[]).map(withClass));
  const viewportKey = "feiai.viewport." + canvas.id;
  const [viewport] = useState<Viewport | undefined>(() => {
    try {
      return JSON.parse(localStorage.getItem(viewportKey) ?? "null") ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [folded, setFolded] = useState<string[]>([]);
  const [grids, setGrids] = useState<string[]>([]);
  const [activeGroup, setActiveGroup] = useState("");
  const [groupAction, setGroupAction] = useState<"create" | "manage" | "layout" | "copy" | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [shelf, setShelf] = useState<Shelf>({ expanded: false });
  const [derived, setDerived] = useState<Map<string, AssetView>>(new Map());
  const [reviewAsset, setReviewAsset] = useState<AssetView>();
  const [reviewOpen, setReviewOpen] = useState(true);
  const [planDialog, setPlanDialog] = useState<{ mode: RunMode; ids: string[] } | null>(null);
  const [folders, setFolders] = useState<Record<string, string>>({});
  const [replacement, setReplacement] = useState<Work>();
  const [versions, setVersions] = useState(
    () => new Map(groupWorkflows.map((w) => [w.scope, { ...w, key: graphKey(w.graph as ReturnType<typeof toGraph>) } as PublishedWorkflow])),
  );
  const [name, setName] = useState(canvas.name);
  const [tasks, setTasks] = useState<Map<string, TaskView>>(new Map());
  const [submitting, setSubmitting] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [previewing, setPreviewing] = useState<{ url: string; title: string; items?: ResultView[]; resultId?: string; nodeId?: string } | null>(null);
  const [selectLockNode, setSelectLockNode] = useState<string | null>(null);
  const [staged, setStaged] = useState<FlowNode[]>([]);
  const [references, setReferences] = useState<string[]>([]);
  const [assetDrawerOpen, setAssetDrawerOpen] = useState(false);
  const [tab, setTab] = useState<"目录" | "画布作品" | "团队资产">("目录");
  const [creative, tools] = useState<CreativeState>();
  const [moreNodes, setMoreNodes] = useState(false);
  const [audioPanel, setAudioPanel] = useState<{node: string; tool?: SoundTool; editing?: boolean}>();
  const [movie,setMovie]=useState<{id:string;mode:FilmMode;auto?:boolean;source?:string}>();
  const rail = useToolRail(!!creative || moreNodes || !!audioPanel || !!movie);
  const { data: library } = useLibrary();
  const [idea, setIdea] = useState("");
  const [startSkills, setStartSkills] = useState(false);
  const [skillTarget, setSkillTarget] = useState<string>();
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("全部");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [naming, setNaming] = useState<{ ids: string[]; group: boolean; name: string } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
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
  const [panel, setPanel] = useState<{ groupId?: string; draft: WorkflowDraft; busy: boolean; error: string | null; done: boolean } | null>(null);

  // 回调里需要最新的值，用 ref 避免闭包拿到旧数据
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const tasksRef = useRef(tasks);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  tasksRef.current = tasks;

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const templateById = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);
  const [angles,setAngles] = useState(new Map<string,AngleRef[]>());
  const angleTargets = useMemo(() => {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const targets = new Set<string>();
    for (const edge of edges) {
      const src = byId.get(edge.source);
      if (src?.type === "image" && src.data.binding) targets.add(edge.target);
    }
    const linked = new Map<string, string>();
    for (const edge of edges) {
      if (!targets.has(edge.target) || portOf(edge.targetHandle) !== "product") continue;
      const p = byId.get(edge.source);
      if (p?.type === "product" && p.data.productId) linked.set(edge.target, p.data.productId);
    }
    return linked;
  }, [nodes, edges]);
  const angleIds = [...new Set(angleTargets.values())].sort().join(",");
  useEffect(()=>{
    if (!angleIds) return;
    let cancelled=false;
    function refresh() {
      for (const pid of angleIds.split(",")) void api<{items:AngleRef[]}>("/api/products/"+pid+"/references").then(r=>{
        if (cancelled) return;
        setAngles(old=>new Map(old).set(pid,r.ok?r.data.items:[]));
        if(!r.ok) setNotice("商品参考图读取失败，请刷新重试");
      });
    }
    refresh();
    window.addEventListener("focus",refresh);
    return ()=>{cancelled=true;window.removeEventListener("focus",refresh)};
  },[angleIds,!!creative]);
  const angleImages = useMemo(()=>{
    const byId = new Map(nodes.map(n=>[n.id,n]));
    const images = new Map<string,string>();
    for(const e of edges){
      const n=byId.get(e.source);
      if(n?.type!=="image"||!n.data.binding)continue;
      const ref=matchAngle(n.data.binding,angleTargets.get(e.target),angles);
      if(ref?.url)images.set(n.id,ref.url);
    }
    return images;
  },[nodes,edges,angles,angleTargets]);
  const lookups: Lookups = useMemo(
    () => ({ products: productById, templates: templateById, models, tasks, references:angles }),
    [productById, templateById, models, tasks, angles],
  );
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
    const ids = [...new Set(nodesRef.current.flatMap((n) => (isGen(n) ? [...n.data.taskIds].reverse() : [])))];
    for (let i = 0; i < ids.length; i += 100) {
      const chunk=ids.slice(i,i+100);
      void api<{tasks:TaskView[]}>("/api/tasks?ids="+chunk.join(",")).then(r=>{
        if(!r.ok)return setNotice("历史记录加载失败，请刷新重试");
        mergeTasks(r.data.tasks);
        if(r.data.tasks.length<chunk.length)setNotice("部分历史版本已失效，可从团队资产重新引用，或在来源节点重新生成");
      });
    }
  }, [mergeTasks]);

  const [filmService, setFilmService] = useState<{online: boolean; demo?: boolean}>();
  const filmRefresh = useRef(0);
  const refreshFilms = useCallback(async () => {
    const request = ++filmRefresh.current;
    const res = await api<{ online: boolean; demo?: boolean; jobs: TaskView[] }>("/api/films?canvas=" + canvas.id);
    if (request !== filmRefresh.current) return;
    if (!res.ok) {
      setFilmService(undefined);
      setNotice("合成队列暂时无法连接，请稍后刷新");
      return;
    }
    setFilmService({ online: res.data.online, demo: res.data.demo });
    if (res.data.jobs.length) mergeTasks(res.data.jobs);
  }, [canvas.id, mergeTasks]);
  const hasMovie = nodes.some(n => n.type === "movie");
  const exportingFilm = movie?.mode === "export";
  useEffect(() => {
    if (!hasMovie) return;
    void refreshFilms();
    if (!exportingFilm) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refreshFilms();
    }, 30000);
    return () => clearInterval(timer);
  }, [hasMovie, exportingFilm, refreshFilms]);

  const filmJobs = useMemo(() => {
    const latest = new Map<string, TaskView>();
    for (const task of tasks.values()) {
      if (!task.filmNode) continue;
      const prior = latest.get(task.filmNode);
      if (!prior || task.createdAt >= prior.createdAt) latest.set(task.filmNode, task);
    }
    return latest;
  }, [tasks]);
  const attachFilm = useCallback((node: string, result: string) => {
    setNodes(list => list.map(n => {
      if (n.id !== node || n.type !== "movie" || n.data.versions.includes(result)) return n;
      return { ...n, data: { ...n.data, versions: [...n.data.versions, result].slice(-20) } };
    }));
  }, [setNodes]);
  const attachedFilms = useRef(new Set<string>());
  useEffect(() => {
    for (const task of tasks.values()) {
      const result = task.results[0];
      if (!task.filmNode || task.status !== "succeeded" || !result || attachedFilms.current.has(task.id)) continue;
      attachedFilms.current.add(task.id);
      attachFilm(task.filmNode, result.id);
    }
  }, [tasks, attachFilm]);

  const activeIds = useMemo(() => [...tasks.values()].filter(isActive).map((t) => t.id), [tasks]);
  useEffect(() => {
    if (activeIds.length === 0) return;
    const timer = setInterval(async () => {
      for (let i = 0; i < activeIds.length; i += 100) {
        const r = await api<{ tasks: TaskView[] }>(`/api/tasks?ids=${activeIds.slice(i, i + 100).join(",")}`);
        if (!r.ok) return;
        mergeTasks(r.data.tasks);
        // 有任务结束（成功会扣费确认，失败会退额度），刷新页头的额度
        if (r.data.tasks.some((t) => !isActive(t))) router.refresh();
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [activeIds, mergeTasks, router]);

  // ---------- 自动保存 ----------
  const serialized = useMemo(() => JSON.stringify(toGraph(nodes, edges)), [nodes, edges]);
  const lastSaved = useRef(serialized);
  const pendingSave = useRef(Promise.resolve(true));
  const persist = useCallback(
    (value: string) => {
      pendingSave.current = pendingSave.current.then(async () => {
        if (lastSaved.current === value) {
          setSaveState("saved");
          return true;
        }
        setSaveState("saving");
        const res = await api("/api/canvases/" + canvas.id, { method: "PATCH", body: { graph: JSON.parse(value) } });
        if (!res.ok) {
          setSaveState("error");
          setNotice("保存失败：" + res.error);
          return false;
        }
        lastSaved.current = value;
        setSaveState(JSON.stringify(toGraph(nodesRef.current, edgesRef.current)) === value ? "saved" : "dirty");
        return true;
      });
      return pendingSave.current;
    },
    [canvas.id],
  );
  useEffect(() => {
    if (serialized === lastSaved.current && saveState !== "saving") {
      setSaveState("saved");
      return;
    }
    setSaveState("dirty");
    const timer = setTimeout(() => void persist(serialized), 700);
    return () => clearTimeout(timer);
  }, [serialized, persist]);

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
  const [initialSnapshot] = useState(() => snapshotOf(nodes, edges));
  const history = useRef<{ stack: Snapshot[]; index: number }>({ stack: [initialSnapshot], index: 0 });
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
    (id: string, patch: Partial<FlowNode["data"]>) => {
      if("ref" in patch)setEdges(es=>bindSubjects(nodesRef.current,es.map(e=>e.source===id?{...e,subjectId:undefined}:e)) as Edge[]);
      setNodes((ns) =>
        ns.map((n) =>
          n.id === id
            ? ({ ...n, data: { ...n.data, ...(n.type === "image" && "ref" in patch ? { derived: undefined } : {}), ...patch } } as FlowNode)
            : n,
        ),
      );
    },
    [setNodes,setEdges],
  );

  const centerOfView = useCallback(() => {
    const r = wrapper.current?.getBoundingClientRect();
    const c = rf.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 800) / 2, y: (r?.top ?? 0) + (r?.height ?? 600) / 2 });
    return { x: c.x - 115, y: c.y - 120 };
  }, [rf]);

  const addNode = useCallback(
    (kind: NodeKind, at?: { x: number; y: number }, data?: FlowNode["data"], parent?: FlowNode) => {
      setActiveGroup("");
      const node = {
        ...groupOf(parent),
        id: newId(kind),
        type: kind,
        position: availablePosition(nodesRef.current, at ?? centerOfView(), kind === "audio" ? 124 : 360),
        data: data ?? defaultData(kind),
        selected: true,
      } as FlowNode;
      setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), node]);
      return node.id;
    },
    [centerOfView, setNodes],
  );

  const [linking, setLinking] = useState<(LinkStart & { previous?: string }) | null>(null);
  const reconnecting = useRef<Edge | null>(null);
  const linkCancelled = useRef(false);
  const flowStore = useStoreApi<FlowNode, Edge>();

  const isValidConnection: IsValidConnection<Edge> = useCallback((c) => {
    const port = portOf(c.sourceHandle);
    if (!port || port !== c.targetHandle) return false;
    const source = nodesRef.current.find((n) => n.id === c.source);
    const target = nodesRef.current.find((n) => n.id === c.target);
    const rest = edgesRef.current.filter((e) => e.id !== reconnecting.current?.id);
    return !!source && !!target && !linkIssue(source, target, port, rest);
  }, []);

  const connect = useCallback(
    (c: Connection, previous?: Edge) => {
      const port = portOf(c.targetHandle);
      if (!port || port !== c.sourceHandle) return;
      if (previous && c.source === previous.source && c.target === previous.target) return;
      const source = nodesRef.current.find((n) => n.id === c.source);
      const target = nodesRef.current.find((n) => n.id === c.target);
      const rest = edgesRef.current.filter((e) => e.id !== previous?.id);
      // 快捷创建的节点可能还没进入 React 的下一帧，已有节点间的连接要完整校验。
      if (source && target) {
        const issue = linkIssue(source, target, port, rest);
        if (issue) return toast(issue);
      }
      if (target) {
        const replaced = replacementLabel(target, port, rest);
        if (replaced) toast(`已替换${replaced}，可撤销`);
      }
      record();
      setEdges((eds) => {
        const kept = eds.filter(
          (e) => e.id !== previous?.id && (isMultiInput(port, target?.type) || e.target !== c.target || e.targetHandle !== port),
        );
        if (wouldCycle(kept, c.source, c.target)) return eds;
        const edge = withClass({ ...c, id: `e-${c.source}-${c.target}-${port}`, purpose: previous?.purpose, subjectId: previous?.source === c.source ? previous.subjectId : undefined });
        if (!previous) return addEdge(edge, kept);
        // 保持多张参考图的顺序和用途。
        const index = eds.findIndex((e) => e.id === previous.id);
        return bindSubjects(nodesRef.current, [...kept.slice(0, index), edge, ...kept.slice(index)]) as Edge[];
      });
    },
    [record, setEdges],
  );

  const onConnectStart: OnConnectStart = useCallback((_, { nodeId, handleId, handleType }) => {
    const port = portOf(handleId);
    if (!nodeId || !port || !handleType) return;
    linkCancelled.current = false;
    setMenu(null);
    setLinking({ nodeId, port, handleType, previous: reconnecting.current?.id });
  }, []);

  const flowNodes = useMemo(() => {
    if (!linking && !folded.length && !angleIds) return nodes;
    const from = nodes.find((n) => n.id === linking?.nodeId);
    const rest = edges.filter((e) => e.id !== linking?.previous);
    return nodes.map((n) => {
      if (n.groupId && folded.includes(n.groupId)) return { ...n, hidden: true };
      if(n.type==="image" && n.data.binding) n={...n,data:{...n.data,angleUrl:angleImages.get(n.id)}} as FlowNode;
      if (!from || !linking) return n;
      const [source, target] = linking.handleType === "source" ? [from, n] : [n, from];
      const port = linking.handleType === "target" && !linking.previous ? (source.type==="media"?derived.get(source.data.id)?.type:NODE_PORTS[source.type].output) : linking.port;
      if (!port || linkIssue(source, target, port, rest)) return n;
      const replacing = replacementLabel(target, port, rest);
      return { ...n, className: "cv-linkable" + (replacing ? " cv-link-replace" : "") };
    });
  }, [nodes, edges, folded, linking, angleImages,angleIds,derived]);

  const onConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
      setLinking(null);
      const previous = reconnecting.current;
      reconnecting.current = null;
      if (linkCancelled.current || state.isValid || event.type === "touchcancel" || !state.fromHandle || !state.fromNode || !wrapper.current) return;
      const port = portOf(state.fromHandle.id);
      const point = "changedTouches" in event ? event.changedTouches[0] : event;
      if (!port || !point) return;
      const { clientX: x, clientY: y } = point;
      const hit = linkHit(wrapper.current, x, y);
      const nodeId = state.fromNode.id;
      const handleType = state.fromHandle.type;
      const other = hit?.getAttribute("data-id");
      if (other) {
        const [source, target] = handleType === "source" ? [nodeId, other] : [other, nodeId];
        const upstream = nodesRef.current.find((n) => n.id === source);
        const output = handleType === "target" && !previous && upstream ? (upstream.type==='media'?derived.get(upstream.data.id)?.type:NODE_PORTS[upstream.type].output) : port;
        if (!output) return toast("这个节点没有可连接的输出");
        connect({ source, target, sourceHandle: output, targetHandle: output }, previous ?? undefined);
      } else if (!previous && hit?.matches(".react-flow__pane")) {
        const kinds = NODE_KINDS.filter((k) => (handleType === "source" ? NODE_PORTS[k].inputs.includes(port) : NODE_PORTS[k].output === port));
        openAddMenu(x, y, kinds, { nodeId, handleType, port });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connect,derived],
  );

  function openAddMenu(clientX: number, clientY: number, kinds: NodeKind[], from?: Extract<Menu, { kind: "add" }>["from"]) {
    const r = wrapper.current?.getBoundingClientRect();
    if (!r || kinds.length === 0) return;
    setMenu({
      kind: "add",
      x: Math.min(clientX - r.left, r.width - 180),
      y: Math.max(12, Math.min(clientY - r.top, r.height - 42 - (kinds.length + (from ? 3 : 0)) * 34)),
      at: rf.screenToFlowPosition({ x: clientX, y: clientY }),
      kinds,
      from,
    });
  }

  function addFromMenu(m: Extract<Menu, { kind: "add" }>, kind: NodeKind, templateId?: string) {
    // 从输出端口拖出来的，新节点放在右边、端口对齐；从输入端口拖出来的放在左边
    const at = m.from?.handleType === "target" ? { x: m.at.x - 260, y: m.at.y - 24 } : { x: m.at.x, y: m.at.y - 24 };
    if (kind === "audio") {
      const id = createSound(at, nodes.find(n => n.id === m.from?.nodeId));
      if (id && m.from) connect({source:id,sourceHandle:"audio",target:m.from.nodeId,targetHandle:"audio"});
      return id;
    }
    if (
      m.from?.handleType === "target" &&
      m.from.port === "image" &&
      nodes.find((n) => n.id === m.from?.nodeId)?.type === "generate" &&
      refSources(m.from.nodeId).length >= MAX_REFS
    ) {
      setNotice("最多引用 4 张图片");
      setMenu(null);
      return;
    }
    const id = addNode(
      kind,
      at,
      undefined,
      nodes.find((n) => n.id === m.from?.nodeId),
    );
    if(kind==="movie")setMovie({id,mode:"quick"});
    if (m.from) {
      const { nodeId, handleType, port } = m.from;
      connect(
        handleType === "source"
          ? { source: nodeId, sourceHandle: port, target: id, targetHandle: port }
          : { source: id, sourceHandle: port, target: nodeId, targetHandle: port },
      );
    }
    if (templateId) {
      const source = newId("template");
      setNodes((ns) => [
        ...ns,
        { id: source, type: "template", position: availablePosition(ns, { x: at.x - 320, y: at.y + 195 }, 140), data: { templateId } },
      ]);
      connect({ source, target: id, sourceHandle: "template", targetHandle: "template" });
    }
    setMenu(null);
    return id;
  }

  // ---------- 复制 / 粘贴 ----------

  const copy = useCallback(() => {
    const sel = nodesRef.current.filter((n) => n.selected);
    if (sel.length === 0) return false;
    const ids = new Set(sel.map((n) => n.id));
    const clip: Clip = {
      nodes: toGraph(sel.map(stripRun), []).nodes,
      edges: toGraph(
        [],
        edgesRef.current.filter((e) => ids.has(e.source) && ids.has(e.target)),
      ).edges,
    };
    try {
      localStorage.setItem(CLIP_KEY, JSON.stringify(clip));
    } catch {
      // 存不下就只能在本页粘贴
    }
    clipRef.current = clip;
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
    const xs = clip.nodes.map((n) => n.position.x);
    const width = Math.max(...xs) - Math.min(...xs) + 320;
    let offset = width;
    const existing = nodesRef.current;
    while (
      clip.nodes.some((n) =>
        existing.some((old) => Math.abs(old.position.x - n.position.x - offset) < 275 && Math.abs(old.position.y - n.position.y) < 400),
      )
    )
      offset += width;
    const clonedGroups = new Map(clip.nodes.filter((n) => n.groupId).map((n) => [n.groupId, newId("group")]));
    const groups = new Set(existing.map((n) => n.section));
    let suffix = 1;
    while (clip.nodes.some((n) => n.section && groups.has(n.section.slice(0, 46) + " 副本 " + suffix))) suffix++;
    const idMap = new Map(clip.nodes.map((n) => [n.id, newId(n.type)]));
    const added = clip.nodes
      .filter((n) => n.type==="media" || (NODE_KINDS as string[]).includes(n.type))
      .map(
        (n) =>
          ({
            ...n,
            id: idMap.get(n.id)!,
            data:n.type==='movie'?copyMovie(n.data,idMap):n.data,
            groupId: clonedGroups.get(n.groupId),
            section: n.section ? n.section.slice(0, 46) + " 副本 " + suffix : undefined,
            position: { x: n.position.x + offset, y: n.position.y },
            selected: true,
          }) as FlowNode,
      );
    const addedEdges = clip.edges.flatMap((e) => {
      const source = idMap.get(e.source);
      const target = idMap.get(e.target);
      return source && target ? [withClass({ ...e, id: `e-${source}-${target}-${e.targetHandle}`, source, target })] : [];
    });
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...added]);
    setEdges((es) => [...es, ...addedEdges]);
    if (added.length > 1) requestAnimationFrame(() => void rf.fitView({ nodes: added, padding: 0.25, maxZoom: 1, duration: 250 }));
  }, [setNodes, setEdges, rf]);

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
      setActiveGroup("");
      setFolded((old) => old.filter((g) => g !== nodesRef.current.find((n) => n.id === id)?.groupId));
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
      requestAnimationFrame(() => void rf.fitView({ nodes: [{ id }], duration: 300, maxZoom: 1 }));
    },
    [rf, setNodes],
  );

  const submit = useCallback(
    async (mode: RunMode, nodeIds: string[] = [], confirmed = false) => {
      if (selectLockNode || previewing || picking || naming || exporting || submitting.size) return;
      const ns = nodesRef.current;
      const es = edgesRef.current;
      const { run: plan, skipped } = planRun(ns, es, lookupsRef.current, mode, nodeIds);
      if (plan.length === 0) {
        if (skipped[0]) {
          const missing = es
            .filter((e) => e.target === skipped[0])
            .map((e) => ns.find((n) => n.id === e.source))
            .find(
              (n) =>
                (n?.type === "product" && !n.data.productId) ||
                (n?.type === "image" && !n.data.ref) ||
                (n?.type === "template" && !n.data.templateId),
            );
          focusNode(missing?.id ?? skipped[0]);
          setNotice(`生成节点：${resolveInputs(skipped[0], ns, es, lookupsRef.current).problems[0] ?? "无法运行"}`);
        } else setNotice(mode === "changed" ? "所有生成节点都是最新的" : "没有可以运行的生成节点");
        return;
      }
      const pending = new Set(plan);
      const cost = plan.reduce((sum, id) => sum + resolveInputs(id, ns, es, lookupsRef.current, pending).cost, 0);
      if (
        !confirmed &&
        (plan.length > 1 ||
          skipped.length ||
          mode === "all" ||
          (mode !== "nodes" && nodeIds.length) ||
          ns.some((n) => pending.has(n.id) && n.type === "video"))
      ) {
        setPlanDialog({ mode, ids: nodeIds });
        return;
      }
      setPlanDialog(null);
      setSubmitting((s) => new Set([...s, ...plan]));
      const res = await api<{ runs: { nodeId: string; taskId: string }[]; skipped: string[]; tasks: TaskView[] }>(`/api/canvases/${canvas.id}/run`, {
        body: { graph: toGraph(ns, es), mode, nodeIds, expected: { ids: plan, cost } },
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
    [canvas.id, focusNode, mergeTasks, router, setNodes, selectLockNode, previewing, picking, naming, exporting, submitting],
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
      const siblings = nodesRef.current.filter(
        (n) => n.type === "image" && n.data.ref?.kind === "result" && src && n.position.y > src.position.y,
      ).length;
      const at = src ? { x: src.position.x + (siblings % 4) * 270, y: src.position.y + (src.measured?.height ?? 480) + 40 } : undefined;
      addNode("image", at, { ref: { kind: "result", id: result.id, url: result.url } }, src);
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
      if (creative||movie||audioPanel) return;
      if (e.key === "Escape" && flowStore.getState().connection.inProgress) {
        linkCancelled.current = true;
        flowStore.getState().cancelConnection();
        setLinking(null);
        return;
      }
      if (e.key === "Escape" && (menu || forceOpen)) {
        setMenu(null);
        setForceOpen(false);
        return;
      }
      if (e.defaultPrevented || e.composedPath().some((el) => el instanceof Element && el.getAttribute("role") === "dialog")) return;
      if (e.key === "Escape" && !document.querySelector('[role="dialog"]') && !selectLockNode && !previewing && !naming && !picking && !exporting) {
        if (assetDrawerOpen) setAssetDrawerOpen(false);
        else if (panel) setPanel(null);
        else setActiveGroup("");
      }
      if (
        document.querySelector('[role="dialog"],.cv-expanded') ||
        isTyping(e.target) ||
        selectLockNode ||
        previewing ||
        picking ||
        exporting ||
        naming
      )
        return;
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
  }, [undo, redo, copy, paste, submit, selectLockNode, previewing, picking, exporting, naming, assetDrawerOpen, panel, menu, forceOpen, flowStore, creative,movie,audioPanel]);

  // ---------- 一键自动整理（按 DAG 拓扑分层，可一键撤销） ----------
  const [arrangeBanner, setArrangeBanner] = useState(false);
  const arrangeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const arrangeNodes = useCallback(() => {
    const curNodes = nodesRef.current;
    const curEdges = edgesRef.current;
    if (curNodes.length === 0) return;
    record();

    const layers = new Map<string, FlowNode[]>();
    for (const n of curNodes) {
      const k = n.groupId ?? "";
      if (!layers.has(k)) layers.set(k, []);
      layers.get(k)!.push(n);
    }
    const posMap = new Map<string, { x: number; y: number }>();
    let top = 0;
    for (const list of layers.values()) {
      const pos = arrangeGroup(list, curEdges, "自动");
      const origin = Math.min(...list.map((n) => n.position.y));
      const left = Math.min(...list.map((n) => n.position.x));
      let bottom = top;
      for (const n of list) {
        const p = pos.get(n.id) ?? n.position;
        const y = p.y - origin + top;
        posMap.set(n.id, { x: p.x - left, y });
        bottom = Math.max(bottom, y + (n.measured?.height ?? 320));
      }
      top = bottom + 150;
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
    const primary = newId("group"),
      secondary = newId("group");
    setNodes(
      ns.map((n, i) => ({
        ...n,
        groupId: i < 3 ? primary : secondary,
        section: i < 3 ? "商品主视觉" : "夜景与交付",
        groupColor: i < 3 ? "#8092ac" : "#b498cc",
      })),
    );
    setEdges([link(ids.p, ids.g, "product"), link(ids.t, ids.g, "template"), link(ids.g, ids.g2, "image"), link(ids.g2, ids.e, "image")]);
    setTimeout(() => rf.fitView({ padding: 0.2, duration: 300 }), 50);
  }

  // ---------- 发布为工作流 ----------
  const graphNow = useMemo(() => toGraph(nodes, edges), [nodes, edges]);
  const dirty = !!published && graphKey(graphNow) !== published.key;

  const scopedGraph = useMemo(() => workflowScope(graphNow, panel?.groupId), [graphNow, panel?.groupId]);
  const panelVersion = panel?.groupId ? (versions.get(panel.groupId) ?? null) : published;
  function openPanel(groupId?: string) {
    setMenu(null);
    setForceOpen(false);
    setGroupAction(null);
    setAssetDrawerOpen(false);
    const g = workflowScope(graphNow, groupId);
    const last = groupId ? versions.get(groupId) : published;
    setPanel({
      groupId,
      draft: {
        name: last?.name ?? (groupId ? (nodes.find((n) => n.groupId === groupId)?.section ?? name) : name).slice(0, 40),
        description: last?.description ?? "",
        form: initialForm(g, last?.form ?? null, (id) => templateById.get(id)?.name),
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
    if (!(await persist(JSON.stringify(g)))) {
      setPanel({ ...panel, busy: false, error: "请先保存画布后再发布" });
      return;
    }
    const { draft } = panel;
    const res = await api<{ id: string; version: number }>(`/api/canvases/${canvas.id}/workflow`, {
      body: { groupId: panel.groupId, name: draft.name, description: draft.description, graph: g, form: draft.form },
    });
    if (!res.ok) {
      setPanel((p) => p && { ...p, busy: false, error: res.error });
      const nodeId = res.body?.nodeId;
      if (typeof nodeId === "string") focusNode(nodeId);
      return;
    }
    const version = {
      id: res.data.id,
      version: res.data.version,
      name: draft.name.trim(),
      description: draft.description.trim(),
      form: draft.form,
      key: graphKey(workflowScope(g, panel.groupId)),
    };
    if (panel.groupId) setVersions((old) => new Map(old).set(panel.groupId!, version));
    else setPublished(version);
    setPanel((p) => p && { ...p, busy: false, done: true });
  }

  const roleForm = panel?.draft.form ?? published?.form ?? null;
  const roleOf = useCallback(
    (id: string): NodeRole | null => {
      if (!roleForm) return null;
      if (panel?.groupId && !scopedGraph.nodes.some((n) => n.id === id)) return null;
      const node = nodesRef.current.find((n) => n.id === id);
      if (node?.type === "product") return { tone: "input", label: "批量输入", hint: "批量生产时换成选中的每个商品" };
      const out = roleForm.outputs.find((o) => o.node === id);
      if (out) return { tone: "output", label: `输出 · ${out.label}`, hint: "结果进入选图页的这一列" };
      const fields = roleForm.fields.filter((f) => f.node === id);
      if (fields.length) return { tone: "field", label: `可调 · ${fields.map((f) => f.label).join("、")}`, hint: "批量时可以修改" };
      return null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roleForm, nodes, panel?.groupId, scopedGraph],
  );

  const [panMode, setPanMode] = useState(false);
  const [hideEdges, setHideEdges] = useState(false);

  const refSources = (id: string) =>
    edges.filter((e) => e.target === id && e.targetHandle === "image").sort(byPosition(new Map(nodes.map((n) => [n.id, n]))));
  function chooseReferences(id: string) {
    setAssetDrawerOpen(false);
    setMenu(null);
    setForceOpen(false);
    setStaged([]);
    setReferences(refSources(id).map((e) => e.source));
    setSelectLockNode(id);
  }

  function finishReferences(apply: boolean) {
    if (!selectLockNode) return;
    const target = selectLockNode;
    if (apply) {
      const previous = refSources(target);
      setNodes((ns) => [...ns, ...staged.filter((n) => references.includes(n.id))]);
      setEdges((es) => [
        ...es.filter((e) => e.target !== target || e.targetHandle !== "image"),
        ...references.map(
          (source) =>
            previous.find((e) => e.source === source) ??
            withClass({
              id: `e-${source}-${target}-image`,
              source,
              target,
              sourceHandle: "image",
              targetHandle: "image",
            }),
        ),
      ]);
    }
    setSelectLockNode(null);
    setStaged([]);
    setReferences([]);
    setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === target })));
  }

  const chosenNode = nodes.find((n) => n.id === selectLockNode);
  const singleRef = chosenNode?.type === "video" || chosenNode?.type === "edit";
  function toggleReference(source: string) {
    if (references.includes(source)) setReferences(references.filter((x) => x !== source));
    else if (singleRef) setReferences([source]);
    else if (references.length >= MAX_REFS) setNotice(`最多引用 ${MAX_REFS} 张图片`);
    else setReferences([...references, source]);
  }

  function startSource(kind: "product" | "image") {
    const center = centerOfView();
    let target: string | undefined;
    if (idea.trim()) {
      target = addNode("generate", { ...center, x: center.x + 165 }, { ...defaultData("generate"), prompt: idea });
      setIdea("");
    }
    const source = addNode(kind, { ...center, x: center.x - (target ? 165 : 0) });
    if (target) connect({ source, target, sourceHandle: kind, targetHandle: kind });
    return source;
  }

  function attach(id: string, kind: "product" | "asset" | "upload") {
    const target = nodes.find((n) => n.id === id);
    if (!target) return;
    const port = kind === "product" ? "product" : "image";
    const existing = edges.find((e) => e.target === id && e.targetHandle === port);
    if (existing && port === "product") {
      focusNode(existing.source);
      return;
    }
    if (kind === "asset") {
      setPicking("attach:" + id);
      return;
    }
    if (port === "image" && refSources(id).length >= MAX_REFS) {
      setNotice("最多引用 4 张图片");
      return;
    }
    if (kind === "upload") {
      uploadTarget.current = id;
      uploadInput.current?.click();
      return;
    }
    const source = addNode(port, { x: target.position.x - 316, y: target.position.y });
    connect({ source, target: id, sourceHandle: port, targetHandle: port });
  }

  const eligible = new Set(
    selectLockNode
      ? nodes
          .filter(
            (n) =>
              n.id !== selectLockNode &&
              (n.type === "image" ? n.data.ref : (n.type === "generate" || n.type === "edit") && outputOf(n.data, tasks)) &&
              !wouldCycle(edges, n.id, selectLockNode),
          )
          .map((n) => n.id)
      : [],
  );

  useEffect(() => {
    if (!selectLockNode || picking) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setStaged([]);
        setReferences([]);
        setSelectLockNode(null);
        setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === selectLockNode })));
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [selectLockNode, picking, setNodes]);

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

  const starResult = useCallback(async (resultId: string, picked = true) => {
    const res = await api(`/api/results/${resultId}`, { method: "PATCH", body: { picked } });
    if (!res.ok) {
      toast.error(res.error);
      return false;
    }
    setTasks(
      (prev) =>
        new Map([...prev].map(([key, task]) => [key, { ...task, results: task.results.map((r) => (r.id === resultId ? { ...r, picked } : r)) }])),
    );
    setDerived((old) => (old.has(resultId) ? new Map(old).set(resultId, { ...old.get(resultId)!, picked }) : old));
    return true;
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
      const newTplNode: FlowNode = {
        id: tplId,
        type: "template",
        position: availablePosition(nodesRef.current, pos, 140),
        data: { templateId },
      };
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
      setActiveGroup("");
      const newEditNode: FlowNode = {
        ...groupOf(src),
        id,
        type: "edit",
        position: availablePosition(nodesRef.current, pos),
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

  const returnKey = "feiai.edit.origin." + canvas.id;
  async function refine(nodeId: string, src: string, view?: Shelf, options?:Record<string,string>) {
    if (nodes.length >= 300) return toast.error("画布已达 300 个节点，请先留出精修位置");
    if (!(await persist(serialized))) return;
    const result = src.startsWith("result:") ? src.slice(7) : undefined;
    sessionStorage.setItem(
      returnKey,
      JSON.stringify({
        nodeId,
        activeGroup,
        result,
        view: view ?? (assetDrawerOpen && tab === "画布作品" ? shelf : undefined),
        selection: nodes.filter((n) => n.selected).map((n) => n.id),
      }),
    );
    localStorage.setItem(viewportKey, JSON.stringify(rf.getViewport()));
    router.push("/edit?" + new URLSearchParams({ src,...options, returnTo: "/canvas/" + canvas.id, returnTitle: name }));
  }
  useEffect(() => {
    const raw = sessionStorage.getItem(returnKey);
    const origin = JSON.parse(raw ?? "{}") as { nodeId?: string; result?: string; activeGroup?: string; view?: Shelf; selection?: string[] };
    const payload = JSON.parse(sessionStorage.getItem("feiai_edit_return") ?? "null") as { canvasId: string; id: string; url: string } | null;
    sessionStorage.removeItem(returnKey);
    if (origin.activeGroup) setActiveGroup(origin.activeGroup);
    if (origin.view) {
      setShelf(origin.view);
      setTab("画布作品");
      setAssetDrawerOpen(true);
    }
    if (origin.selection) setNodes((ns) => ns.map((n) => ({ ...n, selected: origin.selection!.includes(n.id) })));
    if (!payload || payload.canvasId !== canvas.id) return;
    sessionStorage.removeItem("feiai_edit_return");
    if (payload.id === origin.result || nodesRef.current.some((n) => n.type === "image" && n.data.ref?.id === payload.id)) return;
    const src = nodesRef.current.find((n) => n.id === origin.nodeId);
    const item: FlowNode = {
      ...groupOf(src),
      id: newId("image"),
      label: "精修版本",
      type: "image",
      position: availablePosition(nodesRef.current, src ? { x: src.position.x + 296, y: src.position.y } : centerOfView()),
      data: { ref: { kind: "result", id: payload.id, url: payload.url }, derived: { node: origin.nodeId ?? "unknown", result: origin.result } },
    };
    setNodes((ns) => [...ns, item]);
    setNotice(src ? "精修版本已放回原图旁，原输出保持不变" : "原节点已移除，精修版本保留在未分组中");
  }, [canvas.id]);
  const derivedIds = nodes
    .flatMap((n) => {
      if (n.type === "movie") return [...n.data.versions, ...n.data.clips.flatMap((c) => (c.result ? [c.result] : []))];
      if (n.type === "audio") return n.data.versions;
      if (n.type === "media") return [n.data.id];
      return n.type === "image" && n.data.ref?.kind === "result" ? [n.data.ref.id] : [];
    })
    .join(",");
  useEffect(() => {
    let cancelled = false;
    const ids = [...new Set(derivedIds.split(",").filter((id) => id && !derived.has(id)))];
    for (let i = 0; i < ids.length; i += 100) {
      void api<{ items: AssetView[] }>("/api/assets?result=" + ids.slice(i, i + 100).join("&result=")).then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setNotice("画布素材加载失败，请刷新重试");
          return;
        }
        if(res.data.items.length<ids.slice(i,i+100).length)setNotice("部分素材已失效，请从团队资产重新选择，原图及其他版本仍保留");
        setDerived((old) => {
          const next = new Map(old);
          for (const asset of res.data.items) next.set(asset.id, asset);
          return next;
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [derivedIds]);
  async function review(id: string) {
    const res = await api<{ items: AssetView[] }>("/api/assets?result=" + id);
    if (!res.ok) return toast.error(res.error);
    const asset = res.data.items.find((a) => a.id === id);
    if (!asset) return toast.error("作品已不可用");
    setPreviewing(null);
    setReviewOpen(true);
    setReviewAsset(asset);
  }
  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    return new Map(
      nodes.map((n) => {
        const title =
          n.label ||
          (n.type === "product" && productById.get(n.data.productId ?? "")?.name) ||
          (n.type === "template" && templateById.get(n.data.templateId ?? "")?.name) ||
          (n.type==="audio"&&n.data.name)||
          (n.type === "prompt" && n.data.text) ||
          (isGen(n) && (n.data.skill?.name || n.data.prompt)) ||
          NODE_META[n.type].label;
        const index = (counts.get(title) ?? 0) + 1;
        counts.set(title, index);
        return [n.id, index > 1 ? title + " · " + index : title];
      }),
    );
  }, [nodes, productById, templateById]);
  const canvasOutputs = useMemo(() => collectWorks(nodes, tasks, labels, derived, productById), [nodes, tasks, labels, derived, productById]);
  const filmAssets = useMemo(() => {
    const all = new Map<string, ResultView>(derived);
    for (const t of tasks.values()) for (const r of t.results) all.set(r.id, r);
    return all;
  }, [derived, tasks]);
  const filmSources = useMemo(
    () =>
      nodes.flatMap<Source>((n) => {
        const id =
          n.type === "audio"
            ? n.data.versions.at(-1)
            : n.type === "media"
              ? n.data.id
              : n.type === "image" && n.data.ref?.kind === "result"
                ? n.data.ref.id
                : isGen(n)
                  ? outputOf(n.data, tasks)?.id
                  : undefined;
        const asset = id && filmAssets.get(id);
        return asset ? [{ node: n.id, asset, name: labels.get(n.id)!, sound: n.type === "audio" ? n.data : undefined }] : [];
      }),
    [nodes, labels, tasks, filmAssets],
  );
  const currentMovie = nodes.find((n) => n.id === movie?.id);
  useEffect(() => {
    if (movie && !currentMovie) setMovie(undefined);
  }, [movie, currentMovie]);
  useEffect(() => {
    if (audioPanel && !nodes.some(n => n.id === audioPanel.node && n.selected)) setAudioPanel(undefined);
    const discard = nodes.filter(n => temporarySound(n) && (!n.selected || n.id !== audioPanel?.node));
    if (!discard.length) return;
    const ids = new Set(discard.map(n => n.id));
    setNodes(ns => ns.filter(n => !ids.has(n.id)));
    setEdges(es => es.filter(e => !ids.has(e.source) && !ids.has(e.target)));
  }, [nodes, audioPanel, setNodes, setEdges]);
  useEffect(() => {
    for (const n of nodes) {
      if (n.type !== "movie") continue;
      const incoming = edges.filter((e) => e.target === n.id).map((e) => e.source);
      const previous = n.data.bindings ?? [];
      const removed = previous.filter((id) => !incoming.includes(id));
      const added = incoming.flatMap((id) => (previous.includes(id) ? [] : (filmSources.find((s) => s.node === id) ?? [])));
      if (!added.length && !removed.length) continue;
      const clips = n.data.clips.filter((c) => !c.source || !removed.includes(c.source));
      const failed=new Set<string>();
      for (const s of added) {
        const clip = makeClip(s);
        const next = [clip, ...(clip.kind === "配音" ? captionsFor(clip) : [])];
        if (
          clips.length + next.length > 300 ||
          (clip.kind === "画面" && clips.reduce((sum, c) => sum + (c.kind === "画面" ? c.length : 0), 0) + clip.length > 120)
        ) {
          failed.add(s.node!);
          toast.error("已达成片上限，请精简后重新连接");
          continue;
        }
        clips.push(...next);
      }
      if(failed.size)setEdges(old=>old.filter(e=>e.target!==n.id||!failed.has(e.source)));
      update(n.id, {
        clips: sequence(clips),
        bindings: incoming.filter((id) => !failed.has(id)&&(previous.includes(id) || added.some((s) => s.node === id))),
      });
    }
  }, [nodes, edges, filmSources, update]);

  function openSound(node: string, tool?: SoundTool) {
    takePlayback();
    setAssetDrawerOpen(false);
    setPanel(null);
    tools(undefined);
    setMenu(null);
    setMoreNodes(false);
    setAudioPanel(prev => ({ node, tool, editing: !tool || (prev?.node === node && prev.editing) }));
  }
  function createSound(at?: {x:number; y:number}, origin?:FlowNode) {
    if (movie || selectLockNode) return;
    if (nodes.length >= 300) {
      toast.error("画布已满");
      return;
    }
    const parent = origin ?? group?.[0] ?? (selectedNodes.length === 1 ? selectedNodes[0] : undefined);
    if (parent?.groupId) setFolded(old => old.filter(id => id !== parent.groupId));
    const mode = recentSoundMode(library?.me ?? "local");
    const role = mode === "音色设计" ? "配音" : mode;
    const data: AudioData = { ...defaultData("audio"), role, length: role === "音效" ? 1.6 : 15,
      loop: role === "配乐", draft: { mode, forms: [] } };
    const center = centerOfView();
    const options = [center, {...center,x:center.x-306}, {...center,x:center.x+306}, ...[parent, ...(group ?? [])].flatMap(n => n ? [
      {x:n.position.x+(n.measured?.width ?? 250)+56, y:n.position.y},
      {x:n.position.x-306, y:n.position.y},
      {x:n.position.x,y:n.position.y+(n.measured?.height ?? 150)+56},
    ] : [])];
    const pos = at ? availablePosition(nodes,at,124) : options.map(p => availablePosition(nodes, p, 124)).sort((a,b) =>
      Math.hypot(a.x-center.x,a.y-center.y) - Math.hypot(b.x-center.x,b.y-center.y))[0]!;
    const id = addNode("audio", pos, data, parent);
    openSound(id);
    const v = rf.getViewport();
    const x = pos.x*v.zoom+v.x, y = pos.y*v.zoom+v.y;
    const dx = Math.max(80, Math.min(x,stageSize.w-250*v.zoom-20))-x;
    const dy = Math.max(80, Math.min(y,stageSize.h-130*v.zoom-64))-y;
    if (dx || dy) void rf.setViewport({...v,x:v.x+dx,y:v.y+dy},{duration:160});
    return id;
  }

  function changeMovie(node: FlowNode & { type: "movie" }, change: Partial<MovieData>, added?: Source) {
    if (added && added.sound && added.node && !nodes.some(n => n.id === added.node)) {
      const item: FlowNode = {
        ...groupOf(node), id: added.node, type: "audio", data: added.sound,
        position: availablePosition(nodes, {x:node.position.x-314,y:node.position.y}, 124),
      };
      setNodes(ns => [...ns, item]);
    }
    if (change.bindings) {
      const before = new Set(node.data.bindings);
      const after = new Set(change.bindings);
      setEdges(es => {
        const kept = es.filter(e => e.target !== node.id || !before.has(e.source) || after.has(e.source));
        for (const id of after) {
          if (before.has(id) || kept.some(e=>e.target===node.id && e.source===id)) continue;
          if (id !== added?.node && !nodes.some(n=>n.id===id && (n.type==="audio"||n.type==="media"))) continue;
          kept.push(withClass({id:newId("e"),source:id,target:node.id,sourceHandle:"audio",targetHandle:"audio"}));
        }
        return kept;
      });
    }
    update(node.id, change);
  }
  function film(id: string, mode: FilmMode = "quick", auto = false) {
    const parent = nodes.find((n) => n.id === id);
    if (!parent) return;
    setAssetDrawerOpen(false);
    setPanel(null);
    tools(undefined);
    setMenu(null);
    setAudioPanel(undefined);
    takePlayback();
    let target =
      parent.type === "movie"
        ? id
        : edges.find((e) => e.source === id && nodes.some((n) => n.id === e.target && n.type === "movie"))?.target;
    if(target && target!==id){
      const dest=nodes.find(n=>n.id===target);
      const src=filmSources.find(s=>s.node===id);
      if(dest?.type==="movie" && src && dest.data.bindings?.includes(id) && !dest.data.clips.some(x=>x.source===id)){
        const clip=makeClip(src);
        const list=sequence([...dest.data.clips,clip,...(clip.kind==="配音"?captionsFor(clip):[])]);
        if(!fitsTimeline(list))return toast.error("已达成片上限，请精简后重新加入");
        update(target,{clips:list});
      }
    }
    if (!target) {
      const s = filmSources.find((s) => s.node === id);
      if (!s) return toast("请等待素材加载完成");
      const existing = nodes.find(
        (n) => n.type === "movie" && (n.data.clips.some((c) => c.source === id) || (parent.groupId && n.groupId === parent.groupId)),
      );
      if (!existing && nodes.length >= 300) return toast.error("画布已满");
      target = existing?.id ?? addNode("movie", { x: parent.position.x + 326, y: parent.position.y }, defaultData("movie"), parent);
      if (existing?.type === "movie" && existing.data.clips.some((c) => c.source === id)) {
        setMovie({ id: target, mode, auto, source: parent.type==="audio" ? id : undefined });
        return;
      }
      connect({ source: id, target, sourceHandle: s.asset.type, targetHandle: s.asset.type });
    }
    if (id !== target) focusNode(target);
    setMovie({ id: target, mode, auto, source: parent.type==="audio" ? id : undefined });
  }

  function addExample(items: Source[]) {
    if (nodes.length > 295 || edges.length > 596) return toast.error("请先腾出 5 个节点和 4 条连线");
    const groupId = newId("group"),
      section = "夏日香氛 · 15 秒短片";
    const y = nodes.length ? Math.max(...nodes.map((n) => n.position.y + (n.measured?.height ?? 400))) + 200 : 0;
    const id = newId("movie");
    const [video, ...sounds] = items.map((s, i) => ({ ...s, node: newId(i ? "audio" : "media") }));
    const input = [video!, ...sounds].map(
      (s, i) =>
        ({
          id: s.node,
          groupId,
          section,
          label: s.name,
          type: s.sound ? "audio" : "media",
          data: s.sound ?? { id: s.asset.id },
          position: { x: i ? 330 : 0, y: y + (i ? i * 139 : 0) },
        }) as FlowNode,
    );
    const clips = spoken.flatMap((text, i) => {
      const start = i * 5;
      const shot = {
        ...makeClip(video!, start),
        name: ["商品展示", "细节特写", "品牌定格"][i]!,
        length: 5,
        offset: (video!.asset.durationMs ?? 0) >= 15000 ? start : 0,
      };
      const line = { ...makeClip(sounds[0]!, start), text, offset: start, length: 5 };
      return [shot, line, ...captionsFor(line)];
    });
    clips.push({ ...makeClip(sounds[1]!), length: 15 }, makeClip(sounds[2]!, 5.2));
    const final: FlowNode = {
      id,
      groupId,
      section,
      type: "movie",
      selected: true,
      position: { x: 695, y: y + 16 },
      data: { ...defaultData("movie"), clips: sequence(clips), bindings: input.map((s) => s.id) },
    };
    record();
    setActiveGroup("");
    setAudioPanel(undefined);
    setNodes((ns) => [...ns.map((n) => ({ ...n, selected: false })), ...input, final]);
    setEdges((es) => [
      ...es,
      ...input.map((s) => {
        const port = s.type === "media" ? "video" : "audio";
        return withClass({ id: newId("e"), source: s.id, target: id, sourceHandle: port, targetHandle: port });
      }),
    ]);
    setTimeout(() => void rf.fitView({ nodes: [...input, final], padding: 0.19, maxZoom: 1, duration: 350 }), 120);
  }

  function useOutput(r: Work) {
    setPreviewing(null);
    if (r.derived) {
      setReplacement(r);
      return;
    }
    const n = nodes.find((n) => n.id === r.nodeId);
    if (!isGen(n)) return;
    const index = n.data.taskIds.findIndex((id) => tasks.get(id)?.results.some((a) => a.id === r.id));
    if (index >= 0) update(n.id, { selected: r.id, cursor: index === n.data.taskIds.length - 1 ? undefined : index });
  }
  function deliver(items: Work[], by: string) {
    if (items.length > 500) return toast.error("每次最多导出 500 项，请分组导出");
    const folders = Object.fromEntries(
      items.map((r) => [
        r.id,
        (by === "分组" ? r.section : by === "项目" ? library?.projects.filter(p=>p.ids.includes(r.id)).map(p=>p.campaign).join("、") || "未关联项目" : r.sku).replace(/[\\/]/g, "-").trim().slice(0, 120).replace(/^\.*$/, "未分类"),
      ]),
    );
    setFolders(folders);
    setExporting(items.map((r) => r.id));
  }

  const ctx: CanvasContextValue = {
    products,
    productById,media:filmAssets,film,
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
    preview: (url, title, items, nodeId, resultId) => setPreviewing({ url, title, items, nodeId, resultId }),
    openPort: (nodeId, port, handleType, x, y) => {
      const source = nodes.find((n) => n.id === nodeId)!;
      const kinds = NODE_KINDS.filter((k) => (handleType === "source" ? NODE_PORTS[k].inputs.includes(port) : NODE_PORTS[k].output === port));
      const r = wrapper.current!.getBoundingClientRect();
      setMenu({
        kind: "add",
        from: { nodeId, port, handleType },
        kinds,
        at: { x: source.position.x + (handleType === "source" ? 334 : -60), y: source.position.y + 24 },
        x: Math.min(x - r.left + 12, r.width - 190),
        y: Math.max(12, Math.min(y - r.top - 14, r.height - 302)),
      });
    },
    decorate: (id) => ({
      label: nodes.find((n) => n.id === id)?.label,
      timelineSource: movie?.mode==="mini"&&filmSources.some(s=>s.node===id),
      choosing: !!selectLockNode,
      eligible: eligible.has(id),
      chosen: references.includes(id),
      multiple: !!movie||!!audioPanel||selectedNodes.length > 1,
    }),
    toggleReference,
    attach,
    referenceEdges: (id) =>
      refSources(id).map((edge) => {
        const n = nodes.find((node) => node.id === edge.source);
        if (n?.type === "image" && n.data.binding) return { ...edge, bound: true, url: matchAngle(n.data.binding, angleTargets.get(id), angles)?.url };
        return { ...edge, url: n?.type === "image" ? n.data.ref?.url : n && isGen(n) ? outputOf(n.data, tasks)?.url : undefined };
      }),
    editReference: (id, purpose) =>
      setEdges((es) => (purpose === null ? es.filter((e) => e.id !== id) : bindSubjects(nodesRef.current,es.map((e) => (e.id === id ? { ...e, purpose,subjectId:undefined } : e))) as Edge[])),
    detachResult,
    roleOf,
    openNodeMenu,
    enterSelectMode: chooseReferences,
    starResult,
    review,
    creative: (id, tool, frameMode) => openTools({ source: materialOf(sourceOf(id)), tool, frameMode }),
    refine,
    branch: (nodeId, kind) => {
      const src = sourceOf(nodeId);
      if (!src) return;
      const port = src.type === "product" ? "product" : "image";
      const prompt = kind === "video" ? "镜头平稳推近，展示商品材质与细节" : port === "product" ? "简洁的商品主图，自然棚拍光线，保留商品细节" : "";
      const target = addNode(kind, { x: src.position.x + 300, y: src.position.y }, { ...defaultData(kind), prompt }, src);
      connect({ source: nodeId, target, sourceHandle: port, targetHandle: port });
      setTimeout(() => focusNode(target), 60);
    },
    quickExport: (resultIds) => setExporting(resultIds),
    canvasId: canvas.id,
    canvasName: name,
    spawnEditNode,
  };

  const selectedNodes = nodes.filter((n) => n.selected);
  const groups = new Map<string, FlowNode[]>();
  for (const node of nodes) {
    const key = node.groupId ?? "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(node);
  }
  const group = activeGroup ? groups.get(activeGroup) : undefined;
  const selectedNode = selectedNodes.length === 1 && !group && !selectLockNode && !panel ? selectedNodes[0] : null;
  const sound = selectedNode?.type === "audio" ? selectedNode : undefined;
  const linkedFilms = sound ? nodes.filter(n => n.type==="movie" && n.data.clips.some(c=>c.source===sound.id && c.kind!=="字幕")) : [];
  const productFor = (node: FlowNode) => {
    const list = node.groupId ? groups.get(node.groupId) : undefined;
    const ids = new Set(list?.flatMap(n => n.type === "product" && n.data.productId ? [n.data.productId] : []));
    return ids.size === 1 ? [...ids][0] : undefined;
  };
  const groupIds = group?.map((n) => n.id) ?? [];
  const groupPlan = group ? planRun(nodes, edges, lookups, "changed", groupIds) : null;
  const groupPicks = canvasOutputs.filter((r) => r.groupId === activeGroup && r.picked);
  const selectedWork = canvasOutputs.filter(
    (r) => !r.history && selectedNodes.some((n) => n.id === r.nodeId && (isGen(n) ? outputOf(n.data, tasks)?.id === r.id : true)),
  );
  const plan = planDialog ? planRun(nodes, edges, lookups, planDialog.mode, planDialog.ids) : null;
  const subSource = nodes.find((n) => n.id === replacement?.nodeId);
  const incoming = subSource?.type === "image" ? subSource.data.derived?.node : undefined;
  const downstream = edges.filter((e) => e.source === incoming && e.sourceHandle === "image");
  const directory = nodes.map((n) => {
    const prod = n.type === "product" ? productById.get(n.data.productId ?? "") : null;
    const result = isGen(n) ? outputOf(n.data, tasks) : undefined;
    const view = n.type==="audio"||n.type==="movie"?derived.get(n.data.versions.at(-1)??""):n.type==="media"?derived.get(n.data.id):result && canvasOutputs.find((r) => r.id === result.id);
    const label = labels.get(n.id)!;
    const task = isGen(n) ? currentTask(n.data, tasks) : undefined;
    const missing =
      (n.type === "image" && !n.data.ref && !angleImages.has(n.id)) || (n.type === "product" && !n.data.productId) || (n.type === "template" && !n.data.templateId);
    const status = isActive(task) ? "运行中" : task?.status === "failed" ? "失败" : missing || changed.skipped.includes(n.id) ? "缺少输入" : "";
    return {
      n,
      label,
      status,
      duration: formatDuration(view?.durationMs),
      thumb: prod?.imageUrl ?? (n.type === "image" ? angleImages.get(n.id) ?? n.data.ref?.url : (view?.posterUrl ?? (view?.type==="image"?view.url:undefined))),
      match:
        [label, prod?.sku, n.section, NODE_META[n.type].label].join(" ").toLowerCase().includes(query.trim().toLowerCase()) &&
        (filter === "全部" ||
          filter === status ||
          (filter === "精选" && canvasOutputs.some((r) => r.nodeId === n.id && r.picked)) ||
          (filter === "视频" && (n.type === "video"||view?.type==="video")) ||
          (filter === "图片" && ["generate", "image", "edit"].includes(n.type))),
    };
  });
  function openWorks(group?: string, request = false) {
    setGroupAction(null);
    setPanel(null);
    setShelf({ expanded: true, group, request });
    setAssetDrawerOpen(true);
    setTab("画布作品");
  }
  function selectGroup(id: string, locate = false) {
    setActiveGroup(id);
    setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)));
    if (locate) {
      setFolded((old) => old.filter((g) => g !== id));
      requestAnimationFrame(() => void rf.fitView({ nodes: groups.get(id), padding: 0.25, maxZoom: 1, duration: 260 }));
    }
  }
  function toggleGroup(id: string) {
    setFolded((old) => (old.includes(id) ? old.filter((g) => g !== id) : [...old, id]));
    selectGroup(id);
    setGroupAction(null);
  }
  function copyGroup(productId?: string) {
    if (!group) return;
    const source = workflowScope(graphNow, activeGroup);
    if (nodes.length + source.nodes.length > 300 || edges.length + source.edges.length > 600) return toast.error("复制后超出画布容量");
    const ids = new Map(source.nodes.map((n) => [n.id, newId(n.type)]));
    const id = newId("group");
    const dx = Math.max(...nodes.map((n) => n.position.x)) + 340 - Math.min(...source.nodes.map((n) => n.position.x));
    const bound=bindSubjects(source.nodes,source.edges);
    const copies = source.nodes.map((item) => {
      const n = stripRun(item as FlowNode);
      return {
        ...n,
        id: ids.get(n.id)!,
        groupId: id,
        section: group[0]!.section!.slice(0, 54) + " 副本",
        groupColor: group[0]!.groupColor,
        data: n.type==="movie"?copyMovie(n.data,ids):productId && n.type === "product" ? { productId } : n.type === "image" ? { ref: n.data.ref,binding:n.data.binding&&productId&&productId!==n.data.binding.productId ? {angle:n.data.binding.angle,productId}:n.data.binding } : n.data,
        position: { x: n.position.x + dx, y: n.position.y },
      } as FlowNode;
    });
    setNodes((ns) => [...ns, ...copies]);
    setEdges((es) => [
      ...es,
      ...bound.map((e) => withClass({ ...e, id: newId("e"), source: ids.get(e.source)!, target: ids.get(e.target)! })),
    ]);
    setActiveGroup(id);
    setGroupAction(null);
    setTimeout(() => void rf.fitView({ nodes: copies, padding: 0.2, duration: 240, maxZoom: 1 }), 60);
  }
  function materialOf(node?: FlowNode | null): Material | undefined {
    if (!node) return;
    const base = { node: node.id, label: labels.get(node.id)!, width: 0, height: 0 };
    if (node.type === "product") {
      const p = productById.get(node.data.productId ?? "");
      if (p?.imageUrl) return { ...base, id: p.id, kind: "product", url: p.imageUrl, image: p.cutoutUrl ? "cutout" : "original" };
    }
    if(node.type==="media"){
      const a=derived.get(node.data.id);
      if(a?.type==="video")return {...base,id:a.id,url:a.url,kind:"video",poster:a.posterUrl};
    }
    if (node.type === "image" && node.data.ref?.url) return { ...base, ...node.data.ref, url: node.data.ref.url };
    if (!isGen(node)) return;
    const task = currentTask(node.data, tasks);
    if (task?.status !== "succeeded") return;
    const results = tasks.get(task.id)?.results;
    const work = results?.find(r => r.id === node.data.selected) ?? results?.[0];
    if (!work?.url) return;
    return {
      ...base,
      id: work.id,
      url: work.url,
      kind: work.type === "video" ? "video" : "result",
      poster: work.posterUrl,
      width: work.width ?? 0,
      height: work.height ?? 0,
    };
  }
  const materials = creative ? nodes.flatMap((n) => materialOf(n) ?? []) : [];
  const choosingTool = creative?.tool && !creative.source;
  const eligibleSources = new Set(materials.filter((m) => accepts(creative?.tool, m.kind)).map((m) => m.node));
  function openTools({ tool, source, frameMode }: CreativeState) {
    setAudioPanel(undefined);setMovie(undefined);
    setAssetDrawerOpen(false);
    setPanel(null);
    setMenu(null);
    if (tool === "existing" && source) {
      if (source.node) {
        tools(undefined);
        focusNode(source.node);
      } else tools({ source });
      return;
    }
    if (tool && tool !== "existing" && source) {
      const key = "feiai.tools." + library?.me;
      try {
        const prefs = JSON.parse(localStorage.getItem(key) ?? '{"stars":[],"recent":[]}');
        prefs.recent = [tool, ...prefs.recent.filter((k: string) => k !== tool)].slice(0, 4);
        localStorage.setItem(key, JSON.stringify(prefs));
      } catch {}
      if (source.kind !== "video" && ["erase", "repair", "inpaint", "outpaint", "instruct", "layers"].includes(tool)) {
        tools(undefined);
        void refine(source.node ?? "", editSourceParam({ ...source, kind: source.kind }), undefined, { op: tool });
        return;
      }
    }
    tools({ tool, source, frameMode });
  }
  function insertTools(m:Material,title:string,branches:Branch[],outputs?:TaskView){
    const src=nodesRef.current.find(n=>n.id===m.node);
    const count=branches.length+(outputs?.results.length??0);
    const grouped=count>1||m.refs!==undefined;
    const duplicate=!outputs&&(grouped||!src);
    if(nodes.length+count+Number(duplicate)+(m.refs?.length??0)>300||edges.length+branches.length*(1+(m.refs?.length??0))>600)return toast.error("添加后超出画布容量，请先整理画布");
    const meta=grouped?{groupId:newId("group"),section:title,groupColor:"#879cb1"}:groupOf(src);
    const origin=src?{x:src.position.x+316,y:src.position.y}:centerOfView();
    const at=availablePosition(nodesRef.current,origin,Math.max(count,1)*390);
    if(grouped){
      at.x=nodesRef.current.reduce((x,n)=>Math.max(x,n.position.x+(n.measured?.width??240)+110),at.x);
    }
    const additions:FlowNode[]=[];
    const connections:Edge[]=[];
    let input=src?.id;
    const port=m.kind==="product"?"product":"image";
    if(duplicate){
      input=newId(port);
      if(m.kind==="product")additions.push({...meta,id:input,type:"product",position:at,data:{productId:m.id}});
      else if(m.kind!=="video")additions.push({...meta,id:input,type:"image",position:at,data:{ref:{kind:m.kind,id:m.id,url:m.url}}});
    }
    const extra=(m.refs??[]).map(({angle,id:referenceId},i)=>{
      const id=newId("image");
      additions.push({...meta,id,type:"image",label:angle+"参考图",position:{x:at.x,y:at.y+218+i*390},data:{binding:{angle,id:referenceId,productId:m.id}}});
      return id;
    });
    for(const [i,b] of branches.entries()){
      const type=b.video?"video":"generate",id=newId(type);
      const position={x:at.x+(duplicate?320:0)+Math.floor(i/4)*320,y:at.y+(i%4)*406};
      const data={prompt:b.prompt,count:b.count,ratio:b.ratio,modelKey:b.modelKey};
      additions.push({...meta,id,type,label:b.title,position,data:{...defaultData(type),...data}} as FlowNode);
      if(!b.video)for(const source of extra)connections.push(withClass({id:"e-"+source+"-"+id,source,target:id,sourceHandle:"image",targetHandle:"image",purpose:"商品主体"}));
      connections.push(withClass({id:"e-"+input+"-"+id,source:input!,target:id,sourceHandle:port,targetHandle:port}));
    }
    for(const [i,r] of (outputs?.results??[]).entries()){
      const cols=outputs?.edit?.studio?.cols??Math.ceil(Math.sqrt(count));
      additions.push({...meta,id:newId("image"),type:"image",label:grouped?title+" "+(i+1):title,
        position:{x:at.x+(i%cols)*304,y:at.y+Math.floor(i/cols)*406},
        data:{ref:{kind:"result",id:r.id,url:r.url},derived:{node:m.node??"external",result:m.kind==="result"?m.id:undefined}}});
    }
    if(!additions.length)return;
    record();
    setNodes(ns=>[...ns.map(n=>({...n,selected:false})),...additions.map(n=>({...n,selected:!grouped&&n.id===additions.at(-1)?.id}))]);
    setEdges(es=>[...es,...connections]);setActiveGroup(grouped?meta.groupId!:"");tools(undefined);
    setTimeout(()=>void rf.fitView({nodes:additions,maxZoom:1,padding:.2,duration:200}),90);
  }
  useEffect(()=>{
    const key="feiai.studio.add."+canvas.id;
    const raw=sessionStorage.getItem(key);
    if(!raw)return;
    sessionStorage.removeItem(key);
    const value=JSON.parse(raw);
    if(nodesRef.current.length+(value.prompt?2:1)>300)return toast.error("画布容量不足，作品仍保留在资产中心");
    const m=value.image;
    if(value.prompt){
      insertTools({kind:"product",id:value.product,label:"商品",url:"",width:0,height:0},"商品复刻",[{title:"商品复刻",prompt:value.prompt,ratio:"3:4",count:1}]);
    }else if(m){
      const id=m.kind==="product"?addNode("product",undefined,{productId:m.id}):addNode("image",undefined,{ref:{kind:m.kind,id:m.id,url:m.url},derived:{node:"external"}});
      setTimeout(()=>focusNode(id),120);
    }
  },[canvas.id]);
  const overlay = !!(
    creative || audioPanel || movie ||
    planDialog ||
    groupAction ||
    compare.length ||
    reviewAsset ||
    replacement ||
    panel ||
    (assetDrawerOpen && tab === "画布作品" && shelf.expanded)
  );
  const sourceOf = (id: string) => nodes.find((n) => n.id === id);
  function continueFrom(r: Work) {
    const original = sourceOf(r.nodeId);
    const source =
      original?.type === "image"
        ? original.id
        : addNode(
            "image",
            original && { x: original.position.x + 294, y: original.position.y },
            { ref: { kind: "result", id: r.id, url: r.url } },
            original,
          );
    const target = addNode(
      "generate",
      original && { x: original.position.x + (source === original.id ? 294 : 588), y: original.position.y },
      undefined,
      original,
    );
    connect({ source, target, sourceHandle: "image", targetHandle: "image" });
    setAssetDrawerOpen(false);
    setActiveGroup("");
    setTimeout(() => focusNode(target), 80);
  }
  const liveVp = useViewport();
  const zoomPct = Math.round(liveVp.zoom * 100);

  // 实时跟踪画布舞台宽高，用于让上下文操作台紧贴选中节点下方并智能避让四周安全区
  const [stageSize, setStageSize] = useState({ w: 1200, h: 800 });
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    let width = el.clientWidth;
    const sync = () => {
      if (width && el.clientWidth && width !== el.clientWidth && rf.viewportInitialized) {
        const vp = rf.getViewport();
        void rf.setViewport({ ...vp, x: vp.x + (el.clientWidth - width) / 2 });
      }
      width = el.clientWidth;
      setStageSize({ w: width || 1200, h: el.clientHeight || 800 });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [rf]);

  const dock = useRef<HTMLDivElement>(null);
  const [dockHeight, setDockHeight] = useState(150);
  useLayoutEffect(() => {
    const el = dock.current;
    if (!el) return;
    const sync = () => setDockHeight(el.offsetHeight);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [selectedNode?.id, !!creative]);
  const dockPos = useMemo(() => {
    if (!selectedNode) return null;
    const isWide = selectedNode.type === "generate" || selectedNode.type === "video" || selectedNode.type === "edit";
    const nw = selectedNode.measured?.width ?? (selectedNode.type === "export" ? 176 : isGen(selectedNode) ? 236 : 220);
    const nh = selectedNode.measured?.height ?? (selectedNode.type === "generate" ? 290 : isGen(selectedNode) ? 220 : 124);
    const nodeCenterX = (selectedNode.position.x + nw / 2) * liveVp.zoom + liveVp.x;
    const nodeBottomY = (selectedNode.position.y + nh) * liveVp.zoom + liveVp.y;
    let dw = Math.max(280, Math.min(isWide ? 660 : 480, stageSize.w - 88));
    const dh = dockHeight;
    const minLeft = stageSize.w < 640 ? 12 : 72;

    const maxTop = Math.max(68, stageSize.h - dh - 58);
    let top = nodeBottomY + 14;
    let left = nodeCenterX - dw / 2;
    const nodeTop = nodeBottomY - nh * liveVp.zoom;
    if (top > maxTop) {
      if (nodeTop - dh - 62 > 68) top = nodeTop - dh - 62;
      else {
        const rightStart = nodeCenterX + (nw * liveVp.zoom) / 2 + 20;
        const leftEnd = nodeCenterX - (nw * liveVp.zoom) / 2 - 20;
        const space = Math.max(stageSize.w - rightStart - 16, leftEnd - minLeft);
        if (space >= 430) {
          dw = Math.min(dw, space);
          left = stageSize.w - rightStart - 16 >= dw ? rightStart : leftEnd - dw;
          top = nodeTop + 38;
        }
      }
    }
    const maxLeft = Math.max(minLeft, stageSize.w - dw - 16);
    return {
      width: dw,
      left: Math.round(Math.min(Math.max(left, minLeft), maxLeft)),
      top: Math.round(Math.min(Math.max(top, 68), maxTop)),
    };
  }, [selectedNode, liveVp.x, liveVp.y, liveVp.zoom, stageSize.w, stageSize.h, dockHeight]);

  const activeId = selectedNode?.id;
  useEffect(() => {
    if (skillTarget && activeId === skillTarget) setSkillTarget(undefined);
  }, [skillTarget, activeId]);
  const nodeH = selectedNode?.measured?.height;
  useEffect(() => {
    if (!activeId || !nodeH) return;
    const frame = requestAnimationFrame(() => {
      const n = rf.getNode(activeId);
      const stage = wrapper.current;
      if (!n || !stage || !dock.current) return;
      const vp = rf.getViewport();
      const x = n.position.x * vp.zoom + vp.x,
        y = n.position.y * vp.zoom + vp.y;
      const w = (n.measured?.width ?? 224) * vp.zoom;
      const bottom = stage.clientHeight - dock.current.offsetHeight - 76;
      const dy = Math.max(114, Math.min(y, bottom - nodeH * vp.zoom)) - y;
      const edge = Math.max(84, Math.min(194 - w / 2, (stage.clientWidth - w) / 2));
      let dx = Math.max(edge, Math.min(x, stage.clientWidth - w - edge)) - x;
      if (nodeH * vp.zoom + 114 > bottom && stage.clientWidth - w >= 555 && Math.max(stage.clientWidth - w - x - 36, x - 92) < 430) {
        dx = x + w / 2 <= stage.clientWidth / 2 ? stage.clientWidth - w - 466 - x : 522 - x;
      }
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) void rf.setViewport({ ...vp, x: vp.x + dx, y: vp.y + dy }, { duration: 180 });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeId, nodeH, dockHeight, stageSize.w, stageSize.h, rf]);

  const saveLabel = { saved: "已保存", dirty: "有修改", saving: "保存中…", error: "保存失败" }[saveState];
  const running = nodes.filter((n) => isGen(n) && isActive(currentTask(n.data, tasks))).length;
  const canRun = !busy && changedPlan.length > 0;
  const missingInput = !busy && !canRun && changed.skipped.length > 0;
  const canRerun = allPlan.length > 0 && !busy && !selectLockNode;
  const runState = busy ? "submitting" : canRun ? "ready" : missingInput ? "missing" : running ? "running" : "idle";
  const runLabel = busy
    ? "提交中…"
    : canRun
      ? `运行 ${changedPlan.length} 个节点 · ${costOf(changedPlan)} 点`
      : missingInput
        ? `${changed.skipped.length} 个节点缺少输入`
        : running
          ? `运行中 · 剩余 ${running} 个节点`
          : allPlan.length || all.skipped.length
            ? "全部已是最新"
            : "运行";
  const menuNode = menu?.kind === "node" ? nodes.find((n) => n.id === menu.nodeId) : undefined;

  return (
    <CanvasContext.Provider value={ctx}>
      <div className="flex h-full min-w-0 flex-1 overflow-hidden">
        <div
          ref={wrapper}
          data-detail={zoomPct < 40 ? "overview" : zoomPct < 80 ? "compact" : "full"}
          data-linking={linking?.port}
          data-film={movie?.mode}
          data-sound={audioPanel ? "open" : undefined}
          data-tools={creative ? (choosingTool ? "pick" : creative.tool ? "work" : "list") : undefined}
          onClickCapture={(e) => {
            if (!creative || !(e.target instanceof Element)) return;
            const node = e.target.closest(".react-flow__node");
            if (node) {
              e.stopPropagation();
              if (creative.source && creative.tool) return;
              const source = materials.find((m) => m.node === node.getAttribute("data-id"));
              if (source && accepts(creative.tool, source.kind)) openTools({ ...creative, source });
            }
          }}
          style={{ "--cv-port-scale": Math.min(3, Math.max(0.8, 1 / liveVp.zoom)) } as React.CSSProperties}
          className={`feiai-flow relative h-full min-w-0 flex-1 ${selectLockNode ? "canvas-select-mode" : ""}`}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes("application/feiai-node")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={(e) => {
            const kind = e.dataTransfer.getData("application/feiai-node") as NodeKind;
            if (selectLockNode || !NODE_KINDS.includes(kind)) return;
            e.preventDefault();
            const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            if (kind === "audio") return createSound({ x: at.x - 120, y: at.y - 20 });
            addNode(kind, { x: at.x - 120, y: at.y - 20 });
          }}
          onDoubleClick={(e) => {
            if (!selectLockNode && !creative && (e.target as Element).classList.contains("react-flow__pane"))
              openAddMenu(e.clientX, e.clientY, NODE_KINDS);
          }}
        >
          <ReactFlow<FlowNode, Edge>
            multiSelectionKeyCode={["Shift", "Control", "Meta"]}
            onlyRenderVisibleElements={nodes.length > 80}
            onNodeClick={(e,n) => {
              setActiveGroup("");
              if (n.type !== "audio" || movie || selectLockNode || e.shiftKey || e.ctrlKey || e.metaKey) return;
              if ((e.target as Element).closest(".fm-sound,.fm-empty") && !n.selected) {
                setNodes(ns => ns.map(item => ({...item,selected:item.id === n.id})));
              }
              if (!n.data.versions.length || (e.target as Element).closest(".fm-empty")) openSound(n.id);
            }}
            onNodeDoubleClick={(e,n) => {
              if (n.type === "audio" && n.data.versions.length && !movie && !selectLockNode && !(e.target as Element).closest("button")) openSound(n.id, "波形");
            }}
            onSelectionStart={() => setActiveGroup("")}
            nodes={
              choosingTool
                ? flowNodes.map((n) => ({
                    ...n,
                    className: eligibleSources.has(n.id) ? "cv-tool-source" : "cv-tool-excluded",
                  }))
                : flowNodes
            }
            edges={
              hideEdges
                ? []
                : activeId
                  ? edges.map((e) => ({
                      ...e,
                      className: `${e.className} ${e.target === activeId || e.source === activeId ? "connected" : "muted"}`,
                    }))
                  : edges
            }
            nodesDraggable={!selectLockNode && !creative}
            nodesConnectable={!selectLockNode && !creative}
            elementsSelectable={!selectLockNode && !creative}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={(changes) => {
              if (changes.some((change) => change.type === "remove")) record();
              onEdgesChange(changes);
            }}
            connectOnClick={false}
            connectionDragThreshold={5}
            connectionRadius={1}
            connectionLineComponent={LinkPreview}
            onConnectStart={onConnectStart}
            onConnect={(c) => {
              if (!linkCancelled.current) connect(c);
            }}
            edgesReconnectable={!selectLockNode && !creative}
            onReconnectStart={(_, edge) => {
              reconnecting.current = edge;
            }}
            onReconnect={(edge, c) => {
              if (!linkCancelled.current) connect(c, edge);
            }}
            reconnectRadius={12}
            onConnectEnd={onConnectEnd}
            isValidConnection={isValidConnection}
            panOnDrag={panMode || creative ? true : [1, 2]}
            selectionOnDrag={!panMode && !creative}
            onPaneClick={() => {
              setAudioPanel(undefined);
              if (creative) {
                if (!creative.tool || !creative.source) tools(undefined);
                return;
              }
              setActiveGroup("");
              setMenu(null);
              setForceOpen(false);
            }}
            onPaneContextMenu={(e) => {
              e.preventDefault();
              if (!creative) openAddMenu(e.clientX, e.clientY, NODE_KINDS);
            }}
            onNodeContextMenu={(e, node) => {
              e.preventDefault();
              if (!creative) openNodeMenu(node.id, e.clientX, e.clientY);
            }}
            onMoveStart={() => setMenu(null)}
            defaultViewport={viewport}
            fitView={!viewport && nodes.length > 0}
            fitViewOptions={{ padding: 0.23, maxZoom: 1 }}
            onMoveEnd={(_, vp) => {
              try {
                localStorage.setItem(viewportKey, JSON.stringify(vp));
              } catch {}
            }}
            colorMode={colorMode}
            deleteKeyCode={overlay || selectLockNode || previewing || picking || naming || exporting ? null : ["Backspace", "Delete"]}
            zoomOnDoubleClick={false}
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={{ type: "default" }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
            <ViewportPortal>
              {!selectLockNode &&
                [...groups].map(
                  ([id, list]) =>
                    id && (
                      <GroupFrame
                        key={id}
                        list={list}
                        works={canvasOutputs.filter((r) => !r.history && r.groupId === id)}
                        tasks={tasks}
                        zoom={liveVp.zoom}
                        active={activeGroup === id}
                        folded={folded.includes(id)}
                        toggle={() => toggleGroup(id)}
                        select={() => selectGroup(id)}
                        manage={() => {
                          selectGroup(id);
                          setGroupAction("manage");
                        }}
                        move={(dx, dy) =>
                          setNodes((ns) =>
                            ns.map((n) => (n.groupId === id ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } } : n)),
                          )
                        }
                      />
                    ),
                )}
            </ViewportPortal>
            {mapOpen && !selectedNode && !panel && !assetDrawerOpen && (
              <MiniMap pannable zoomable position="bottom-right" style={{ bottom: 50 }} />
            )}
          </ReactFlow>

          {/* 顶部悬浮极简双簇工具栏（原型同款 .glass-sm 黑曜通透玻璃） */}
          <div className="cv-top pointer-events-none absolute inset-x-4 top-3.5 z-20 flex flex-wrap items-center justify-between gap-2">
            <div className="glass-sm pointer-events-auto flex h-10 items-center gap-1 rounded-2xl pr-2.5 pl-1.5">
              <Link
                onClick={(e) => {
                  if (saveState !== "saved") {
                    e.preventDefault();
                    void persist(serialized).then((ok) => {
                      if (ok) router.push("/assets?tab=canvases");
                    });
                  }
                }}
                href="/assets?tab=canvases"
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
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
              <span
                className={`inline-flex items-center gap-1 text-[11px] whitespace-nowrap ${saveState === "error" ? "text-danger" : "text-fg-3"}`}
              >
                <span
                  className={`size-1.5 rounded-full ${saveState === "saved" ? "bg-success" : saveState === "error" ? "bg-danger" : "bg-accent"}`}
                />
                <span className="max-md:hidden">{saveLabel}</span>
              </span>
              <span className="mx-1 h-4 w-px bg-line max-sm:hidden" />
              <button
                type="button"
                onClick={undo}
                disabled={!canUndo || !!selectLockNode}
                title="撤销（Ctrl / ⌘ + Z）"
                aria-label="撤销"
                className="grid size-7 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35 max-sm:hidden"
              >
                <Undo2 className="size-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={redo}
                disabled={!canRedo || !!selectLockNode}
                title="重做（Ctrl / ⌘ + Shift + Z）"
                aria-label="重做"
                className="grid size-7 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35 max-sm:hidden"
              >
                <Redo2 className="size-3.5" strokeWidth={1.75} />
              </button>
            </div>

            <div className="pointer-events-auto flex items-center gap-2">
              <ReviewInbox start={() => openWorks(undefined, true)} />
              <button
                type="button"
                disabled={!!selectLockNode}
                onClick={() => {
                  setPanel(null);
                  tools(undefined);
                  setShelf({ expanded: false });
                  setTab("画布作品");
                  setAssetDrawerOpen((v) => tab !== "画布作品" || !v);
                }}
                aria-label={"画布作品 " + canvasOutputs.filter((r) => !r.history).length}
                className={`glass-sm inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors ${
                  assetDrawerOpen && tab === "画布作品"
                    ? "!border-cta-bg/40 !bg-pill-active text-fg"
                    : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                <FolderOpen className="size-3.5" strokeWidth={1.75} />
                <span className="max-sm:hidden">画布作品</span>
                {canvasOutputs.some((r) => !r.history) && (
                  <span className="rounded-full bg-pill px-1.5 text-[10.5px] tabular-nums">
                    {canvasOutputs.filter((r) => !r.history).length}
                  </span>
                )}
              </button>

              <div className="cv-run glass-sm relative flex h-9 items-stretch rounded-xl text-fg" data-state={runState}>
                <button
                  type="button"
                  onClick={() => {
                    setForceOpen(false);
                    void submit("changed");
                  }}
                  disabled={!!selectLockNode || (!canRun && !missingInput)}
                  data-cv-tip={missingInput ? "定位到缺少输入的节点" : canRun ? "运行有改动或未出图的节点" : undefined}
                  className="inline-flex items-center gap-1.5 px-3 text-xs font-medium"
                  aria-label={runLabel}
                >
                  {missingInput ? (
                    <CircleAlert className="size-3.5 text-accent" />
                  ) : busy || runState === "running" ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : runState === "idle" && allPlan.length ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Play className="size-3 fill-current" />
                  )}
                  <span className="max-md:sr-only" aria-live="polite">
                    {runLabel}
                  </span>
                  <span className="md:hidden">{missingInput ? "缺少输入" : canRun ? "运行" : running ? "运行中" : runLabel}</span>
                </button>
                {canRerun && (
                  <button
                    type="button"
                    aria-label="更多运行选项"
                    aria-expanded={forceOpen}
                    onClick={() => setForceOpen((v) => !v)}
                    className="grid w-7 place-items-center"
                  >
                    <ChevronDown className="size-3.5" strokeWidth={2} />
                  </button>
                )}
                {canRerun && forceOpen && (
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
                disabled={!!selectLockNode}
                aria-expanded={!!panel}
                aria-label={published ? `工作流 v${published.version}${dirty ? "（有未发布的修改）" : ""}` : "发布工作流"}
                className="glass-sm relative inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-fg transition-opacity hover:opacity-90"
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

          {selectLockNode && (
            <div role="status" className="cv-reference">
              <Target size={15} /> {singleRef ? "选择首帧" : "选择参考图"} · 已选 {references.length}
              {staged
                .filter((n) => references.includes(n.id))
                .map((n) => (
                  <button key={n.id} onClick={() => toggleReference(n.id)} title="移除此参考图">
                    {n.type === "image" && <img className="size-7 rounded object-cover" src={n.data.ref?.url} alt="待引用资产" />}
                  </button>
                ))}
              <button onClick={() => setPicking("reference")}>团队资产</button>
              <button className="cv-confirm" onClick={() => finishReferences(true)}>
                完成
              </button>
              <button onClick={() => finishReferences(false)}>取消</button>
            </div>
          )}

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

          <div
            role="toolbar"
            aria-label="添加节点"
            {...rail}
            className="glass-sm canvas-rail-wrap absolute top-1/2 left-4 z-30 flex -translate-y-1/2 flex-col gap-0.5 rounded-2xl p-1.5"
          >
            {PRIMARY_RAIL_ITEMS.map(([kind, label]) => {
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
                  onClick={() => {
                    if (kind === "audio") return createSound();
                    tools(undefined);
                    setAudioPanel(undefined);
                    addNode(kind);
                  }}
                  aria-label={kind === "audio" ? "音频创作" : `添加${NODE_META[kind].label}节点`}
                  className="cv-tool"
                >
                  <NodeIcon size={17} strokeWidth={1.75} />
                  <span>{label}</span>
                </button>
              );
            })}

            <Popover.Root open={moreNodes} onOpenChange={setMoreNodes}>
              <Popover.Trigger
                className="cv-tool"
                onClick={() => {
                  tools(undefined);
                  setMenu(null);
                }}
              >
                <Popover.Anchor asChild>
                  <Ellipsis size={17} />
                </Popover.Anchor>
                <span>更多节点</span>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="right"
                  sideOffset={28}
                  collisionPadding={12}
                  aria-label="更多节点"
                  className="glass cv-more-nodes z-50 w-36 rounded-2xl p-1.5"
                >
                  {MORE_RAIL_ITEMS.map(([kind, label]) => {
                    const NodeIcon = ICONS[kind];
                    return (
                      <Popover.Close
                        key={kind}
                        onClick={() => addNode(kind)}
                        className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-medium text-fg transition-colors hover:bg-hover focus-visible:bg-hover"
                      >
                        <NodeIcon size={15} strokeWidth={1.75} className="text-fg-2" />
                        {label}
                      </Popover.Close>
                    );
                  })}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            <div className="mx-1.5 my-1 h-px bg-line" />
            <button
              className="cv-tool"
              aria-pressed={!!creative}
              onClick={() => (creative ? tools(undefined) : openTools({ source: materialOf(selectedNode) }))}
            >
              <Blocks size={17} />
              <span>创作工具</span>
            </button>
            <button
              className="cv-tool"
              onClick={() => {
                tools(undefined);
                setGroupAction("create");
              }}
            >
              <FolderPlus size={17} />
              <span>新建分组</span>
            </button>
            <button
              className="cv-tool"
              aria-pressed={assetDrawerOpen && tab === "目录"}
              onClick={() => {
                setPanel(null);
                tools(undefined);
                setTab("目录");
                setAudioPanel(undefined);
                setAssetDrawerOpen(!assetDrawerOpen || tab !== "目录");
              }}
            >
              <ListTree size={17} />
              <span>节点目录</span>
            </button>
            <button
              className="cv-tool"
              aria-label="团队资产，导入图片"
              aria-pressed={assetDrawerOpen && tab === "团队资产"}
              onClick={() => {
                setPanel(null);
                tools(undefined);
                setTab("团队资产");
                setAudioPanel(undefined);
                setAssetDrawerOpen(!assetDrawerOpen || tab !== "团队资产");
              }}
            >
              <FolderOpen size={17} />
              <span>团队资产</span>
            </button>
          </div>

          {/* 左下角悬浮画布控制条 + 4 列键帽快捷键 Popover（原型同款 .glass-sm） */}
          <div className="glass-sm absolute bottom-3.5 left-4 z-30 flex items-center gap-0.5 rounded-xl p-1 text-xs">
            <button
              type="button"
              onClick={() => setPanMode((v) => !v)}
              aria-label={panMode ? "抓手" : "选择"}
              data-cv-tip={panMode ? "切换为选择工具" : "切换为抓手工具"}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-pill-active px-2.5 font-medium text-fg transition-colors"
            >
              {panMode ? <Hand className="size-3.5" /> : <MousePointer2 className="size-3.5" />}
              <span>{panMode ? "抓手" : "选择"}</span>
            </button>
            <button
              type="button"
              onClick={arrangeNodes}
              disabled={!!selectLockNode || nodes.length === 0}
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
                              <kbd className="shrink-0 rounded-md border border-border-strong bg-pill px-1.5 py-0.5 font-mono text-[10px] text-fg">
                                {k}
                              </kbd>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
          <div className="glass-sm absolute bottom-3.5 right-4 z-30 flex items-center rounded-xl p-1 text-xs">
            <button className="cv-tool" aria-label="小地图" aria-pressed={mapOpen} onClick={() => setMapOpen(!mapOpen)}>
              <MapIcon size={14} />
            </button>
            <button className="cv-tool" aria-label="缩小" onClick={() => rf.zoomOut()}>
              <Minus size={15} />
            </button>
            <button
              type="button"
              onClick={() => rf.fitView({ padding: 0.24, duration: 260 })}
              title="适应屏幕显示全部节点"
              className="h-7 rounded-lg px-2 text-fg-2 tabular-nums transition-colors hover:bg-hover hover:text-fg"
            >
              {zoomPct}%
            </button>
            <button className="cv-tool" aria-label="放大" onClick={() => rf.zoomIn()}>
              <Plus size={15} />
            </button>
          </div>

          {/* 节点就近悬浮上下文操作台（紧贴所点节点下方，自动夹紧于安全区不越界、不遮挡左工具轨与底控制条） */}
          {selectedNode && !["movie", "audio"].includes(selectedNode.type) && dockPos && !creative && !movie && !audioPanel && (
            <div
              ref={dock}
              style={{ left: dockPos.left, top: dockPos.top, width: dockPos.width }}
              className="cv-dock pointer-events-none absolute z-20"
            >
              <CanvasContextDock
                key={selectedNode.id}
                startWithSkill={skillTarget === selectedNode.id}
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
                onToggleSelectMode={chooseReferences}
                onClose={() => setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)))}
              />
            </div>
          )}

          {/* 右键 / 双击 / 拖线到空白处的上下文菜单 */}
          {menu && !selectLockNode && (
            <div
              role="menu"
              aria-label={menu.kind === "add" ? "添加节点" : "节点操作"}
              style={{ left: menu.x, top: menu.y }}
              className="glass fade-in absolute z-40 max-h-[75%] w-44 overflow-auto rounded-2xl p-1.5"
            >
              {menu.kind === "add" ? (
                <>
                  <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-fg-3">{menu.from ? "接续节点" : "添加节点"}</div>
                  {menu.from?.port === "product" &&
                    menu.from.handleType === "source" &&
                    (["scene", "white_bg"] as const).map((tool) => {
                      const tpl = templates.find((t) => t.tool === tool && !t.archived);
                      return (
                        tpl && (
                          <MenuItem key={tool} icon={Layers} onClick={() => addFromMenu(menu, "generate", tpl.id)}>
                            {tool === "scene" ? "生成场景图" : "制作白底图"}
                          </MenuItem>
                        )
                      );
                    })}
                  {menu.from?.handleType === "source" && ["image", "product", "video"].includes(menu.from.port) && (
                    <MenuItem icon={Blocks} onClick={() => openTools({ source: materialOf(sourceOf(menu.from!.nodeId)) })}>
                      创作工具
                    </MenuItem>
                  )}
                  {menu.from?.port === "image" &&
                    menu.from.handleType === "source" &&
                    (["upscale", "outpaint"] as const).map((op) => (
                      <MenuItem
                        key={op}
                        icon={Wand2}
                        onClick={() => {
                          if (menu.from) spawnEditNode(menu.from.nodeId, op);
                          setMenu(null);
                        }}
                      >
                        {op === "upscale" ? "高清放大" : "智能扩图"}
                      </MenuItem>
                    ))}
                  {menu.from?.handleType === "source" && ["product", "image"].includes(menu.from.port) && (
                    <MenuItem icon={Sparkles} onClick={() => setSkillTarget(addFromMenu(menu, "generate"))}>
                      使用技能
                    </MenuItem>
                  )}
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
                        {menu.from?.handleType === "source"
                          ? ((
                              { generate: "继续生成", edit: "图片编辑", video: "制作视频", export: "多平台导出" } as Record<
                                string,
                                string
                              >
                            )[kind] ?? NODE_META[kind].label)
                          : NODE_META[kind].label}
                      </button>
                    );
                  })}
                </>
              ) : (
                menuNode && (
                  <>
                    <MenuItem
                      icon={Pencil}
                      onClick={() => {
                        setNaming({ ids: [menuNode.id], name: menuNode.label ?? "", group: false });
                        setMenu(null);
                      }}
                    >
                      重命名
                    </MenuItem>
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

          {movie && currentMovie?.type === "movie" && (
            <MovieEditor
              job={{canvas:canvas.id,user:library?.me??"local",target:"movie-"+movie.id}}
              filmNode={movie.id}
              filmService={filmService}
              filmJob={filmJobs.get(movie.id)}
              refreshFilms={refreshFilms}
              key={movie.id}
              title={currentMovie.label || currentMovie.section || labels.get(movie.id)!}
              mode={movie.mode}
              auto={movie.auto}
              data={currentMovie.data}
              sources={filmSources}
              assets={filmAssets}
              close={() => setMovie(undefined)}
              change={(data, added) => changeMovie(currentMovie, data, added)}
              exported={(id) => attachFilm(movie.id, id)}
              save={() => persist(serialized)}
              open={(mode) => setMovie({ id: movie.id, mode })}
              products={products}
              productId={productFor(currentMovie)}
              focusSource={movie.source}
              canAttach={(id) => {
                if (!id && nodes.length >= 300) return "画布已满，音频保留在资产中心";
                if (edges.length >= 600 && !edges.some(e=>e.source===id && e.target===currentMovie.id)) return "画布连线已满";
                if (id && wouldCycle(edges, id, currentMovie.id)) return "不能形成循环连线";
              }}
              preview={(r) => setPreviewing({ url: r.url, title: "导出成片", items: [r], resultId: r.id })}
              suspended={!!audioPanel || !!previewing}
            />
          )}
          {sound && !movie && !creative && !assetDrawerOpen && !menu && !previewing && (
            <SoundDock key={sound.id} node={sound} stage={stageSize} viewport={liveVp} nodes={nodes}
              films={linkedFilms} asset={filmAssets.get(sound.data.versions.at(-1) ?? "")}
              tool={audioPanel?.node === sound.id ? audioPanel.tool : undefined}
              editing={audioPanel?.node === sound.id && !!audioPanel.editing}
              open={tool => openSound(sound.id, tool)}
              close={() => setAudioPanel(undefined)}
              change={patch => update(sound.id, patch)}
              locate={id => {
                if (!id) return film(sound.id);
                setAudioPanel(undefined);
                takePlayback();
                setMovie({id,mode:"mini",source:sound.id});
              }}
              more={(x,y)=>openNodeMenu(sound.id,x,y)}
            >
              {audioPanel?.node === sound.id && audioPanel.editing && (
                <AudioPanel canvasId={canvas.id} user={library?.me ?? "local"}
                  initial={sound.data} productId={productFor(sound)}
                  media={filmAssets} canvasSources={filmSources} products={products} example={addExample}
                  duration={linkedFilms[0]?.type==="movie" ? linkedFilms[0].data.clips.reduce((sum,c)=>sum+(c.kind==="画面"?c.length:0),0) : undefined}
                  onDraft={draft => update(sound.id, {draft,role:draft.mode==="音色设计"?"配音":draft.mode})}
                  hidden={!!audioPanel.tool}
                  close={() => {
                    setAudioPanel(undefined);
                    if (!sound.data.versions.length) setNodes(ns=>ns.map(n=>n.id===sound.id?{...n,selected:false}:n));
                  }}
                  save={(data) => {
                    record();
                    update(sound.id,{...data,draft:undefined});
                    setAudioPanel(undefined);
                  }}
                />
              )}
            </SoundDock>
          )}
          {creative && (
            <CreativeTools
              key={creative.tool ?? "list"}
              state={creative}
              select={openTools}
              materials={materials}
              products={products}
              models={models}
              close={() => tools(undefined)}
              insert={insertTools}
              attachMedia={(id, title, m) => {
                const src = nodes.find((n) => n.id === m.node);
                if (nodes.length >= 300) return toast.error("画布已满，素材可在资产中心找到");
                const at = availablePosition(nodes, src ? { x: src.position.x + 312, y: src.position.y } : centerOfView());
                const node = addNode("media", at, { id, source: id === m.id ? undefined : m.id, node: m.node }, src);
                setNodes((ns) => ns.map((n) => (n.id === node ? { ...n, label: title.slice(0, 60) } : n)));
                tools(undefined);
                focusNode(node);
              }}
              refine={(m, op, step, ref) => {
                if (m.kind === "video") return;
                void refine(m.node ?? "", editSourceParam({ ...m, kind: m.kind }), undefined, {
                  op,
                  ...(ref ? { ref } : {}),
                  ...(step ? { settings: JSON.stringify(step) } : {}),
                });
              }}
              addResults={(m, t) => {
                insertTools(m, taskLabel(t), [], t);
                router.refresh();
              }}
              frame={(m, img, extend) => {
                const src = nodes.find((n) => n.id === m.node);
                if (nodes.length + (extend ? 2 : 1) > 300) return toast.error("画布节点已满");
                const at = availablePosition(nodes, src ? { x: src.position.x + 308, y: src.position.y } : centerOfView());
                const id = addNode(
                  "image",
                  at,
                  { ref: { kind: "upload", id: img.id, url: img.url }, derived: { node: m.node ?? "external" } },
                  src,
                );
                if (extend) {
                  const target = addNode(
                    "video",
                    { x: at.x + 308, y: at.y },
                    { ...defaultData("video"), prompt: "从尾帧继续，延续原有运镜与光影" },
                    src,
                  );
                  setEdges((es) => [
                    ...es,
                    withClass({ id: "e-" + id + "-" + target, source: id, target, sourceHandle: "image", targetHandle: "image" }),
                  ]);
                }
                tools(undefined);
                setTimeout(() => focusNode(id), 100);
              }}
            />
          )}
          {group && groupPlan && !selectLockNode && !panel && !creative && (
            <div className="cv-reference cv-group-bar">
              <button
                className="cv-primary"
                disabled={busy || !group.some((n) => isGen(n))}
                onClick={() =>
                  setPlanDialog({ mode: groupPlan.run.length || groupPlan.skipped.length ? "changed" : "all", ids: groupIds })
                }
              >
                {groupPlan.run.length || groupPlan.skipped.length
                  ? "运行本组 · " + costOf(groupPlan.run)
                  : "重新运行 · " + costOf(planRun(nodes, edges, lookups, "all", groupIds).run)}{" "}
                点
              </button>
              <button onClick={() => setGroupAction("layout")}>排列</button>
              <button onClick={() => openWorks(activeGroup)}>选图</button>
              <button onClick={() => setGroupAction("manage")}>管理分组</button>
            </div>
          )}
          {selectedNodes.length > 1 && !group && !selectLockNode && !creative && (
            <div className="cv-reference cv-group-bar">
              已选 {selectedNodes.length} 项
              {selectedWork.length > 1 && selectedWork.length <= 4 && selectedWork.every((r) => r.type === "image") && (
                <button onClick={() => setCompare(selectedWork.map((r) => r.id))}>对比</button>
              )}
              <button onClick={() => setGroupAction("create")}>编组</button>
              <button
                onClick={() => {
                  if (copy()) paste();
                }}
              >
                复制
              </button>
              {selectedWork.length > 0 && <button onClick={() => deliver(selectedWork, "商品")}>导出所选</button>}
            </div>
          )}
          {naming && (
            <form
              className="glass cv-name"
              onSubmit={(e) => {
                e.preventDefault();
                setNodes((ns) =>
                  ns.map((n) =>
                    naming.ids.includes(n.id)
                      ? { ...n, [naming.group ? "section" : "label"]: naming.name.trim() || undefined, selected: false }
                      : n,
                  ),
                );
                setNaming(null);
              }}
            >
              <input
                value={naming.name}
                maxLength={60}
                autoFocus
                aria-label={naming.group ? "分组名称" : "节点名称"}
                placeholder={naming.group ? "分组名称" : "节点名称"}
                onChange={(e) => setNaming({ ...naming, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setNaming(null);
                }}
              />
              <button type="button" onClick={() => setNaming(null)}>
                取消
              </button>
              <button className="font-semibold" disabled={!naming.name.trim()}>
                确定
              </button>
            </form>
          )}
          <input
            ref={uploadInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              e.target.value = "";
              const target = nodes.find((n) => n.id === uploadTarget.current);
              const source = target ? addNode("image", { x: target.position.x - 316, y: target.position.y }) : startSource("image");
              if (target) connect({ source, target: target.id, sourceHandle: "image", targetHandle: "image" });
              void uploadImage(source, file).catch((error) => toast.error(error.message));
            }}
          />
          {/* 空画布引导 */}
          {nodes.length === 0 && !audioPanel && !movie && (
            <div className="cv-start">
              <h2>从哪里开始创作？</h2>
              <div className="glass">
                <textarea
                  aria-label="创作描述"
                  rows={2}
                  placeholder="描述想要的画面，或添加商品…"
                  value={idea}
                  onChange={(e) => setIdea(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "/") {
                      e.preventDefault();
                      setStartSkills(true);
                    }
                    if (e.key === "@") {
                      e.preventDefault();
                      startSource("product");
                    }
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      addNode("generate", undefined, { ...defaultData("generate"), prompt: idea });
                      setIdea("");
                    }
                  }}
                />
                <div className="flex flex-wrap items-center gap-1">
                  <button onClick={() => startSource("product")}>
                    <Package size={15} />
                    选择商品
                  </button>
                  <button
                    onClick={() => {
                      uploadTarget.current = null;
                      uploadInput.current?.click();
                    }}
                  >
                    <ImageIcon size={15} />
                    上传图片
                  </button>
                  <QuickSkills
                    canvas
                    templates={templates}
                    open={startSkills}
                    setOpen={setStartSkills}
                    insert={(s) => setIdea([idea, s].filter(Boolean).join("，"))}
                    choose={(s) => {
                      const kind = s.tool === "video" ? "video" : "generate";
                      addNode(kind, undefined, {
                        ...defaultData(kind),
                        prompt: idea,
                        ratio: s.ratio,
                        skill: { name: s.name, prompt: renderPrompt(s) },
                        ...(models.some((m) => m.providerId + "::" + m.id === s.model) ? { modelKey: s.model } : {}),
                        ...(kind === "video" ? { duration: s.duration } : {}),
                      });
                      setIdea("");
                    }}
                  />
                  <button
                    onClick={() => {
                      addNode("generate", undefined, { ...defaultData("generate"), prompt: idea });
                      setIdea("");
                    }}
                  >
                    <Sparkles size={15} />
                    图片
                  </button>
                  <button
                    onClick={() => {
                      addNode("video", undefined, { ...defaultData("video"), prompt: idea });
                      setIdea("");
                    }}
                  >
                    <Film size={15} />
                    视频
                  </button>
                </div>
              </div>
              <div className="mt-3 flex justify-center gap-2">
                <button onClick={loadStarter}>加载标准电商示例</button>
                <Link className="self-center text-xs text-fg-2" href="/assets?tab=canvases&sub=workflows">
                  使用工作流
                </Link>
              </div>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="fade-in absolute top-16 left-1/2 z-20 -translate-x-1/2 rounded-full border border-border bg-elevated px-4 py-2 text-xs text-fg shadow-float"
            >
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
          <Side key={tab} name={tab} expanded={tab === "画布作品" && shelf.expanded} close={() => setAssetDrawerOpen(false)}>
            {tab === "团队资产" ? (
              <AssetPicker
                inline
                onClose={() => setAssetDrawerOpen(false)}
                onPick={(a) => {
                  addNode("image", undefined, { ref: { kind: "result", id: a.id, url: a.url } });
                  setAssetDrawerOpen(false);
                }}
              />
            ) : tab === "画布作品" ? (
              <Works
                items={canvasOutputs}
                shelf={shelf}
                change={setShelf}
                close={() => setAssetDrawerOpen(false)}
                locate={(id) => {
                  setAssetDrawerOpen(false);
                  focusNode(id);
                }}
                compare={setCompare}
                deliver={deliver}
                useOutput={useOutput}
                continueFrom={continueFrom}
              />
            ) : (
              <div className="cv-directory thin-scroll">
                <label>
                  <Search size={14} />
                  <input placeholder="搜索商品、节点、分组" value={query} onChange={(e) => setQuery(e.target.value)} />
                </label>
                <div className="cv-tabs flex-wrap">
                  {["全部", "图片", "视频", "精选", "运行中", "失败", "缺少输入"].map((f) => (
                    <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                      {f}
                    </button>
                  ))}
                </div>
                {!directory.some((i) => i.match) && <p className="my-8 text-center text-fg-3">没有匹配的节点</p>}
                {[...groups].map(([id, list]) => {
                  const rows = directory.filter((r) => (r.n.groupId ?? "") === id && r.match);
                  if (!rows.length) return null;
                  const closed = collapsed.includes(id) && !query;
                  const grid = grids.includes(id);
                  return (
                    <div key={id}>
                      <div className="mt-3 mb-1 flex items-center gap-1 text-xs">
                        <button
                          className="lib-icon"
                          aria-label={closed ? "展开目录" : "折叠目录"}
                          onClick={() => setCollapsed(closed ? collapsed.filter((g) => g !== id) : [...collapsed, id])}
                        >
                          <ChevronDown className={closed ? "-rotate-90" : ""} />
                        </button>
                        <button className="flex-1 truncate text-left font-medium" onClick={() => selectGroup(id, true)}>
                          {list[0]?.section ?? "未分组"} · {rows.length}
                        </button>
                        <button
                          className="lib-icon"
                          aria-label={grid ? "列表视图" : "宫格视图"}
                          onClick={() => setGrids(grid ? grids.filter((g) => g !== id) : [...grids, id])}
                        >
                          {grid ? <List /> : <LayoutGrid />}
                        </button>
                        <button className="lib-btn" onClick={() => openWorks(id)}>
                          选图
                        </button>
                      </div>
                      {!closed && (
                        <div className={grid ? "cv-dir-grid" : ""}>
                          {rows.map(({ n, label, thumb, duration, status }) => {
                            const Icon = ICONS[n.type];
                            return (
                              <button key={n.id} className="cv-row" aria-pressed={n.selected ?? false} onClick={() => focusNode(n.id)}>
                                {thumb ? <img loading="lazy" src={thumb} alt="" /> : <Icon size={16} />}
                                <span className="truncate">{label}</span>
                                <span className="ml-auto shrink-0 text-[10px] text-fg-3">
                                  {status ||
                                    (n.type === "video" ? "▶ " + (duration || n.data.duration + "s") : NODE_META[n.type].label)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Side>
        )}

        {/* 右侧停靠栏：工作流发布面板（Flex 独立分栏，零压盖画布与底部操作台） */}
        {panel && (
          <WorkflowPanel
            graph={scopedGraph}
            canvasId={canvas.id}
            dependencies={
              panel.groupId ? scopedGraph.nodes.filter((n) => n.groupId !== panel.groupId).map((n) => labels.get(n.id)!) : []
            }
            previews={canvasOutputs.filter((r) => !r.history && panel.draft.form.outputs.some((o) => o.node === r.nodeId)).slice(0, 5)}
            lookups={lookups}
            templateById={templateById}
            draft={panel.draft}
            onChange={(draft) => setPanel((p) => p && { ...p, draft, done: false, error: null })}
            published={panelVersion}
            dirty={!!panelVersion && graphKey(scopedGraph) !== panelVersion.key}
            busy={panel.busy}
            error={panel.error}
            done={panel.done}
            onPublish={() => void publish()}
            onClose={() => setPanel(null)}
            onLocate={focusNode}
          />
        )}
      </div>

      {groupAction === "create" && (
        <GroupForm
          rows={directory}
          initial={selectedNodes.map((n) => n.id)}
          close={() => setGroupAction(null)}
          save={(ids, section, groupColor) => {
            const groupId = newId("group");
            setNodes((ns) => ns.map((n) => (ids.includes(n.id) ? { ...n, groupId, section, groupColor, selected: false } : n)));
            setActiveGroup(groupId);
            setGroupAction(null);
          }}
        />
      )}
      {group && groupAction && groupAction !== "create" && (
        <Modal width={390} title={group[0]!.section!} close={() => setGroupAction(null)}>
          <div className="cv-sheet">
            {groupAction === "manage" && (
              <>
                <Colors
                  value={group[0]!.groupColor}
                  change={(groupColor) => setNodes((ns) => ns.map((n) => (n.groupId === activeGroup ? { ...n, groupColor } : n)))}
                />
                <button
                  className="lib-btn"
                  onClick={() => {
                    setNaming({ ids: groupIds, group: true, name: group[0]!.section! });
                    setGroupAction(null);
                  }}
                >
                  重命名
                </button>
                <button className="lib-btn" onClick={() => toggleGroup(activeGroup)}>
                  {folded.includes(activeGroup) ? "展开分组" : "折叠分组"}
                </button>
                <button className="lib-btn" onClick={() => setGroupAction("copy")}>
                  复制分组并更换商品
                </button>
                <button
                  className="lib-btn"
                  disabled={!groupPicks.length}
                  onClick={() => {
                    setGroupAction(null);
                    deliver(groupPicks, "分组");
                  }}
                >
                  导出本组精选 · {groupPicks.length}
                </button>
                <button className="lib-btn" onClick={() => openPanel(activeGroup)}>
                  {versions.has(activeGroup) ? "更新分组工作流 · v" + versions.get(activeGroup)!.version : "发布分组工作流"}
                </button>
                <button
                  className="lib-btn"
                  onClick={() => {
                    setNodes((ns) =>
                      ns.map((n) => (n.groupId === activeGroup ? { ...n, ...groupOf(), selected: false } : { ...n, selected: false })),
                    );
                    setFolded((old) => old.filter((id) => id !== activeGroup));
                    setActiveGroup("");
                    setGroupAction(null);
                  }}
                >
                  取消编组
                </button>
              </>
            )}
            {groupAction === "layout" &&
              ["自动", "宫格", "水平", "垂直"].map((layout) => (
                <button
                  key={layout}
                  className="lib-btn"
                  onClick={() => {
                    const pos = arrangeGroup(group, edges, layout);
                    setNodes((ns) => ns.map((n) => (pos.has(n.id) ? { ...n, position: pos.get(n.id)! } : n)));
                    setGroupAction(null);
                    setTimeout(() => void rf.fitView({ nodes: group, padding: 0.24, maxZoom: 1, duration: 200 }), 60);
                  }}
                >
                  {layout}排列
                </button>
              ))}
            {groupAction === "copy" && (
              <>
                <p className="text-fg-3">保留原组，复制节点和必要上游，不自动运行。</p>
                <button className="lib-btn" onClick={() => copyGroup()}>
                  原样复制
                </button>
                {workflowScope(graphNow, activeGroup).nodes.some((n) => n.type === "product") &&
                  products
                    .filter((p) => !p.archived)
                    .map((p) => (
                      <button key={p.id} className="cv-row" onClick={() => copyGroup(p.id)}>
                        {p.imageUrl && <img src={p.imageUrl} alt="" />}
                        {p.name} · {p.sku}
                      </button>
                    ))}
              </>
            )}
          </div>
        </Modal>
      )}
      {planDialog && plan && (
        <Modal
          title={planDialog.mode === "nodes" ? "运行节点" : planDialog.ids.length ? "运行本组" : "运行画布"}
          width={460}
          close={() => setPlanDialog(null)}
        >
          <div className="cv-sheet">
            {planDialog.mode !== "nodes" && (
              <div className="cv-tabs">
                {(["changed", "all"] as const).map((mode) => (
                  <button key={mode} aria-pressed={planDialog.mode === mode} onClick={() => setPlanDialog({ ...planDialog, mode })}>
                    {mode === "changed" ? "仅运行改动" : "全部重新生成"}
                  </button>
                ))}
              </div>
            )}
            {plan.run.map((id) => {
              const n = sourceOf(id)!;
              const info = resolveInputs(id, nodes, edges, lookups, new Set(plan.run));
              return (
                <div key={id} className="flex items-center gap-3">
                  <span className="flex-1 truncate">{labels.get(id)}</span>
                  {!!planDialog.ids.length && !planDialog.ids.includes(id) && <span className="text-fg-3">补跑上游</span>}
                  {n.type === "video" ? n.data.duration + " 秒 × " + info.count : info.count + " 张"}
                  <b>{info.cost} 点</b>
                </div>
              );
            })}
            {plan.skipped.map((id) => (
              <button
                key={id}
                className="rounded-xl bg-pill p-3 text-left leading-5 text-fg-2"
                onClick={() => {
                  setPlanDialog(null);
                  focusNode(id);
                }}
              >
                跳过 {labels.get(id)} · {resolveInputs(id, nodes, edges, lookups).problems[0] ?? "上游缺少输入"} · 定位
              </button>
            ))}
            <button
              className="cv-primary"
              disabled={!plan.run.length || busy}
              onClick={() => void submit(planDialog.mode, planDialog.ids, true)}
            >
              {plan.run.length ? "确认运行 · " + costOf(plan.run) + " 点" : "没有需要运行的节点"}
            </button>
          </div>
        </Modal>
      )}
      {compare.length > 0 && (
        <Compare items={compare.flatMap((id) => canvasOutputs.filter((r) => r.id === id))} close={() => setCompare([])} />
      )}
      {replacement && (
        <Modal title="替换下游输入" width={400} close={() => setReplacement(undefined)}>
          <div className="cv-sheet">
            {downstream.length ? (
              <>
                <p>以下节点将改用精修图，保留原图和已有结果。</p>
                {downstream.map((e) => (
                  <span key={e.id}>{labels.get(e.target)}</span>
                ))}
                <button
                  className="cv-primary"
                  onClick={() => {
                    setEdges((es) =>
                      es.map((e) => (downstream.includes(e) ? { ...e, id: newId("e"), source: replacement.nodeId } : e)),
                    );
                    setReplacement(undefined);
                  }}
                >
                  确认替换
                </button>
              </>
            ) : (
              <p>原图没有可替换的下游图片连接，可从精修图继续创作。</p>
            )}
          </div>
        </Modal>
      )}
      {reviewAsset && (
        <Lightbox
          asset={reviewAsset}
          versions={[]}
          position="画布作品"
          review={reviewOpen}
          setReview={setReviewOpen}
          onClose={() => setReviewAsset(undefined)}
          actions={
            <button className="lib-btn" onClick={() => setReviewAsset(undefined)}>
              返回画布作品
            </button>
          }
        />
      )}
      {picking && (
        <AssetPicker
          team={picking === "reference" || picking.startsWith("attach:")}
          onClose={() => setPicking(null)}
          onPick={(a) => {
            const ref: ImageRef = { kind: "result", id: a.id, url: a.url };
            if (picking === "reference" || picking.startsWith("attach:")) {
              const target = nodes.find((n) => n.id === (picking === "reference" ? selectLockNode : picking.slice(7)))!;
              if (picking === "reference") {
                const previous = [...nodes, ...staged].find((n) => n.type === "image" && n.data.ref?.id === a.id);
                if (previous) {
                  if (!references.includes(previous.id)) toggleReference(previous.id);
                  setPicking(null);
                  return;
                }
              }
              const source = newId("image");
              const node: FlowNode = {
                id: source,
                type: "image",
                data: { ref },
                position: availablePosition([...nodes, ...staged], { x: target.position.x - 320, y: target.position.y }),
              };
              if (picking === "reference") {
                setStaged([...staged, node]);
                toggleReference(source);
              } else if (target.type === "generate" && refSources(target.id).length >= MAX_REFS) setNotice("最多引用 4 张图片");
              else {
                setNodes((ns) => [...ns, node]);
                connect({ source, target: target.id, sourceHandle: "image", targetHandle: "image" });
              }
            } else update(picking, { ref });
            setPicking(null);
          }}
        />
      )}

      {previewing && (
        <Preview
          {...previewing}
          onClose={() => setPreviewing(null)}
          onPick={starResult}
          onReview={review}
          onRefine={(id) => {
            const r = canvasOutputs.find((w) => w.id === id);
            if (r) void refine(r.nodeId, "result:" + id);
          }}
          works={canvasOutputs}
          onExport={(id) => {
            setPreviewing(null);
            setExporting([id]);
          }}
          onUse={(id) => {
            const r = canvasOutputs.find((w) => w.id === id);
            if (r) useOutput(r);
          }}
          onSplit={(r) => {
            if (previewing.nodeId) detachResult(previewing.nodeId, r);
            setPreviewing(null);
          }}
        />
      )}

      <ExportDialog
        open={exporting !== null}
        onClose={() => {
          setExporting(null);
          setFolders({});
        }}
        count={exporting?.length ?? 0}
        videoCount={exporting ? canvasOutputs.filter((r) => r.type !== "image" && exporting.includes(r.id)).length : 0}
        presets={presets}
        onExport={(c) => {
          const f = exportForm.current;
          if (!f || !exporting) return;
          (f.elements.namedItem("resultIds") as HTMLInputElement).value = exporting.join(",");
          (f.elements.namedItem("presets") as HTMLInputElement).value = c.presets.join(",");
          (f.elements.namedItem("fit") as HTMLInputElement).value = c.fit;
          (f.elements.namedItem("layoutId") as HTMLInputElement).value = c.layoutId ?? "";
          (f.elements.namedItem("folders") as HTMLInputElement).value = JSON.stringify(folders);
          f.submit();
          setFolders({});
          setExporting(null);
        }}
      />
      <form ref={exportForm} method="post" action="/api/exports" target="canvas-export-frame" className="hidden">
        <input type="hidden" name="folders" />
        <input type="hidden" name="resultIds" />
        <input type="hidden" name="presets" />
        <input type="hidden" name="fit" />
        <input type="hidden" name="layoutId" />
      </form>
      <iframe name="canvas-export-frame" title="导出" className="hidden" />
    </CanvasContext.Provider>
  );
}

function MenuItem({
  icon: ItemIcon,
  danger,
  onClick,
  children,
}: {
  icon: LucideIcon;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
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

function AssetPicker({
  onClose,
  onPick,
  inline = false,
  team = false,
}: {
  inline?: boolean;
  team?: boolean;
  onClose: () => void;
  onPick: (a: AssetView) => void;
}) {
  const [search, setSearch] = useState("");
  const latest = useRef(0);
  const [scope, setScope] = useState<"mine" | "team">(inline || team ? "team" : "mine");
  const [items, setItems] = useState<AssetView[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (s: "mine" | "team", cursor?: string | null) => {
      const request = ++latest.current;
      setLoading(true);
      const r = await api<{ items: AssetView[]; next: string | null }>(
        `/api/assets?scope=${s}&q=${encodeURIComponent(search.trim())}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      if (request !== latest.current) return;
      setLoading(false);
      if (!r.ok) return;
      setItems((prev) => (cursor ? [...prev, ...r.data.items] : r.data.items));
      setNext(r.data.next);
    },
    [search],
  );

  useEffect(() => {
    setItems([]);
    setNext(null);
    setLoading(true);
    const timer = setTimeout(() => void load(scope), search ? 180 : 0);
    return () => {
      clearTimeout(timer);
      latest.current++;
    };
  }, [scope, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role={inline ? "region" : "dialog"}
      aria-modal={inline ? undefined : true}
      aria-label="从资产中心选图"
      className={inline ? "cv-inline-assets" : "fixed inset-0 z-50 grid place-items-center bg-backdrop p-4 backdrop-blur-xs"}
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
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid size-8 place-items-center rounded-lg text-fg-2 hover:bg-hover hover:text-fg"
          >
            <X className="size-4" strokeWidth={1.75} />
          </button>
        </div>
        <label className="mx-2 mt-2 flex items-center gap-2 rounded-xl bg-pill px-3 py-2 text-xs text-fg-2">
          <Search size={14} />
          <input
            maxLength={100}
            className="min-w-0 flex-1 bg-transparent outline-none"
            value={search}
            placeholder="搜索商品名称或 SKU"
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="overflow-y-auto p-4">
          {items.length === 0 && !loading ? (
            <p className="py-16 text-center text-[13px] text-fg-3">{search ? "没有匹配的图片" : "还没有作品"}</p>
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
              <button
                type="button"
                disabled={loading}
                onClick={() => load(scope, next)}
                className="h-8 rounded-lg border border-border px-3 text-xs text-fg-btn hover:bg-hover disabled:opacity-50"
              >
                {loading ? "加载中…" : "加载更多"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Preview({
  url,
  title,
  items,
  resultId,
  nodeId,
  onClose,
  onPick,
  onUse,
  onReview,
  onRefine,
  works,
  onSplit,
  onExport,
}: {
  url: string;
  title: string;
  items?: ResultView[];
  resultId?: string;
  nodeId?: string;
  onClose: () => void;
  onPick: (id: string) => Promise<boolean>;
  onUse: (id: string) => void;
  onReview: (id: string) => void;
  onRefine: (id: string) => void;
  works: Work[];
  onSplit: (item: ResultView) => void;
  onExport: (id: string) => void;
}) {
  const [index, setIndex] = useState(Math.max(0, items?.findIndex((r) => (resultId ? r.id === resultId : r.url === url)) ?? 0));
  const [zoom, setZoom] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const current = items?.[index];
  const currentWork = works.find((w) => w.id === current?.id);
  const count = items?.length ?? 1;
  const move = useCallback(
    (delta: number) => {
      setIndex((i) => (i + count + delta) % count);
      setZoom(1);
    },
    [count],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key.toLowerCase() === "s" && !e.metaKey && !e.ctrlKey && current) {
        if (!current.picked && !picked.includes(current.id))
          void onPick(current.id).then((ok) => {
            if (ok) setPicked((old) => [...old, current.id]);
          });
      } else if (["ArrowLeft", "ArrowUp"].includes(e.key)) move(-1);
      else if (["ArrowRight", "ArrowDown"].includes(e.key)) move(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose, move, current, picked, onPick]);
  return (
    <div className="cv-preview" role="dialog" aria-modal="true" aria-label={title}>
      <header>
        <span>
          {currentWork?.label ?? title}　{index + 1} / {count}
        </span>
        <button aria-label="关闭预览" autoFocus onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <div
        className="cv-view"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        onWheel={(e) => setZoom((z) => Math.max(1, Math.min(4, z - Math.sign(e.deltaY) * 0.25)))}
      >
        {current?.type==="audio"? <audio src={current.url} controls/>:current?.type === "video" ? (
          <video src={current.url} controls autoPlay muted playsInline />
        ) : (
          <img
            src={current?.url ?? url}
            alt={title}
            style={{ width: zoom * 100 + "%", height: zoom * 100 + "%" }}
            onDoubleClick={() => setZoom(zoom === 1 ? 2 : 1)}
          />
        )}
      </div>
      {count > 1 && (
        <>
          <button className="cv-prev" aria-label="上一项" onClick={() => move(-1)}>
            <ArrowLeft size={18} />
          </button>
          <button className="cv-next" aria-label="下一项" onClick={() => move(1)}>
            <ArrowLeft size={18} className="rotate-180" />
          </button>
        </>
      )}
      <footer>
        {current?.type !== "video" && current?.type!=="audio" && <button onClick={() => setZoom(zoom === 1 ? 2 : 1)}>{Math.round(zoom * 100)}%</button>}
        {current && (
          <>
            {current.type === "image" && <button onClick={() => onRefine(current.id)}>精修</button>}
            <button onClick={() => onReview(current.id)}>请同事确认</button>
            {works.some((w) => w.id === current.id && !w.derived) && (
              <button className="cv-use" onClick={() => onUse(current.id)}>
                设为输出
              </button>
            )}
            <button
              title="精选 (S)"
              disabled={current.picked || picked.includes(current.id)}
              onClick={async () => {
                if (await onPick(current.id)) setPicked((old) => [...old, current.id]);
              }}
            >
              <Star size={14} />
              {current.picked || picked.includes(current.id) ? "已精选" : "精选"}
            </button>
            {nodeId && current.type === "image" && <button onClick={() => onSplit(current)}>拆出为图片</button>}
            <button onClick={() => onExport(current.id)}>导出当前</button>
          </>
        )}
      </footer>
    </div>
  );
}
