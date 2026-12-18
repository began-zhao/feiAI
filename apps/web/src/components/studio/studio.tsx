"use client";

import * as Popover from "@radix-ui/react-popover";
import {
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronDown,
  Film,
  Layers,
  Loader2,
  Lock,
  Pin,
  Plus,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Unlock,
  Upload,
  Volume2,
  Wand2,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TemplateSwatch } from "@/components/template-swatch";
import type { ModelView, ProductView, TaskView, TemplateView, WorkflowView } from "@/lib/types";
import { ProductThumb } from "../product-thumb";
import { toast } from "../toast";
import { Dialog } from "../ui";
import { nearestRatio } from "./first-frame-picker";
import { TaskFeed } from "./task-feed";

type MediaMode = "image" | "video";
type VideoMode = "first_frame" | "first_last" | "text_to_video" | "omni_ref";
type BackendTool = "scene" | "white_bg" | "free" | "video";
type Ratio = "1:1" | "3:4" | "9:16" | "16:9";
type ModelTier = "fast" | "quality" | "manual";
type FramePickerSlot = "image" | "start" | "end" | "omni";
type FramePickerTab = "recent" | "sku" | "upload";

interface UploadedRef {
  id: string;
  url: string;
  width?: number;
  height?: number;
}

interface VideoSlotItem {
  ref: { kind: "result" | "upload" | "product"; id: string };
  url: string;
  label: string;
  productId?: string;
  width?: number;
  height?: number;
}

const VIDEO_MODES: { id: VideoMode; label: string; badge: string; desc: string }[] = [
  { id: "first_frame", label: "首帧生视频", badge: "最常用", desc: "选 1 张首帧或近期场景图，让商品自然动起来" },
  { id: "first_last", label: "首尾帧", badge: "支持互换", desc: "指定起止两张画面，平滑衔接过渡运镜" },
  { id: "text_to_video", label: "文生视频", badge: "免传图", desc: "无需上传底图，纯文字直出氛围空镜与短片" },
  { id: "omni_ref", label: "全能参考", badge: "多图参考", desc: "支持最多 4 张多角度/场景参考素材组合出片" },
];

const CAMERA_GROUP_ORDER = ["基础推拉摇移", "商品质感展示", "氛围大片运镜"] as const;

const CAMERA_PRESET_META: Record<string, { group: (typeof CAMERA_GROUP_ORDER)[number]; icon: string; desc: string }> = {
  缓慢推近: { group: "基础推拉摇移", icon: "↗", desc: "中景平稳推近至商品特写，突出材质细节" },
  平稳拉远: { group: "基础推拉摇移", icon: "↙", desc: "从细节特写缓缓拉远展示完整场景构图" },
  水平左移: { group: "基础推拉摇移", icon: "←", desc: "轨道镜头匀速向左平移，展现空间层次" },
  水平右移: { group: "基础推拉摇移", icon: "→", desc: "轨道镜头匀速向右平移，留出右侧排版位" },
  环绕展示: { group: "商品质感展示", icon: "↻", desc: "镜头围绕商品缓慢半圈环绕，呈现立体轮廓" },
  低角度抬升: { group: "商品质感展示", icon: "↑", desc: "低机位仰拍缓缓抬升，塑造高端旗舰气场" },
  光影扫过: { group: "商品质感展示", icon: "✦", desc: "固定机位，柔和流光掠过金属与玻璃高光" },
  悬浮旋转: { group: "商品质感展示", icon: "◎", desc: "商品轻盈悬浮原地慢转，纯享立体质感" },
  希区柯克变焦: { group: "氛围大片运镜", icon: "◈", desc: "主体大小稳定而背景剧烈拉伸，强视觉吸睛" },
  焦点转移: { group: "氛围大片运镜", icon: "◉", desc: "焦点从前景虚化平滑切换至商品核心卖点" },
  微距巡游: { group: "氛围大片运镜", icon: "⌖", desc: "贴近商品表面纹理缓慢滑过，强化工艺质感" },
  自然微动: { group: "氛围大片运镜", icon: "〰", desc: "商品稳固不动，蒸汽、水波与树影轻柔微动" },
};

type ShowcaseKind = "scene" | "video" | "workflow";

interface ShowcaseCase {
  id: string;
  kind: ShowcaseKind;
  badge: string;
  title: string;
  author: string;
  model: string;
  ratio: Ratio;
  imageUrl: string | null;
  template?: TemplateView;
  productId?: string;
  prompt: string;
}

const RATIO_SPECS: { id: Ratio; label: string; platform: string; bw: number; bh: number; imgPx: string; vidPx: string }[] = [
  { id: "1:1", label: "1:1", platform: "淘宝/天猫", bw: 16, bh: 16, imgPx: "1024 × 1024", vidPx: "720 × 720" },
  { id: "3:4", label: "3:4", platform: "小红书/京东", bw: 13, bh: 17, imgPx: "896 × 1152", vidPx: "640 × 854" },
  { id: "9:16", label: "9:16", platform: "抖店/快手", bw: 11, bh: 19, imgPx: "768 × 1344", vidPx: "720 × 1280" },
  { id: "16:9", label: "16:9", platform: "横版海报", bw: 20, bh: 11, imgPx: "1344 × 768", vidPx: "1280 × 720" },
];

const QUALITY_CHIPS = [
  "保留商品 Logo 与文字完全不变形",
  "自然柔和的产品底部接触投影",
  "顶部留白 25% 方便后期排版文案",
  "高反光玻璃/金属边缘立体轮廓光",
  "商业杂志级微距浅景深质感",
];

const modelKeyOf = (m: ModelView) => `${m.providerId}::${m.id}`;

export function Studio(props: {
  products: ProductView[];
  templates: TemplateView[];
  models: ModelView[];
  initialTasks: TaskView[];
}) {
  const router = useRouter();
  const [homeSubView, setHomeSubView] = useState<"discover" | "feed">("discover");
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  const [showMiniDock, setShowMiniDock] = useState(false);
  const [heroMode, setHeroMode] = useState<"gen" | "canvas">("gen");
  const [mediaMode, setMediaMode] = useState<MediaMode>("image");
  const [videoMode, setVideoMode] = useState<VideoMode>("first_frame");
  const [showcaseTab, setShowcaseTab] = useState<"all" | ShowcaseKind>("all");
  const [showcaseSearch, setShowcaseSearch] = useState("");
  const [activeCase, setActiveCase] = useState<ShowcaseCase | null>(null);
  const [swapSkuId, setSwapSkuId] = useState<string | undefined>(() => props.products[0]?.id);
  const [casePromptOpen, setCasePromptOpen] = useState(false);

  // 图片模式灵活参考来源：支持「不选图（默认自由生成）」「商品库 SKU」「临时上传图（免建档）」
  const [productId, setProductId] = useState<string | undefined>(undefined);
  const [uploadedRef, setUploadedRef] = useState<UploadedRef | null>(null);
  // 视频模式槽位：首帧 / 尾帧 / 全能参考（最多 4 张），三源合一（近期出图 / 商品库 SKU / 本地上传）
  const [videoStart, setVideoStart] = useState<VideoSlotItem | null>(null);
  const [videoEnd, setVideoEnd] = useState<VideoSlotItem | null>(null);
  const [omniRefs, setOmniRefs] = useState<VideoSlotItem[]>([]);
  const [pickerSlot, setPickerSlot] = useState<FramePickerSlot>("image");
  const [pickerTab, setPickerTab] = useState<FramePickerTab>("recent");
  const [lockProduct, setLockProduct] = useState(true);
  const [templateId, setTemplateId] = useState<string | undefined>(undefined);
  const [userPrompt, setUserPrompt] = useState("");
  const [showAssembled, setShowAssembled] = useState(false);

  // 模型与参数
  const [modelTier, setModelTier] = useState<ModelTier>("quality");
  const [manualModelKey, setManualModelKey] = useState<string>("");
  const [pinnedModels, setPinnedModels] = useState<string[]>([]);
  const [ratio, setRatio] = useState<Ratio>("1:1");
  const [count, setCount] = useState<number>(4);
  const [videoCount, setVideoCount] = useState<number>(1);
  const [duration, setDuration] = useState<5 | 10>(5);
  const [audio, setAudio] = useState<boolean>(false);

  // Popover 显隐（单选弹窗选中即关；多参数弹窗连调保持展开）
  const [refPopOpen, setRefPopOpen] = useState(false);
  const [vmodePopOpen, setVmodePopOpen] = useState(false);
  const [skuSearch, setSkuSearch] = useState("");
  const [modelPopOpen, setModelPopOpen] = useState(false);
  const [tplPopOpen, setTplPopOpen] = useState(false);
  const [paramsPopOpen, setParamsPopOpen] = useState(false);
  const [assistPopOpen, setAssistPopOpen] = useState(false);

  // 任务队列与提交态
  const [tasks, setTasks] = useState<TaskView[]>(props.initialTasks);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingRef, setUploadingRef] = useState(false);
  const [recentCanvases, setRecentCanvases] = useState<{ id: string; name: string; nodes: number; updatedAt: string }[]>([]);
  const [teamWorkflows, setTeamWorkflows] = useState<WorkflowView[]>([]);
  const [launchingCanvas, setLaunchingCanvas] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const ambientRef = useRef<HTMLDivElement>(null);
  const handoffToastRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("feiai:pinned-models");
      if (raw) setPinnedModels(JSON.parse(raw) as string[]);
    } catch {
      // ignore
    }
  }, []);

  // 支持从侧栏历史 / 商品库 / 资产灯箱带参数直达：?view=feed | ?mode=canvas | ?productId=... | ?mode=video&videoResultId=...
  useEffect(() => {
    let cleanTimer: number | undefined;
    const scheduleCleanUrl = () => {
      cleanTimer = window.setTimeout(() => {
        window.history.replaceState(null, "", "/studio");
      }, 0);
    };
    try {
      const sp = new URLSearchParams(window.location.search);
      const view = sp.get("view");
      const mode = sp.get("mode");
      const pid = sp.get("productId");
      if (view === "feed") {
        setHomeSubView("feed");
        scheduleCleanUrl();
      } else if (mode === "canvas") {
        setHeroMode("canvas");
        scheduleCleanUrl();
      } else if (pid) {
        const found = props.products.find((p) => p.id === pid);
        if (found) {
          setHeroMode("gen");
          setMediaMode("image");
          setProductId(found.id);
          setUploadedRef(null);
          const key = `product:${found.id}`;
          if (handoffToastRef.current !== key) {
            handoffToastRef.current = key;
            toast.success(`已携带商品「${found.name}」进入创作`);
          }
        }
        scheduleCleanUrl();
      } else if (mode === "video") {
        const rid = sp.get("videoResultId");
        const rawUrl = sp.get("videoUrl");
        const label = sp.get("videoLabel") || "资产首帧";
        setHeroMode("gen");
        setMediaMode("video");
        setVideoMode("first_frame");
        if (rid && rawUrl && (rawUrl.startsWith("/api/") || rawUrl.startsWith("/demo/"))) {
          setVideoStart({ ref: { kind: "result", id: rid }, url: rawUrl, label });
          const key = `video:${rid}`;
          if (handoffToastRef.current !== key) {
            handoffToastRef.current = key;
            toast.success(`已将「${label}」填入视频首帧`);
          }
        }
        scheduleCleanUrl();
      }
    } catch {
      // ignore
    }
    return () => {
      if (cleanTimer !== undefined) window.clearTimeout(cleanTimer);
    };
  }, [props.products]);

  // 支持同页从侧栏「最近记录 → 创作」即时切到生成记录
  useEffect(() => {
    const onView = (ev: Event) => {
      const target = (ev as CustomEvent<string>).detail;
      if (target === "feed" || target === "discover") setHomeSubView(target);
    };
    window.addEventListener("feiai:studio-view", onView);
    return () => window.removeEventListener("feiai:studio-view", onView);
  }, []);

  // 拉取真实最近画布与团队工作流，确保首页「无限画布」完全真实数据驱动、零中转直达 /canvas/[id]
  useEffect(() => {
    let alive = true;
    Promise.all([
      fetch("/api/canvases")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/workflows")
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([cJson, wJson]: [
      { canvases?: { id: string; name: string; nodes: number; updatedAt: string }[] } | null,
      { workflows?: WorkflowView[] } | null,
    ]) => {
      if (!alive) return;
      if (cJson?.canvases) {
        // 有节点的画布优先展示，避免新建的空白草稿把已有作品挤掉
        const sorted = [...cJson.canvases].sort((a, b) => {
          const aHas = a.nodes > 0 ? 1 : 0;
          const bHas = b.nodes > 0 ? 1 : 0;
          if (aHas !== bHas) return bHas - aHas;
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        });
        setRecentCanvases(sorted.slice(0, 4));
      }
      if (wJson?.workflows) setTeamWorkflows(wJson.workflows.slice(0, 3));
    });
    return () => {
      alive = false;
    };
  }, []);

  async function launchNewCanvas(key: string, name = "未命名画布") {
    if (launchingCanvas) return;
    setLaunchingCanvas(key);
    try {
      const res = await fetch("/api/canvases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !json.id) {
        toast.error(json.error ?? "创建画布失败");
        return;
      }
      router.push(`/canvas/${json.id}`);
    } finally {
      setLaunchingCanvas(null);
    }
  }

  async function openWorkflowInCanvas(w: WorkflowView) {
    if (launchingCanvas) return;
    if (w.canvasId) {
      router.push(`/canvas/${w.canvasId}`);
      return;
    }
    setLaunchingCanvas(`wf:${w.id}`);
    try {
      const res = await fetch(`/api/workflows/${w.id}/fork`, { method: "POST" });
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !json.id) {
        toast.error(json.error ?? "打开工作流失败");
        return;
      }
      router.push(`/canvas/${json.id}`);
    } finally {
      setLaunchingCanvas(null);
    }
  }

  function openLatestOrNewCanvas() {
    const latest = recentCanvases[0];
    if (latest) {
      router.push(`/canvas/${latest.id}`);
      return;
    }
    void launchNewCanvas("latest", "未命名画布");
  }

  const product = useMemo(() => props.products.find((p) => p.id === productId), [props.products, productId]);
  const template = useMemo(() => props.templates.find((t) => t.id === templateId), [props.templates, templateId]);

  const whiteBgTemplates = useMemo(() => props.templates.filter((t) => t.tool === "white_bg"), [props.templates]);
  const sceneTemplates = useMemo(() => props.templates.filter((t) => t.tool === "scene"), [props.templates]);
  const videoTemplates = useMemo(() => props.templates.filter((t) => t.tool === "video"), [props.templates]);

  // 自动推导后端 tool，100% 兼容 /api/tasks 协议
  const effectiveTool: BackendTool = useMemo(() => {
    if (mediaMode === "video") return "video";
    if (template?.tool === "white_bg") return "white_bg";
    if (template?.tool === "scene") return "scene";
    if ((product || uploadedRef) && lockProduct) return "scene";
    return "free";
  }, [mediaMode, template, product, uploadedRef, lockProduct]);

  const toolModels = useMemo(() => {
    const filtered = props.models.filter((m) => m.tools.includes(effectiveTool));
    const list = filtered.length ? filtered : props.models.filter((m) => m.tools.includes(mediaMode === "video" ? "video" : "free"));
    return [...list].sort((a, b) => Number(pinnedModels.includes(modelKeyOf(b))) - Number(pinnedModels.includes(modelKeyOf(a))));
  }, [props.models, effectiveTool, mediaMode, pinnedModels]);

  const fastModel = useMemo(() => {
    if (!toolModels.length) return undefined;
    return [...toolModels].sort((a, b) => a.creditsPerImage - b.creditsPerImage)[0];
  }, [toolModels]);

  const qualityModel = useMemo(() => {
    if (!toolModels.length) return undefined;
    return [...toolModels].sort((a, b) => b.creditsPerImage - a.creditsPerImage)[0];
  }, [toolModels]);

  const activeModel = useMemo(() => {
    if (modelTier === "fast") return fastModel ?? toolModels[0];
    if (modelTier === "quality") return qualityModel ?? toolModels[0];
    return toolModels.find((m) => modelKeyOf(m) === manualModelKey) ?? toolModels[0];
  }, [modelTier, fastModel, qualityModel, toolModels, manualModelKey]);

  const isVideo = mediaMode === "video";
  const batchCount = isVideo ? videoCount : count;
  const cost = (activeModel?.creditsPerImage ?? 0) * batchCount * (isVideo ? duration : 1);

  const hasRef = !!(uploadedRef || product);
  const activeVideoModeMeta = VIDEO_MODES.find((m) => m.id === videoMode) ?? VIDEO_MODES[0]!;
  const canSubmitVideo =
    videoMode === "text_to_video"
      ? Boolean(userPrompt.trim() || template)
      : videoMode === "omni_ref"
        ? Boolean(omniRefs.length > 0 || userPrompt.trim() || template)
        : Boolean(videoStart);
  const canSubmit =
    !!activeModel &&
    !submitting &&
    (isVideo ? canSubmitVideo : Boolean(userPrompt.trim() || template || product || uploadedRef));

  const recentGeneratedImages = useMemo<VideoSlotItem[]>(() => {
    const out: VideoSlotItem[] = [];
    const seen = new Set<string>();
    for (const t of tasks) {
      if (t.status !== "succeeded") continue;
      const prod = t.productId ? props.products.find((p) => p.id === t.productId) : undefined;
      for (const r of t.results) {
        if (r.type !== "image" || seen.has(r.id)) continue;
        seen.add(r.id);
        out.push({
          ref: { kind: "result", id: r.id },
          url: r.url,
          label: prod ? `近期出图 · ${prod.name.split(" ")[0]}` : "近期出图",
          productId: prod?.id,
          width: r.width ?? undefined,
          height: r.height ?? undefined,
        });
        if (out.length >= 12) return out;
      }
    }
    return out;
  }, [tasks, props.products]);

  const groupedVideoTemplates = useMemo(() => {
    const groups: { title: string; items: { tpl: TemplateView; icon: string; desc: string }[] }[] = CAMERA_GROUP_ORDER.map((title) => ({
      title,
      items: [],
    }));
    const custom: { tpl: TemplateView; icon: string; desc: string }[] = [];
    for (const tpl of videoTemplates) {
      const meta = CAMERA_PRESET_META[tpl.name];
      if (meta) {
        const g = groups.find((x) => x.title === meta.group);
        g?.items.push({ tpl, icon: meta.icon, desc: meta.desc });
      } else {
        custom.push({ tpl, icon: "◎", desc: "团队自定义运镜预设" });
      }
    }
    const result = groups.filter((g) => g.items.length > 0);
    if (custom.length > 0) result.push({ title: "团队自定义运镜", items: custom });
    return result;
  }, [videoTemplates]);

  // ---- 轮询：有进行中任务时每 1.5s 刷新；完成时同步刷新服务端额度 ----
  const hasRunning = tasks.some((t) => t.status === "queued" || t.status === "running");
  const prevStatus = useRef(new Map(tasks.map((t) => [t.id, t.status])));

  const refresh = useCallback(async () => {
    const res = await fetch("/api/tasks", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { tasks: TaskView[] };
    const finished = data.tasks.some((t) => {
      const before = prevStatus.current.get(t.id);
      return (before === "queued" || before === "running") && (t.status === "succeeded" || t.status === "failed");
    });
    prevStatus.current = new Map(data.tasks.map((t) => [t.id, t.status]));
    setTasks(data.tasks);
    if (finished) router.refresh();
  }, [router]);

  useEffect(() => {
    if (!hasRunning) return;
    const id = setInterval(refresh, 1500);
    return () => clearInterval(id);
  }, [hasRunning, refresh]);

  function productToSlot(p: ProductView): VideoSlotItem | null {
    const url = p.originalUrl ?? p.imageUrl;
    if (!url) return null;
    return { ref: { kind: "product", id: p.id }, url, label: `${p.name} · ${p.sku}`, productId: p.id };
  }

  function openFramePicker(slot: FramePickerSlot) {
    setPickerSlot(slot);
    if (slot === "image") {
      setPickerTab("sku");
    } else if (recentGeneratedImages.length === 0) {
      setPickerTab("sku");
    } else {
      setPickerTab("recent");
    }
    setRefPopOpen(true);
  }

  function applySlotItem(item: VideoSlotItem) {
    if (pickerSlot === "image") {
      if (item.ref.kind === "product") {
        setProductId(item.ref.id);
        setUploadedRef(null);
      } else {
        setUploadedRef({ id: item.ref.id, url: item.url, width: item.width, height: item.height });
        setProductId(item.productId);
      }
      setRefPopOpen(false);
      return;
    }
    if (pickerSlot === "end") {
      setVideoEnd(item);
      setRefPopOpen(false);
      toast.success("已设为视频尾帧");
      return;
    }
    if (pickerSlot === "omni") {
      setOmniRefs((prev) => {
        if (prev.length >= 4 || prev.some((x) => x.ref.kind === item.ref.kind && x.ref.id === item.ref.id)) return prev;
        return [...prev, item];
      });
      setRefPopOpen(false);
      toast.success("已加入全能参考素材");
      return;
    }
    // start frame
    setVideoStart(item);
    if (item.width && item.height) setRatio(nearestRatio(item.width, item.height));
    setRefPopOpen(false);
    toast.success("已设为视频首帧");
  }

  function swapVideoFrames() {
    if (!videoStart && !videoEnd) return;
    const prevStart = videoStart;
    setVideoStart(videoEnd);
    setVideoEnd(prevStart);
    toast("⇄ 已互换首帧与尾帧");
  }

  function switchMediaMode(next: MediaMode) {
    setMediaMode(next);
    if (next === "video") {
      if (template && template.tool !== "video") setTemplateId(undefined);
      setRatio("9:16");
      // 仅当用户在图片模式已主动挂了参考图或商品时顺手承接；未选时保持干净的 `+ 首帧` 空槽，不替用户擅自选图
      if (!videoStart) {
        if (uploadedRef) {
          setVideoStart({
            ref: { kind: "upload", id: uploadedRef.id },
            url: uploadedRef.url,
            label: "临时参考图",
            width: uploadedRef.width,
            height: uploadedRef.height,
          });
        } else if (product) {
          const slot = productToSlot(product);
          if (slot) setVideoStart(slot);
        }
      }
    } else {
      if (template && template.tool === "video") setTemplateId(undefined);
      setRatio("1:1");
    }
  }

  function togglePinModel(key: string) {
    setPinnedModels((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [key, ...prev];
      try {
        window.localStorage.setItem("feiai:pinned-models", JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  async function handleUploadRef(file: File) {
    setUploadingRef(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { id?: string; url?: string; width?: number; height?: number; error?: string };
      if (!res.ok || !data.id || !data.url) {
        toast.error(data.error ?? "图片上传失败");
        return;
      }
      if (isVideo) {
        applySlotItem({
          ref: { kind: "upload", id: data.id },
          url: data.url,
          label: "本地上传图",
          width: data.width,
          height: data.height,
        });
      } else {
        setUploadedRef({ id: data.id, url: data.url, width: data.width, height: data.height });
        setProductId(undefined);
        setRefPopOpen(false);
        toast.success("已载入参考图");
      }
    } finally {
      setUploadingRef(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function insertQuotes() {
    const next = userPrompt.includes("“") ? `${userPrompt}“”` : `${userPrompt}${userPrompt ? "，" : ""}画面清晰呈现“促销文案”`;
    setUserPrompt(next);
    promptRef.current?.focus();
    toast("已插入双引号，模型将优先准确渲染引号内文字");
  }

  function appendChip(chip: string) {
    setUserPrompt((prev) => (prev.trim() ? `${prev.trim()}，${chip}` : chip));
    setAssistPopOpen(false);
  }

  function applyQuickTemplate(tpl: TemplateView) {
    setHeroMode("gen");
    if (tpl.tool === "video") {
      switchMediaMode("video");
      setTemplateId(tpl.id);
    } else {
      setMediaMode("image");
      setTemplateId(tpl.id);
      setRatio(tpl.tool === "white_bg" ? "1:1" : "3:4");
    }
    toast(`已套用「${tpl.name}」`);
  }

  // 挂载顶栏左侧槽位（创作与案例 | 生成记录）与滚动悬浮回顶胶囊
  useEffect(() => {
    setTopbarSlot(document.getElementById("shell-topbar-left"));
    const onScroll = () => setShowMiniDock(window.scrollY > 340);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const productMap = useMemo(() => new Map(props.products.map((p) => [p.id, p])), [props.products]);
  const templateMap = useMemo(() => new Map(props.templates.map((t) => [t.id, t])), [props.templates]);

  function handleTogglePick(resultId: string, picked: boolean) {
    setTasks((prev) =>
      prev.map((t) => ({
        ...t,
        results: t.results.map((r) => (r.id === resultId ? { ...r, picked } : r)),
      })),
    );
  }

  // 团队精选案例墙（优先真实成片，不足时用模板与画布流示例补齐，保证视觉饱满）
  const showcaseCases = useMemo<ShowcaseCase[]>(() => {
    const cases: ShowcaseCase[] = [];
    const seen = new Set<string>();
    const succeeded = tasks.filter((t) => t.status === "succeeded" && t.results.length > 0);
    for (const t of succeeded) {
      const r = t.results.find((x) => x.picked) ?? t.results[0];
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      const prod = t.productId ? productMap.get(t.productId) : undefined;
      const tpl = t.templateId ? templateMap.get(t.templateId) : undefined;
      const kind: ShowcaseKind = t.tool === "video" ? "video" : "scene";
      cases.push({
        id: `task-${t.id}`,
        kind,
        badge: kind === "video" ? "主图视频" : t.tool === "white_bg" ? "棚拍白底" : "场景主图",
        title: prod && tpl ? `${prod.name.split(" ")[0]} · ${tpl.name}` : tpl?.name ?? prod?.name ?? "精选商业成片",
        author: prod ? prod.sku : "团队沉淀",
        model: t.model,
        ratio: (["1:1", "3:4", "9:16", "16:9"].includes(t.aspectRatio) ? t.aspectRatio : "1:1") as Ratio,
        imageUrl: r.type === "video" ? r.posterUrl : r.url,
        template: tpl,
        productId: prod?.id,
        prompt: t.userPrompt ?? (tpl ? `套用「${tpl.name}」风格配方` : "高质感电商主图商业摄影"),
      });
    }
    for (const tpl of props.templates.slice(0, 6)) {
      if (cases.some((c) => c.template?.id === tpl.id)) continue;
      const kind: ShowcaseKind = tpl.tool === "video" ? "video" : "scene";
      cases.push({
        id: `tpl-${tpl.id}`,
        kind,
        badge: kind === "video" ? "主图视频" : tpl.tool === "white_bg" ? "棚拍白底" : "场景主图",
        title: tpl.name,
        author: "官方风格配方",
        model: kind === "video" ? "Seedance 1.5 Pro" : "Seedream 4.5 Pro",
        ratio: tpl.tool === "white_bg" ? "1:1" : kind === "video" ? "9:16" : "3:4",
        imageUrl: tpl.coverUrl,
        template: tpl,
        prompt: `套用「${tpl.name}」电商视觉配方，保留商品外形与细节纹理`,
      });
    }
    cases.push(
      {
        id: "wf-main-video",
        kind: "workflow",
        badge: "成熟画布流",
        title: "商品主图 + 5s 视频一站流",
        author: "4 节点 · 团队工作流",
        model: "Seedream + Seedance",
        ratio: "3:4",
        imageUrl: cases[0]?.imageUrl ?? null,
        template: sceneTemplates[0],
        prompt: "先根据商品自动生成 4 张场景主图，选定最优图直连 5s 推镜视频节点并打包导出",
      },
      {
        id: "wf-multi-platform",
        kind: "workflow",
        badge: "成熟画布流",
        title: "SKU 白底 + 4平台尺寸直出",
        author: "3 节点 · 团队工作流",
        model: "Seedream + 响应式排版",
        ratio: "1:1",
        imageUrl: cases[2]?.imageUrl ?? cases[1]?.imageUrl ?? null,
        template: whiteBgTemplates[0],
        prompt: "先输出纯净白底主图，再自动同步导出淘宝 1:1 / 小红书 3:4 / 抖店 9:16 规范包",
      },
    );
    return cases;
  }, [tasks, productMap, templateMap, props.templates, sceneTemplates, whiteBgTemplates]);

  const filteredCases = useMemo(() => {
    const q = showcaseSearch.trim().toLowerCase();
    return showcaseCases.filter(
      (c) =>
        (showcaseTab === "all" || c.kind === showcaseTab) &&
        (!q || c.title.toLowerCase().includes(q) || c.prompt.toLowerCase().includes(q) || c.model.toLowerCase().includes(q)),
    );
  }, [showcaseCases, showcaseTab, showcaseSearch]);

  function openCaseModal(c: ShowcaseCase) {
    if (c.kind === "workflow") {
      openLatestOrNewCanvas();
      return;
    }
    setActiveCase(c);
    setSwapSkuId(c.productId ?? props.products[0]?.id);
    setCasePromptOpen(false);
  }

  function applyCaseToDock(c: ShowcaseCase, pid?: string) {
    setActiveCase(null);
    setHomeSubView("discover");
    setHeroMode("gen");
    setMediaMode(c.kind === "video" ? "video" : "image");
    setProductId(pid ?? c.productId);
    setUploadedRef(null);
    setTemplateId(c.template?.id);
    setRatio(c.ratio);
    setUserPrompt(c.prompt);
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast("已将案例配方带入创作框，可直接微调或生成");
  }

  async function generateFromCase(c: ShowcaseCase, pid?: string) {
    const targetMode: MediaMode = c.kind === "video" ? "video" : "image";
    const pool = props.models.filter((m) => m.tools.includes(targetMode === "video" ? "video" : "scene"));
    const chosenModel = pool[0] ?? activeModel;
    if (!chosenModel) return toast.error("暂无可用生成模型");
    setActiveCase(null);
    setSubmitting(true);
    try {
      const tool: BackendTool =
        targetMode === "video" ? "video" : c.template?.tool === "white_bg" ? "white_bg" : c.template ? "scene" : "free";
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool,
          providerId: chosenModel.providerId,
          modelId: chosenModel.id,
          productId: pid ?? c.productId,
          templateId: c.template?.id,
          userPrompt: c.prompt,
          aspectRatio: c.ratio,
          count: targetMode === "video" ? 1 : 4,
          ...(targetMode === "video" ? { duration: 5, audio: false } : {}),
        }),
      });
      if (!res.ok) {
        const err = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "提交失败";
        toast.error(err);
        return;
      }
      toast.success("已用所选商品发起复刻生成");
      setHomeSubView("feed");
      await refresh();
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  function handleReuseTask(t: TaskView) {
    setHomeSubView("discover");
    setHeroMode("gen");
    setMediaMode(t.tool === "video" ? "video" : "image");
    setProductId(t.productId ?? undefined);
    setUploadedRef(null);
    setTemplateId(t.templateId ?? undefined);
    setUserPrompt(t.userPrompt ?? "");
    setRatio(t.aspectRatio as Ratio);
    if (t.tool === "video") {
      setVideoMode(t.videoMode ?? "first_frame");
      setVideoCount(Math.min(2, t.count));
      if (t.duration === 5 || t.duration === 10) setDuration(t.duration);
      if (t.productId) {
        const p = props.products.find((x) => x.id === t.productId);
        const slot = p ? productToSlot(p) : null;
        if (slot) setVideoStart(slot);
      }
    } else {
      setCount(t.count);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast("已回填同批参数到创作框");
  }

  async function generate() {
    if (!activeModel || !canSubmit) return;
    setSubmitting(true);
    try {
      const videoPayload = isVideo
        ? {
            duration,
            audio,
            videoMode,
            ...(videoMode === "text_to_video"
              ? {}
              : videoMode === "omni_ref"
                ? {
                    productId: omniRefs.find((x) => x.productId)?.productId,
                    references: omniRefs.map((x) => x.ref),
                  }
                : {
                    productId: videoStart?.productId ?? (videoStart?.ref.kind === "product" ? videoStart.ref.id : undefined),
                    firstFrame: videoStart?.ref,
                    ...(videoMode === "first_last" && videoEnd ? { lastFrame: videoEnd.ref } : {}),
                  }),
          }
        : {
            productId: product?.id,
            firstFrame: uploadedRef ? { kind: "upload" as const, id: uploadedRef.id } : undefined,
          };

      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool: effectiveTool,
          providerId: activeModel.providerId,
          modelId: activeModel.id,
          templateId: template?.id,
          userPrompt: userPrompt.trim() || undefined,
          aspectRatio: ratio,
          count: batchCount,
          ...videoPayload,
        }),
      });
      if (!res.ok) {
        const err = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "提交失败";
        toast.error(err);
        return;
      }
      toast.success(`已提交生成（消耗 ${cost} 点）`);
      setHomeSubView("feed");
      await refresh();
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  const ratioSpec = RATIO_SPECS.find((r) => r.id === ratio) ?? RATIO_SPECS[0]!;
  const filteredProducts = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    if (!q) return props.products;
    return props.products.filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
  }, [props.products, skuSearch]);

  const quickRecipes = useMemo(() => {
    const picks: TemplateView[] = [];
    if (whiteBgTemplates[0]) picks.push(whiteBgTemplates[0]);
    picks.push(...sceneTemplates.slice(0, 3));
    if (videoTemplates[0]) picks.push(videoTemplates[0]);
    return picks;
  }, [whiteBgTemplates, sceneTemplates, videoTemplates]);

  const assembledPreview = useMemo(() => {
    const parts: string[] = [];
    if (isVideo) parts.push(`【模式】${activeVideoModeMeta.label}`);
    if (template) parts.push(`【${isVideo ? "运镜" : "模板"}】${template.name}`);
    if (isVideo) {
      if (videoMode === "first_frame" && videoStart) parts.push(`【首帧】${videoStart.label}`);
      if (videoMode === "first_last") {
        if (videoStart) parts.push(`【首帧】${videoStart.label}`);
        if (videoEnd) parts.push(`【尾帧】${videoEnd.label}`);
      }
      if (videoMode === "omni_ref" && omniRefs.length) parts.push(`【全能参考】${omniRefs.length} 张素材`);
    } else {
      if (product) parts.push(`【商品】${product.name}（${product.sku}）`);
      if (uploadedRef) parts.push("【参考图】已上传临时图");
    }
    if (userPrompt.trim()) parts.push(`【描述】${userPrompt.trim()}`);
    if (hasRef && lockProduct && !isVideo) parts.push("【护栏】锁定商品外形与 Logo 不变形");
    return parts.join(" + ");
  }, [isVideo, activeVideoModeMeta, videoMode, videoStart, videoEnd, omniRefs, template, product, uploadedRef, userPrompt, hasRef, lockProduct]);

  const refThumbUrl = uploadedRef?.url ?? product?.imageUrl ?? product?.originalUrl ?? null;

  const subViewTabs = (
    <div className="inline-flex items-center rounded-full bg-pill p-0.5 text-xs">
      <button
        type="button"
        onClick={() => setHomeSubView("discover")}
        className={`h-7 rounded-full px-3 font-medium transition-all ${
          homeSubView === "discover" ? "bg-pill-active text-fg shadow-xs" : "text-fg-2 hover:text-fg"
        }`}
      >
        创作与案例
      </button>
      <button
        type="button"
        onClick={() => setHomeSubView("feed")}
        className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 font-medium transition-all ${
          homeSubView === "feed" ? "bg-pill-active text-fg shadow-xs" : "text-fg-2 hover:text-fg"
        }`}
      >
        <span>生成记录</span>
        <span className="text-[11px] opacity-75 tabular-nums">{tasks.length}</span>
      </button>
    </div>
  );

  return (
    <main
      className="relative flex min-w-0 flex-1 flex-col overflow-x-clip px-4 pt-3 pb-28 md:px-10"
      onPointerMove={(e) => {
        const amb = ambientRef.current;
        if (!amb) return;
        const rect = amb.getBoundingClientRect();
        if (e.clientY - rect.top > rect.height) return;
        amb.style.setProperty("--mx", `${(e.clientX - rect.left).toFixed(1)}px`);
        amb.style.setProperty("--my", `${(e.clientY - rect.top).toFixed(1)}px`);
      }}
    >
      {/* 顶栏左侧「创作与案例 | 生成记录」双子视图切换（Portal 到 AppShell 顶栏左侧） */}
      {topbarSlot ? createPortal(subViewTabs, topbarSlot) : <div className="mb-3 flex">{subViewTabs}</div>}

      {/* 微动效影棚光影（仅在创作与案例子视图出现，在下方案例墙前自然消融） */}
      {homeSubView === "discover" && (
        <div ref={ambientRef} className="hero-ambient" aria-hidden="true">
          <div className="hero-topline" />
          <div className="hero-grid" />
          <div className="hero-beam" />
          <div className="hero-orb-key" />
          <div className="hero-orb-fill" />
          <div className="hero-orb-rim" />
          <div className="hero-cursor-glow" />
        </div>
      )}

      {homeSubView === "feed" ? (
        <div className="relative z-10 w-full pt-2">
          <TaskFeed
            tasks={tasks}
            products={productMap}
            templates={templateMap}
            onTogglePick={handleTogglePick}
            onReuseTask={handleReuseTask}
            onContinueCreate={() => {
              setHomeSubView("discover");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          />
        </div>
      ) : (
      <div className="relative z-10 flex w-full flex-col gap-9">
        {/* ==================== HERO 创作区 ==================== */}
        <section className="space-y-6 pt-3">
          <div className="space-y-3 text-center">
            <div className="inline-flex items-center rounded-full border border-border-strong bg-pill p-1 text-xs">
              <button
                type="button"
                onClick={() => setHeroMode("gen")}
                className={`h-8 rounded-full px-4 font-semibold transition-all ${
                  heroMode === "gen" ? "bg-cta-bg text-cta-fg" : "text-fg-2 hover:text-fg"
                }`}
              >
                单品生成
              </button>
              <button
                type="button"
                onClick={() => setHeroMode("canvas")}
                className={`h-8 rounded-full px-4 font-semibold transition-all ${
                  heroMode === "canvas" ? "bg-cta-bg text-cta-fg" : "text-fg-2 hover:text-fg"
                }`}
              >
                画布与工作流
              </button>
            </div>

            <h1 className="hero-title pt-1 text-2xl font-semibold tracking-tight md:text-[30px]">
              {heroMode === "gen" ? "选定商品，所想即成片" : "编排工作流，让爆款可复刻"}
            </h1>
          </div>

          {heroMode === "gen" ? (
            <div className="mx-auto w-full max-w-[920px] space-y-2.5">
              {/* LibTV × 即梦 2-Zone 极简创作框 */}
              <div className="dock-surface relative rounded-[24px] p-3.5 text-left">
                <div className="dock-glint" aria-hidden="true" />

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadRef(f);
                  }}
                />

                {/* 上区：动态视觉锚点（图片参考 / 首帧 / 首尾帧 ⇄ / 全能参考 @1..@4 / 文生视频全宽） + 无边框输入区 */}
                <div className="flex items-start gap-3">
                  {(!isVideo || videoMode !== "text_to_video") && (
                    <Popover.Root open={refPopOpen} onOpenChange={setRefPopOpen}>
                      <Popover.Anchor asChild>
                        <div className="relative flex shrink-0 items-center gap-1.5 pt-0.5">
                          {!isVideo ? (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => openFramePicker("image")}
                                title="关联商品库 SKU、近期出图或临时上传参考图"
                                className={`grid size-[60px] place-items-center overflow-hidden rounded-2xl border bg-card transition-colors hover:border-fg-3 ${
                                  hasRef ? "border-border-strong" : "border-dashed border-border-strong"
                                }`}
                              >
                                {uploadingRef ? (
                                  <Loader2 className="size-4 animate-spin text-accent" />
                                ) : refThumbUrl ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={refThumbUrl} alt="参考图" className="checker size-full object-contain" />
                                ) : product ? (
                                  <ProductThumb product={product} className="size-full" />
                                ) : (
                                  <div className="text-center leading-tight">
                                    <Plus className="mx-auto size-4 text-fg-2" strokeWidth={1.75} />
                                    <div className="mt-0.5 text-[10px] text-fg-3">商品/图</div>
                                  </div>
                                )}
                              </button>
                              {hasRef && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProductId(undefined);
                                    setUploadedRef(null);
                                  }}
                                  aria-label="移除参考图"
                                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-border-strong bg-elevated text-fg shadow-xs hover:bg-hover"
                                >
                                  <X className="size-3" strokeWidth={2} />
                                </button>
                              )}
                            </div>
                          ) : videoMode === "first_frame" ? (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={() => openFramePicker("start")}
                                title="选择视频首帧（支持近期出图 / 商品库 SKU / 本地上传）"
                                className={`grid size-[60px] place-items-center overflow-hidden rounded-2xl border bg-card transition-colors hover:border-fg-3 ${
                                  videoStart ? "border-border-strong" : "border-dashed border-border-strong"
                                }`}
                              >
                                {uploadingRef ? (
                                  <Loader2 className="size-4 animate-spin text-accent" />
                                ) : videoStart ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img src={videoStart.url} alt="首帧" className="size-full object-cover" />
                                ) : (
                                  <div className="text-center leading-tight">
                                    <Plus className="mx-auto size-4 text-fg-2" strokeWidth={1.75} />
                                    <div className="mt-0.5 text-[10px] text-fg-3">首帧</div>
                                  </div>
                                )}
                              </button>
                              {videoStart && (
                                <button
                                  type="button"
                                  onClick={() => setVideoStart(null)}
                                  aria-label="移除首帧"
                                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-border-strong bg-elevated text-fg shadow-xs hover:bg-hover"
                                >
                                  <X className="size-3" strokeWidth={2} />
                                </button>
                              )}
                            </div>
                          ) : videoMode === "first_last" ? (
                            <>
                              <div className="relative">
                                <button
                                  type="button"
                                  onClick={() => openFramePicker("start")}
                                  title="选择或更换首帧"
                                  className={`grid size-[58px] place-items-center overflow-hidden rounded-2xl border bg-card transition-colors hover:border-fg-3 ${
                                    videoStart ? "border-border-strong" : "border-dashed border-border-strong"
                                  }`}
                                >
                                  {uploadingRef && pickerSlot === "start" ? (
                                    <Loader2 className="size-4 animate-spin text-accent" />
                                  ) : videoStart ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={videoStart.url} alt="首帧" className="size-full object-cover" />
                                  ) : (
                                    <div className="text-center leading-tight">
                                      <Plus className="mx-auto size-3.5 text-fg-2" strokeWidth={1.75} />
                                      <div className="mt-0.5 text-[10px] text-fg-3">首帧</div>
                                    </div>
                                  )}
                                </button>
                                {videoStart && (
                                  <span className="pointer-events-none absolute inset-x-0 bottom-0 rounded-b-2xl bg-black/60 py-px text-center text-[9px] text-white">
                                    首帧
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={swapVideoFrames}
                                title="互换首尾帧"
                                aria-label="互换首尾帧"
                                className="grid size-6 shrink-0 place-items-center rounded-full border border-border-strong bg-elevated text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                              >
                                <ArrowLeftRight className="size-3" strokeWidth={1.75} />
                              </button>
                              <div className="relative">
                                <button
                                  type="button"
                                  onClick={() => openFramePicker("end")}
                                  title="选择或更换尾帧"
                                  className={`grid size-[58px] place-items-center overflow-hidden rounded-2xl border bg-card transition-colors hover:border-fg-3 ${
                                    videoEnd ? "border-border-strong" : "border-dashed border-border-strong"
                                  }`}
                                >
                                  {uploadingRef && pickerSlot === "end" ? (
                                    <Loader2 className="size-4 animate-spin text-accent" />
                                  ) : videoEnd ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={videoEnd.url} alt="尾帧" className="size-full object-cover" />
                                  ) : (
                                    <div className="text-center leading-tight">
                                      <Plus className="mx-auto size-3.5 text-fg-3" strokeWidth={1.75} />
                                      <div className="mt-0.5 text-[10px] text-fg-3">尾帧</div>
                                    </div>
                                  )}
                                </button>
                                {videoEnd && (
                                  <>
                                    <span className="pointer-events-none absolute inset-x-0 bottom-0 rounded-b-2xl bg-black/60 py-px text-center text-[9px] text-white">
                                      尾帧
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setVideoEnd(null)}
                                      aria-label="移除尾帧"
                                      className="absolute -top-1.5 -right-1.5 grid size-4.5 place-items-center rounded-full border border-border-strong bg-elevated text-fg shadow-xs hover:bg-hover"
                                    >
                                      <X className="size-2.5" strokeWidth={2} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </>
                          ) : (
                            /* omni_ref: 多图参考堆叠槽位（最多 4 张，带 @1..@4 角标） */
                            <>
                              {omniRefs.map((rf, idx) => (
                                <div
                                  key={`${rf.ref.kind}-${rf.ref.id}-${idx}`}
                                  title={rf.label}
                                  className="group relative size-[56px] shrink-0 overflow-hidden rounded-2xl border border-border-strong bg-card"
                                >
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={rf.url} alt={rf.label} className="size-full object-cover" />
                                  <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/60 py-px text-center text-[9px] text-white">
                                    @{idx + 1}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setOmniRefs((prev) => prev.filter((_, i) => i !== idx))}
                                    aria-label={`移除参考 ${idx + 1}`}
                                    className="absolute top-0.5 right-0.5 grid size-4 place-items-center rounded-full bg-black/75 text-white opacity-0 transition-opacity group-hover:opacity-100"
                                  >
                                    <X className="size-2.5" strokeWidth={2} />
                                  </button>
                                </div>
                              ))}
                              {omniRefs.length < 4 && (
                                <button
                                  type="button"
                                  onClick={() => openFramePicker("omni")}
                                  title="添加参考素材（最多 4 张）"
                                  className="grid size-[56px] shrink-0 place-items-center rounded-2xl border border-dashed border-border-strong bg-card transition-colors hover:border-fg-3"
                                >
                                  {uploadingRef ? (
                                    <Loader2 className="size-4 animate-spin text-accent" />
                                  ) : (
                                    <div className="text-center leading-tight">
                                      <Plus className="mx-auto size-3.5 text-fg-2" strokeWidth={1.75} />
                                      <div className="mt-0.5 text-[9.5px] text-fg-3">参考 {omniRefs.length}/4</div>
                                    </div>
                                  )}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </Popover.Anchor>

                      <Popover.Portal>
                        <Popover.Content
                          align="start"
                          sideOffset={8}
                          className="fade-in z-50 w-[336px] space-y-2.5 rounded-2xl border border-border-strong bg-panel p-3 shadow-float outline-none"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-fg">
                              {pickerSlot === "image"
                                ? "添加商品或参考图"
                                : pickerSlot === "end"
                                  ? "选择视频尾帧"
                                  : pickerSlot === "omni"
                                    ? "添加全能参考素材"
                                    : "选择视频首帧"}
                            </span>
                            <button
                              type="button"
                              onClick={() => setRefPopOpen(false)}
                              className="grid size-6 place-items-center rounded-lg text-fg-3 hover:bg-hover hover:text-fg"
                            >
                              <X className="size-3.5" />
                            </button>
                          </div>

                          {/* 三源合一切换：近期出图 | 商品库 SKU | 本地上传 */}
                          <div className="grid grid-cols-3 gap-1 rounded-xl bg-pill p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setPickerTab("recent")}
                              className={`h-7 rounded-lg font-medium transition-colors ${
                                pickerTab === "recent" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                              }`}
                            >
                              近期出图
                            </button>
                            <button
                              type="button"
                              onClick={() => setPickerTab("sku")}
                              className={`h-7 rounded-lg font-medium transition-colors ${
                                pickerTab === "sku" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                              }`}
                            >
                              商品库 SKU
                            </button>
                            <button
                              type="button"
                              onClick={() => setPickerTab("upload")}
                              className={`h-7 rounded-lg font-medium transition-colors ${
                                pickerTab === "upload" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                              }`}
                            >
                              本地上传
                            </button>
                          </div>

                          {pickerTab === "recent" ? (
                            recentGeneratedImages.length === 0 ? (
                              <div className="py-7 text-center text-xs text-fg-3">
                                暂无近期生成的图片，可先生成场景图或切换「商品库 SKU」
                              </div>
                            ) : (
                              <div className="thin-scroll grid max-h-52 grid-cols-3 gap-1.5 overflow-y-auto">
                                {recentGeneratedImages.map((item) => (
                                  <button
                                    key={item.ref.id}
                                    type="button"
                                    onClick={() => applySlotItem(item)}
                                    className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-fg"
                                  >
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img src={item.url} alt={item.label} className="size-full object-cover" />
                                    <span className="absolute inset-x-0 bottom-0 truncate bg-black/62 px-1 py-0.5 text-center text-[9.5px] text-white">
                                      {item.label.replace(/^近期出图 · /, "")}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )
                          ) : pickerTab === "sku" ? (
                            <div className="space-y-1.5">
                              <input
                                value={skuSearch}
                                onChange={(e) => setSkuSearch(e.target.value)}
                                type="search"
                                placeholder="搜索商品库 SKU 或名称..."
                                className="surface-input h-8 w-full rounded-xl border border-border-strong bg-card px-2.5 text-xs text-fg outline-none placeholder:text-fg-3"
                              />
                              <div className="thin-scroll max-h-48 space-y-0.5 overflow-y-auto">
                                {filteredProducts.length === 0 ? (
                                  <div className="py-6 text-center text-xs text-fg-3">
                                    <Link href="/products" className="hover:underline">
                                      暂无匹配商品，去商品库添加 →
                                    </Link>
                                  </div>
                                ) : (
                                  filteredProducts.map((p) => {
                                    const hasImg = Boolean(p.originalUrl || p.imageUrl);
                                    const active =
                                      pickerSlot === "image"
                                        ? p.id === productId
                                        : pickerSlot === "start"
                                          ? videoStart?.ref.kind === "product" && videoStart.ref.id === p.id
                                          : pickerSlot === "end"
                                            ? videoEnd?.ref.kind === "product" && videoEnd.ref.id === p.id
                                            : false;
                                    return (
                                      <button
                                        key={p.id}
                                        type="button"
                                        disabled={isVideo && !hasImg}
                                        onClick={() => {
                                          if (pickerSlot === "image") {
                                            setProductId(p.id);
                                            setUploadedRef(null);
                                            setRefPopOpen(false);
                                            if (userPrompt.endsWith("@")) setUserPrompt((prev) => `${prev.slice(0, -1)}@${p.name} `);
                                            return;
                                          }
                                          const slot = productToSlot(p);
                                          if (!slot) {
                                            toast.error("该商品还没有上传图片");
                                            return;
                                          }
                                          applySlotItem(slot);
                                        }}
                                        className={`flex w-full items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 ${
                                          active ? "bg-pill-active" : ""
                                        }`}
                                      >
                                        <ProductThumb product={p} className="size-9 shrink-0 rounded-lg" />
                                        <div className="min-w-0 flex-1">
                                          <div className="truncate text-xs font-medium text-fg">{p.name}</div>
                                          <div className="truncate text-[11px] text-fg-3">
                                            {p.sku}
                                            {isVideo && !hasImg ? " · 无图" : ""}
                                          </div>
                                        </div>
                                      </button>
                                    );
                                  })
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <button
                                type="button"
                                onClick={() => fileInputRef.current?.click()}
                                className="flex w-full flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border-strong bg-card py-6 text-xs transition-colors hover:bg-hover"
                              >
                                <Upload className="size-4 text-fg-2" strokeWidth={1.75} />
                                <span className="font-medium text-fg">点击上传本地图片</span>
                                <span className="text-[11px] text-fg-3">PNG / JPG / WebP · 10MB 以内</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (pickerSlot === "image") {
                                    setProductId(undefined);
                                    setUploadedRef(null);
                                  } else if (pickerSlot === "start") {
                                    setVideoStart(null);
                                  } else if (pickerSlot === "end") {
                                    setVideoEnd(null);
                                  }
                                  setRefPopOpen(false);
                                }}
                                className="h-8 w-full rounded-xl border border-border bg-card text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                              >
                                清除当前槽位
                              </button>
                            </div>
                          )}
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>
                  )}

                  <textarea
                    ref={promptRef}
                    value={userPrompt}
                    onChange={(e) => {
                      const v = e.target.value;
                      setUserPrompt(v);
                      if (v.endsWith("@")) openFramePicker(isVideo ? (videoMode === "omni_ref" ? "omni" : "start") : "image");
                    }}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSubmit) {
                        e.preventDefault();
                        void generate();
                      }
                    }}
                    rows={2}
                    placeholder={
                      !isVideo
                        ? "描述你想生成的画面，输入 @ 关联商品，或点击下方 / 快捷配方..."
                        : videoMode === "text_to_video"
                          ? "直接描述视频画面、主体动作与光影氛围，如：清晨阳光穿过百叶窗，咖啡热气袅袅升起…"
                          : videoMode === "first_last"
                            ? "描述首帧到尾帧之间的过渡动作与运镜，如：镜头平稳环绕，光线从清晨过渡至落日暖光…"
                            : videoMode === "omni_ref"
                              ? "描述多张参考素材的组合动态与运镜节奏（可按 @1/@2 顺序指代左侧素材）…"
                              : "描述镜头运镜与画面动态，如：缓慢推近特写，水珠顺杯壁滑落，背景柔光微动…"
                    }
                    className="min-h-[60px] flex-1 resize-none bg-transparent py-1 text-sm leading-relaxed text-fg outline-none placeholder:text-fg-3"
                  />
                </div>

                {/* 渐进式上下文胶囊（仅在挂了商品/参考图/模板或运镜时浮现） */}
                {((!isVideo && hasRef) || (isVideo && videoMode !== "text_to_video" && Boolean(videoStart || videoEnd)) || template) && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                    {!isVideo && product && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-pill px-2.5 text-fg-2">
                        {product.name} · {product.sku}
                      </span>
                    )}
                    {!isVideo && uploadedRef && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-pill px-2.5 text-fg-2">临时参考图</span>
                    )}
                    {isVideo && (videoMode === "first_frame" || videoMode === "first_last") && videoStart && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-pill px-2.5 text-fg-2">
                        首帧 · {videoStart.label}
                      </span>
                    )}
                    {isVideo && videoMode === "first_last" && videoEnd && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-pill px-2.5 text-fg-2">
                        尾帧 · {videoEnd.label}
                      </span>
                    )}
                    {hasRef && !isVideo && (
                      <button
                        type="button"
                        onClick={() => setLockProduct((v) => !v)}
                        className={`inline-flex h-6 items-center gap-1 rounded-full border px-2.5 transition-colors ${
                          lockProduct
                            ? "border-transparent bg-accent-soft text-accent-text"
                            : "border-border text-fg-3 hover:text-fg"
                        }`}
                      >
                        {lockProduct ? <Lock className="size-3" strokeWidth={1.75} /> : <Unlock className="size-3" strokeWidth={1.75} />}
                        <span>{lockProduct ? "锁商品外观" : "自由重绘"}</span>
                      </button>
                    )}
                    {template && (
                      <span className="inline-flex h-6 items-center gap-1 rounded-full bg-pill-active px-2.5 text-fg">
                        <span>
                          {isVideo
                            ? `${CAMERA_PRESET_META[template.name]?.icon ?? "◎"} 运镜 · ${template.name}`
                            : `风格 · ${template.name}`}
                        </span>
                        <button type="button" onClick={() => setTemplateId(undefined)} className="opacity-70 hover:opacity-100">
                          <X className="size-3" />
                        </button>
                      </span>
                    )}
                  </div>
                )}

                {showAssembled && (
                  <div className="fade-in mt-2 flex items-start justify-between gap-2 rounded-xl bg-pill px-3 py-2 text-[11px] leading-relaxed text-fg-2">
                    <span>{assembledPreview || "输入描述或选择模板后将在此预览完整拼装指令"}</span>
                    <button type="button" onClick={() => setShowAssembled(false)} className="shrink-0 text-fg-3 hover:text-fg">
                      <X className="size-3.5" />
                    </button>
                  </div>
                )}

                {/* 下区：单行极简工具栏 */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* 2 档媒介切换：图片 | 视频 */}
                    <div className="inline-flex items-center rounded-xl border border-border bg-pill p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => switchMediaMode("image")}
                        className={`h-7 rounded-lg px-2.5 font-medium transition-colors ${
                          !isVideo ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                        }`}
                      >
                        图片
                      </button>
                      <button
                        type="button"
                        onClick={() => switchMediaMode("video")}
                        className={`h-7 rounded-lg px-2.5 font-medium transition-colors ${
                          isVideo ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                        }`}
                      >
                        视频
                      </button>
                    </div>

                    {/* 视频专属：4 种生成模式切换（首帧生视频 / 首尾帧 / 文生视频 / 全能参考，单选即关） */}
                    {isVideo && (
                      <Popover.Root open={vmodePopOpen} onOpenChange={setVmodePopOpen}>
                        <Popover.Trigger asChild>
                          <button
                            type="button"
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-pill px-2.5 text-xs font-medium text-fg transition-colors hover:bg-hover"
                          >
                            <span>{activeVideoModeMeta.label}</span>
                            <ChevronDown className="size-3 text-fg-3" />
                          </button>
                        </Popover.Trigger>
                        <Popover.Portal>
                          <Popover.Content
                            align="start"
                            sideOffset={8}
                            className="fade-in z-50 w-[296px] space-y-1 rounded-2xl border border-border-strong bg-panel p-2 shadow-float outline-none"
                          >
                            <div className="flex items-center justify-between px-2 pt-1 pb-1 text-[11px] text-fg-3">
                              <span className="font-medium text-fg-2">视频生成模式</span>
                              <span>选中即切换</span>
                            </div>
                            {VIDEO_MODES.map((m) => {
                              const active = videoMode === m.id;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => {
                                    setVideoMode(m.id);
                                    setVmodePopOpen(false);
                                    toast(`已切换为「${m.label}」模式`);
                                  }}
                                  className={`flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-hover ${
                                    active ? "bg-pill-active" : ""
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                      <span>{m.label}</span>
                                      <span className="rounded bg-pill px-1.5 py-0.5 text-[9.5px] font-normal text-fg-3">{m.badge}</span>
                                    </div>
                                    <div className="mt-0.5 text-[10.5px] leading-snug text-fg-3">{m.desc}</div>
                                  </div>
                                  {active && <Check className="mt-0.5 size-3.5 shrink-0 text-fg" strokeWidth={2} />}
                                </button>
                              );
                            })}
                          </Popover.Content>
                        </Popover.Portal>
                      </Popover.Root>
                    )}

                    {/* 模型选择（策略分层 + 置顶，单选即关） */}
                    <Popover.Root open={modelPopOpen} onOpenChange={setModelPopOpen}>
                      <Popover.Trigger asChild>
                        <button
                          type="button"
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-pill px-2.5 text-xs font-medium text-fg transition-colors hover:bg-hover"
                        >
                          {modelTier === "fast" ? (
                            <Zap className="size-3.5 text-fg-2" strokeWidth={1.75} />
                          ) : (
                            <Sparkles className="size-3.5 text-accent" strokeWidth={1.75} />
                          )}
                          <span className="max-w-[140px] truncate">{activeModel?.name ?? "未配置模型"}</span>
                          <ChevronDown className="size-3 text-fg-3" />
                        </button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          align="start"
                          sideOffset={8}
                          className="fade-in z-50 w-[340px] space-y-2.5 rounded-2xl border border-border-strong bg-panel p-3 shadow-float outline-none"
                        >
                          <div className="grid grid-cols-2 gap-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setModelTier("fast");
                                setModelPopOpen(false);
                              }}
                              className={`rounded-xl border p-2.5 text-left transition-colors ${
                                modelTier === "fast" ? "border-fg bg-pill-active" : "border-border bg-card hover:bg-hover"
                              }`}
                            >
                              <div className="flex items-center justify-between font-semibold">
                                <span className="inline-flex items-center gap-1">
                                  <Zap className="size-3.5" />
                                  快速省点
                                </span>
                                {fastModel && (
                                  <span className="tabular-nums font-normal text-fg-3">
                                    {fastModel.creditsPerImage}点/{isVideo ? "秒" : "张"}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-fg-3">{fastModel?.name ?? "—"}</div>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModelTier("quality");
                                setModelPopOpen(false);
                              }}
                              className={`rounded-xl border p-2.5 text-left transition-colors ${
                                modelTier === "quality" ? "border-fg bg-pill-active" : "border-border bg-card hover:bg-hover"
                              }`}
                            >
                              <div className="flex items-center justify-between font-semibold">
                                <span className="inline-flex items-center gap-1">
                                  <Sparkles className="size-3.5 text-accent" />
                                  高质精品
                                </span>
                                {qualityModel && (
                                  <span className="tabular-nums font-normal text-fg-3">
                                    {qualityModel.creditsPerImage}点/{isVideo ? "秒" : "张"}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-fg-3">{qualityModel?.name ?? "—"}</div>
                            </button>
                          </div>

                          <div className="thin-scroll max-h-56 space-y-0.5 overflow-y-auto border-t border-line pt-1.5">
                            {toolModels.map((m) => {
                              const k = modelKeyOf(m);
                              const active = activeModel && modelKeyOf(activeModel) === k;
                              const pinned = pinnedModels.includes(k);
                              return (
                                <div
                                  key={k}
                                  onClick={() => {
                                    setModelTier("manual");
                                    setManualModelKey(k);
                                    setModelPopOpen(false);
                                  }}
                                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors hover:bg-hover ${
                                    active ? "bg-pill-active" : ""
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 text-xs font-medium text-fg">
                                      <span className="truncate">{m.name}</span>
                                      {pinned && (
                                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] text-accent-text">置顶</span>
                                      )}
                                    </div>
                                    <div className="truncate text-[11px] text-fg-3">{m.providerName}</div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2 text-xs">
                                    <button
                                      type="button"
                                      title={pinned ? "取消置顶" : "置顶常用"}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        togglePinModel(k);
                                      }}
                                      className={`grid size-6 place-items-center rounded-lg transition-opacity hover:bg-hover ${
                                        pinned ? "text-accent opacity-100" : "text-fg-3 opacity-0 group-hover:opacity-100"
                                      }`}
                                    >
                                      <Pin className="size-3" strokeWidth={1.75} />
                                    </button>
                                    <span className="tabular-nums text-fg-2">
                                      {m.creditsPerImage}点/{isVideo ? "秒" : "张"}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>

                    {/* 统一风格 / 白底 / 12 款分组运镜预设（单选即关） */}
                    <Popover.Root open={tplPopOpen} onOpenChange={setTplPopOpen}>
                      <Popover.Trigger asChild>
                        <button
                          type="button"
                          className={`inline-flex h-8 items-center gap-1.5 rounded-xl bg-pill px-2.5 text-xs font-medium transition-colors hover:bg-hover ${
                            template ? "text-fg" : "text-fg-2"
                          }`}
                        >
                          <span className="max-w-[116px] truncate">
                            {template
                              ? isVideo
                                ? `${CAMERA_PRESET_META[template.name]?.icon ?? ""} ${template.name}`.trim()
                                : template.name
                              : isVideo
                                ? "运镜"
                                : "风格"}
                          </span>
                          <ChevronDown className="size-3 text-fg-3" />
                        </button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          align="start"
                          sideOffset={8}
                          className={`fade-in thin-scroll z-50 max-h-[70dvh] space-y-3 overflow-y-auto rounded-2xl border border-border-strong bg-panel p-3.5 shadow-float outline-none ${
                            isVideo ? "w-[432px]" : "w-[348px]"
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-fg">
                              {isVideo ? `商业运镜预设（${videoTemplates.length} 款）` : "白底与电商场景预设"}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setTemplateId(undefined);
                                setTplPopOpen(false);
                              }}
                              className={`text-[11px] hover:underline ${!template ? "font-medium text-fg" : "text-fg-3"}`}
                            >
                              无预设（自由）
                            </button>
                          </div>

                          {isVideo ? (
                            <div className="space-y-3">
                              {groupedVideoTemplates.map((grp) => (
                                <div key={grp.title}>
                                  <div className="mb-1.5 text-[11px] font-medium text-fg-3">{grp.title}</div>
                                  <div className="grid grid-cols-2 gap-1.5">
                                    {grp.items.map(({ tpl: t, icon, desc }) => {
                                      const on = templateId === t.id;
                                      return (
                                        <button
                                          key={t.id}
                                          type="button"
                                          onClick={() => {
                                            setTemplateId(t.id);
                                            setTplPopOpen(false);
                                          }}
                                          className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors hover:bg-hover ${
                                            on ? "border-cta-bg bg-pill-active" : "border-border bg-card"
                                          }`}
                                        >
                                          <span
                                            className={`grid size-7 shrink-0 place-items-center rounded-lg bg-pill text-xs font-semibold ${
                                              on ? "text-fg" : "text-fg-2"
                                            }`}
                                          >
                                            {icon}
                                          </span>
                                          <div className="min-w-0">
                                            <div className="truncate text-xs font-medium text-fg">{t.name}</div>
                                            <div className="mt-0.5 line-clamp-1 text-[10px] text-fg-3">{desc}</div>
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {whiteBgTemplates.length > 0 && (
                                <div>
                                  <div className="mb-1.5 text-[11px] text-fg-3">白底棚拍</div>
                                  <div className="grid grid-cols-2 gap-1.5">
                                    {whiteBgTemplates.map((t) => (
                                      <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => {
                                          setTemplateId(t.id);
                                          setTplPopOpen(false);
                                        }}
                                        className={`flex items-center gap-2 rounded-xl border p-1.5 text-left transition-colors hover:bg-hover ${
                                          templateId === t.id ? "border-fg bg-pill-active" : "border-border bg-card"
                                        }`}
                                      >
                                        <TemplateSwatch template={t} className="size-8 shrink-0 rounded-lg" />
                                        <span className="truncate text-xs font-medium text-fg">{t.name}</span>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                              {sceneTemplates.length > 0 && (
                                <div>
                                  <div className="mb-1.5 text-[11px] text-fg-3">电商场景</div>
                                  <div className="grid grid-cols-3 gap-2">
                                    {sceneTemplates.map((t) => (
                                      <button
                                        key={t.id}
                                        type="button"
                                        title={t.name}
                                        onClick={() => {
                                          setTemplateId(t.id);
                                          setTplPopOpen(false);
                                        }}
                                        className="text-left"
                                      >
                                        <TemplateSwatch
                                          template={t}
                                          className={`aspect-square w-full rounded-xl border-2 ${
                                            templateId === t.id ? "border-fg" : "border-transparent"
                                          }`}
                                        />
                                        <div className={`mt-1 truncate text-[11px] ${templateId === t.id ? "font-medium text-fg" : "text-fg-2"}`}>
                                          {t.name}
                                        </div>
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>

                    {/* 合并尺寸与参数面板（多项连调保持展开） */}
                    <Popover.Root open={paramsPopOpen} onOpenChange={setParamsPopOpen}>
                      <Popover.Trigger asChild>
                        <button
                          type="button"
                          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-pill px-2.5 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                        >
                          <SlidersHorizontal className="size-3 text-fg-3" strokeWidth={1.75} />
                          <span>
                            {isVideo ? `${ratio} · ${duration}s · ${videoCount}条` : `${ratio} · ${count}张`}
                          </span>
                          {isVideo && audio && <Volume2 className="size-3 text-fg-3" strokeWidth={1.75} />}
                          <ChevronDown className="size-3 text-fg-3" />
                        </button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          align="start"
                          sideOffset={8}
                          className="fade-in z-50 w-[332px] space-y-3.5 rounded-2xl border border-border-strong bg-panel p-3.5 shadow-float outline-none"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-fg">尺寸与生成参数</span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] tabular-nums text-fg-3">
                                {isVideo ? ratioSpec.vidPx : ratioSpec.imgPx} px
                              </span>
                              <button
                                type="button"
                                onClick={() => setParamsPopOpen(false)}
                                className="h-6 rounded-lg bg-pill px-2 text-[11px] font-medium text-fg hover:bg-hover"
                              >
                                完成
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-4 gap-1.5">
                            {RATIO_SPECS.map((r) => {
                              const active = ratio === r.id;
                              return (
                                <button
                                  key={r.id}
                                  type="button"
                                  onClick={() => setRatio(r.id)}
                                  className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 transition-colors ${
                                    active ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                                  }`}
                                >
                                  <span className="grid h-6 place-items-center">
                                    <span
                                      className={`block rounded-[3px] border-[1.5px] ${active ? "border-fg" : "border-fg-3"}`}
                                      style={{ width: r.bw, height: r.bh }}
                                    />
                                  </span>
                                  <span className="text-[11px] font-semibold leading-none">{r.label}</span>
                                  <span className="text-[9.5px] leading-none text-fg-3">{r.platform.split("/")[0]}</span>
                                </button>
                              );
                            })}
                          </div>

                          {isVideo ? (
                            <div className="space-y-2.5 border-t border-line pt-2.5">
                              <div className="grid grid-cols-2 gap-1.5 text-xs">
                                {([5, 10] as const).map((sec) => (
                                  <button
                                    key={sec}
                                    type="button"
                                    onClick={() => setDuration(sec)}
                                    className={`h-8 rounded-xl border font-medium transition-colors ${
                                      duration === sec ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                                    }`}
                                  >
                                    {sec} 秒
                                  </button>
                                ))}
                              </div>
                              <div className="grid grid-cols-2 gap-2 text-xs">
                                <div className="grid grid-cols-2 gap-1 rounded-xl bg-pill p-0.5">
                                  <button
                                    type="button"
                                    onClick={() => setAudio(true)}
                                    className={`h-7 rounded-lg text-[11px] font-medium ${audio ? "bg-pill-active text-fg" : "text-fg-3"}`}
                                  >
                                    音效开
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setAudio(false)}
                                    className={`h-7 rounded-lg text-[11px] font-medium ${!audio ? "bg-pill-active text-fg" : "text-fg-3"}`}
                                  >
                                    静音
                                  </button>
                                </div>
                                <div className="grid grid-cols-2 gap-1 rounded-xl bg-pill p-0.5">
                                  {[1, 2].map((n) => (
                                    <button
                                      key={n}
                                      type="button"
                                      onClick={() => setVideoCount(n)}
                                      className={`h-7 rounded-lg text-[11px] font-medium ${videoCount === n ? "bg-pill-active text-fg" : "text-fg-3"}`}
                                    >
                                      {n} 条
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="border-t border-line pt-2.5">
                              <div className="grid grid-cols-3 gap-1.5 text-xs">
                                {[1, 2, 4].map((n) => (
                                  <button
                                    key={n}
                                    type="button"
                                    onClick={() => setCount(n)}
                                    className={`h-8 rounded-xl border font-medium transition-colors ${
                                      count === n ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                                    }`}
                                  >
                                    {n} 张
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>
                  </div>

                  {/* 右侧：Tt + ✦ 辅助 + 点数 + 纯白圆形提交键 */}
                  <div className="ml-auto flex items-center gap-1.5">
                    {!isVideo && (
                      <button
                        type="button"
                        onClick={insertQuotes}
                        title="Tt · 插入双引号精确渲染图内促销文字"
                        className="grid size-8 place-items-center rounded-xl font-mono text-xs font-semibold text-fg-3 transition-colors hover:bg-hover hover:text-fg"
                      >
                        Tt
                      </button>
                    )}

                    <Popover.Root open={assistPopOpen} onOpenChange={setAssistPopOpen}>
                      <Popover.Trigger asChild>
                        <button
                          type="button"
                          title="快捷质感词与提示词拼装预览"
                          className="grid size-8 place-items-center rounded-xl text-fg-3 transition-colors hover:bg-hover hover:text-fg"
                        >
                          <Sparkles className="size-4" strokeWidth={1.75} />
                        </button>
                      </Popover.Trigger>
                      <Popover.Portal>
                        <Popover.Content
                          align="end"
                          sideOffset={8}
                          className="fade-in z-50 w-72 space-y-2.5 rounded-2xl border border-border-strong bg-panel p-3 shadow-float outline-none"
                        >
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-medium text-fg-3">快捷电商质感词</div>
                            <div className="flex flex-wrap gap-1.5">
                              {QUALITY_CHIPS.map((ch) => (
                                <button
                                  key={ch}
                                  type="button"
                                  onClick={() => appendChip(ch)}
                                  className="rounded-lg border border-border bg-card px-2 py-1 text-left text-[11px] text-fg-2 transition-colors hover:border-border-strong hover:text-fg"
                                >
                                  + {ch}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="border-t border-line pt-2">
                            <button
                              type="button"
                              onClick={() => {
                                setShowAssembled((v) => !v);
                                setAssistPopOpen(false);
                              }}
                              className="flex w-full items-center justify-between py-1 text-left text-[11px] text-fg-3 hover:text-fg"
                            >
                              <span>{showAssembled ? "隐藏完整提示词拼装预览" : "查看完整提示词拼装预览"}</span>
                              <ChevronDown className="size-3" />
                            </button>
                          </div>
                        </Popover.Content>
                      </Popover.Portal>
                    </Popover.Root>

                    <span className="mx-0.5 h-4 w-px bg-line" />
                    <span className="inline-flex items-center gap-1 px-1 text-xs tabular-nums text-fg-2" title="本次预计消耗额度">
                      <Sparkles className="size-3 text-accent" strokeWidth={2} />
                      {cost}
                    </span>

                    <button
                      type="button"
                      disabled={!canSubmit}
                      onClick={() => void generate()}
                      aria-label="开始生成"
                      title={
                        canSubmit
                          ? `消耗 ${cost} 点开始生成`
                          : isVideo
                            ? videoMode === "text_to_video"
                              ? "请输入画面描述或选择运镜预设"
                              : videoMode === "omni_ref"
                                ? "请添加参考素材或输入画面描述"
                                : "请先选择视频首帧"
                            : "请输入画面描述或选择模板"
                      }
                      className="pressable inline-flex size-9 items-center justify-center rounded-full bg-cta-bg text-cta-fg hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      {submitting ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" strokeWidth={2.2} />}
                    </button>
                  </div>
                </div>
              </div>

              {/* 快捷 / 配方条 */}
              {quickRecipes.length > 0 && (
                <div className="thin-scroll flex items-center justify-center gap-1.5 overflow-x-auto pb-0.5 whitespace-nowrap">
                  {quickRecipes.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyQuickTemplate(tpl)}
                      className="pressable h-7 shrink-0 rounded-full border border-border bg-pill px-3 text-xs text-fg-2 hover:border-border-strong hover:bg-hover hover:text-fg"
                    >
                      / {tpl.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* 画布与工作流起步条（100% 真实画布 + 已发布工作流驱动，零假卡、零批量矩阵混入） */
            (() => {
              const shownCanvases = recentCanvases.slice(0, teamWorkflows.length > 0 ? 2 : 3);
              const wfSlots = Math.max(0, 3 - shownCanvases.length);
              const shownWorkflows = teamWorkflows.slice(0, wfSlots);
              const hasRoomForAll = shownCanvases.length + shownWorkflows.length < 3;
              return (
                <div className="fade-in mx-auto grid w-full max-w-[1160px] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <button
                    type="button"
                    disabled={launchingCanvas !== null}
                    onClick={() => void launchNewCanvas("blank")}
                    className="surface-dropzone pressable group flex h-36 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong disabled:opacity-60"
                  >
                    <span className="grid size-9 place-items-center rounded-full bg-cta-bg text-cta-fg transition-transform duration-200 group-hover:scale-105">
                      {launchingCanvas === "blank" ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" strokeWidth={2.2} />}
                    </span>
                    <span className="text-xs font-semibold text-fg">
                      {launchingCanvas === "blank" ? "正在打开画布…" : "新建空白画布"}
                    </span>
                  </button>

                  {shownCanvases.map((c) => (
                    <Link
                      key={c.id}
                      href={`/canvas/${c.id}`}
                      className="surface-card pressable flex h-36 flex-col justify-between rounded-2xl border border-border bg-card p-3.5 text-left"
                    >
                      <div className="flex w-full items-center justify-between text-xs">
                        <span className="rounded-md bg-pill-active px-2 py-0.5 font-medium text-fg">已有画布</span>
                        <span className="text-[11px] text-fg-3 tabular-nums">{c.nodes} 节点</span>
                      </div>
                      <div className="w-full">
                        <div className="truncate text-xs font-semibold text-fg">{c.name}</div>
                        <div className="mt-1 text-[11px] text-fg-3">点击直接打开原画布继续编辑</div>
                      </div>
                    </Link>
                  ))}

                  {shownWorkflows.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      disabled={launchingCanvas !== null}
                      onClick={() => void openWorkflowInCanvas(w)}
                      className="surface-card pressable flex h-36 flex-col justify-between rounded-2xl border border-border bg-card p-3.5 text-left disabled:opacity-60"
                    >
                      <div className="flex w-full items-center justify-between text-xs">
                        <span className="rounded-md bg-pill px-2 py-0.5 font-medium text-fg-2">团队工作流</span>
                        <span className="text-[11px] text-fg-3 tabular-nums">
                          {launchingCanvas === `wf:${w.id}` ? "正在打开…" : `v${w.version} · ${w.form.outputs.length} 输出`}
                        </span>
                      </div>
                      <div className="w-full">
                        <div className="truncate text-xs font-semibold text-fg">{w.name}</div>
                        <div className="mt-1 truncate text-[11px] text-fg-3">
                          {w.description || (w.canvasId ? "点击打开来源画布" : "点击复制成画布开始编排")}
                        </div>
                      </div>
                    </button>
                  ))}

                  {hasRoomForAll && (
                    <Link
                      href="/assets?tab=canvases"
                      className="surface-card pressable flex h-36 flex-col justify-between rounded-2xl border border-border bg-card/70 p-3.5 text-left"
                    >
                      <div className="flex w-full items-center justify-between text-xs">
                        <span className="rounded-md bg-pill px-2 py-0.5 font-medium text-fg-2">画布管理</span>
                        <span className="text-[11px] text-fg-3">资产中心</span>
                      </div>
                      <div className="w-full">
                        <div className="text-xs font-semibold text-fg">全部画布与团队工作流</div>
                        <div className="mt-1 text-[11px] text-fg-3">在资产中心统一查看、复制或管理</div>
                      </div>
                    </Link>
                  )}
                </div>
              );
            })()
          )}
        </section>

        {/* ==================== 轻量单行快捷入口条（替代 5 大框卡，让案例瀑布流进入首屏） ==================== */}
        <section aria-label="快捷入口" className="no-scrollbar flex items-center justify-center gap-2 overflow-x-auto py-0.5 whitespace-nowrap">
          <Link
            href="/batch"
            className="surface-card pressable inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs text-fg"
          >
            <Layers className="size-3.5 text-fg-2" strokeWidth={1.75} />
            <span className="font-medium">SKU 批量矩阵</span>
            <span className="text-[11px] text-fg-3">400 张/批</span>
          </Link>
          <Link
            href="/edit"
            className="surface-card pressable inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs text-fg"
          >
            <Wand2 className="size-3.5 text-fg-2" strokeWidth={1.75} />
            <span className="font-medium">智能精修</span>
            <span className="text-[11px] text-fg-3">消除 / 4×超清</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              setHeroMode("gen");
              switchMediaMode("video");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="surface-card pressable inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs text-fg"
          >
            <Film className="size-3.5 text-fg-2" strokeWidth={1.75} />
            <span className="font-medium">图生主图视频</span>
            <span className="text-[11px] text-fg-3">5s / 10s</span>
          </button>
          <Link
            href="/products"
            className="surface-card pressable inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs text-fg"
          >
            <Scissors className="size-3.5 text-fg-2" strokeWidth={1.75} />
            <span className="font-medium">本地自动抠图</span>
            <span className="text-[11px] text-success-text">免点数</span>
          </Link>
          <button
            type="button"
            onClick={() => {
              setHeroMode("canvas");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            className="surface-card pressable inline-flex h-9 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs text-fg"
          >
            <Workflow className="size-3.5 text-fg-2" strokeWidth={1.75} />
            <span className="font-medium">节点画布</span>
            <span className="text-[11px] text-fg-3">工作流编排</span>
          </button>
        </section>

        {/* ==================== 全宽团队精选案例 · 自然比例全出血瀑布流 ==================== */}
        <section className="space-y-4">
          <div className="sticky top-12 z-20 -mx-2 flex flex-wrap items-center justify-between gap-2 border-b border-line bg-bg/88 px-2 py-2.5 backdrop-blur-md">
            <div className="thin-scroll flex items-center gap-2 overflow-x-auto whitespace-nowrap">
              <h2 className="mr-2 text-sm font-semibold text-fg">团队精选案例</h2>
              <div className="flex items-center gap-1">
                {(
                  [
                    ["all", "全部"],
                    ["scene", "场景主图"],
                    ["video", "主图视频"],
                    ["workflow", "成熟画布流"],
                  ] as const
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setShowcaseTab(tabId)}
                    className={`pressable h-7 rounded-full px-3 text-xs font-medium ${
                      showcaseTab === tabId ? "bg-pill-active text-fg" : "bg-pill text-fg-2 hover:bg-hover hover:text-fg"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <label className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 size-3.5 text-fg-3" strokeWidth={1.75} />
              <input
                value={showcaseSearch}
                onChange={(e) => setShowcaseSearch(e.target.value)}
                type="text"
                placeholder="搜索案例/风格..."
                className="surface-input h-7 w-40 rounded-full border border-border bg-card pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 sm:w-52"
              />
            </label>
          </div>

          {filteredCases.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border py-14 text-center text-xs text-fg-3">
              没有匹配的精选案例
            </div>
          ) : (
            <div className="columns-2 gap-4 sm:columns-3 lg:columns-4 xl:columns-5">
              {filteredCases.map((c) => {
                const ratioAspect: Record<Ratio, string> = {
                  "9:16": "9 / 14",
                  "3:4": "3 / 4",
                  "16:9": "16 / 10",
                  "1:1": "1 / 1",
                };
                return (
                  <article
                    key={c.id}
                    onClick={() => openCaseModal(c)}
                    className="surface-media group relative mb-4 break-inside-avoid cursor-pointer overflow-hidden rounded-2xl bg-card"
                  >
                    <div className="relative w-full overflow-hidden bg-surface" style={{ aspectRatio: ratioAspect[c.ratio] }}>
                      {c.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={c.imageUrl}
                          alt={c.title}
                          loading="lazy"
                          className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.028]"
                        />
                      ) : c.template ? (
                        <TemplateSwatch template={c.template} className="size-full transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.028]" />
                      ) : (
                        <div className="grid size-full place-items-center bg-pill text-fg-3">
                          <Sparkles className="size-6 opacity-50" />
                        </div>
                      )}

                      {/* 静止态仅视频/工作流保留极轻角标；普通图零噪点 */}
                      {(c.kind === "video" || c.kind === "workflow") && (
                        <span className="pointer-events-none absolute top-2.5 right-2.5 inline-flex h-5.5 items-center gap-1 rounded-full bg-black/62 px-2 text-[10.5px] font-medium text-white/95 backdrop-blur-xs transition-opacity duration-200 group-hover:opacity-0">
                          {c.kind === "video" ? "▶ 视频" : "工作流"}
                        </span>
                      )}

                      {/* 悬浮态：左上轻标签 + 底部渐变渐显标题、比例与纯白复刻胶囊 */}
                      <div className="pointer-events-none absolute top-2.5 left-2.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                        <span className="inline-flex h-5.5 items-center rounded-full bg-black/68 px-2.5 text-[10.5px] font-medium text-white backdrop-blur-xs">
                          {c.badge}
                        </span>
                      </div>
                      <div
                        className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-2 px-3.5 pt-12 pb-3 opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                        style={{ background: "linear-gradient(to top, rgba(6,7,10,0.88) 0%, rgba(6,7,10,0.45) 60%, transparent 100%)" }}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">{c.title}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-white/70">
                            <span className="truncate">{c.author}</span>
                            <span>·</span>
                            <span className="shrink-0 tabular-nums">{c.ratio}</span>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[10.5px] text-white/65">{c.model}</span>
                          <span className="shrink-0 rounded-full bg-[#f5f6f8] px-2.5 py-1 text-[11px] font-semibold text-[#0b0c0e] shadow-xs">
                            {c.kind === "workflow" ? "查看工作流" : "换商品复刻"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
      )}

      {/* 滚动后底部悬浮回顶浮岛 */}
      {homeSubView === "discover" && showMiniDock && (
        <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="fade-in pointer-events-auto flex items-center gap-2.5 rounded-full border border-border bg-elevated/92 py-1.5 pr-2 pl-3.5 text-xs shadow-float backdrop-blur-md">
            <Sparkles className="size-3.5 text-accent" strokeWidth={2} />
            <span className="text-fg-2">
              {product ? `当前商品：${product.name.slice(0, 14)}` : "随时发起新主图"}
            </span>
            <span className="h-3.5 w-px bg-line" />
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              className="pressable inline-flex h-7 items-center gap-1 rounded-full bg-cta-bg px-3 font-semibold text-cta-fg hover:brightness-95"
            >
              回到创作浮岛 ↑
            </button>
          </div>
        </div>
      )}

      {/* 精选案例「换商品复刻」弹窗 */}
      <Dialog
        open={activeCase !== null}
        onClose={() => setActiveCase(null)}
        title={activeCase?.title ?? "案例复刻"}
        description={activeCase ? `${activeCase.model} · ${activeCase.ratio}${activeCase.template ? ` · 模板「${activeCase.template.name}」` : ""}` : undefined}
        width={740}
      >
        {activeCase && (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
            <div className="overflow-hidden rounded-2xl border border-line bg-surface md:col-span-6">
              <div className="aspect-[4/3] w-full overflow-hidden">
                {activeCase.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={activeCase.imageUrl} alt={activeCase.title} className="size-full object-cover" />
                ) : activeCase.template ? (
                  <TemplateSwatch template={activeCase.template} className="size-full" />
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-4 md:col-span-6">
              <div>
                <div className="mb-2 text-xs font-semibold text-fg">一键替换为我的商品</div>
                {props.products.length === 0 ? (
                  <p className="text-xs text-fg-3">暂无商品档案，将直接按自由生成配方套用。</p>
                ) : (
                  <div className="thin-scroll grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto">
                    {props.products.map((p) => {
                      const sel = swapSkuId === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSwapSkuId(p.id)}
                          className={`flex items-center gap-2 rounded-xl border p-1.5 text-left text-xs transition-colors ${
                            sel ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                          }`}
                        >
                          <ProductThumb product={p} className="size-7 shrink-0 rounded-lg" />
                          <span className="truncate font-medium">{p.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setCasePromptOpen((v) => !v)}
                  className="text-xs text-fg-3 transition-colors hover:text-fg"
                >
                  {casePromptOpen ? "收起配方 Prompt ▲" : "展开查看配方 Prompt 与底层参数 ▾"}
                </button>
                {casePromptOpen && (
                  <div className="mt-2 rounded-xl border border-line bg-card p-3 text-xs leading-relaxed text-fg-2">
                    {activeCase.prompt}
                  </div>
                )}
              </div>

              <div className="mt-auto flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void generateFromCase(activeCase, swapSkuId)}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-cta-bg text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  <Sparkles className="size-3.5" strokeWidth={2} />
                  用所选商品直接复刻生成
                </button>
                <button
                  type="button"
                  onClick={() => applyCaseToDock(activeCase, swapSkuId)}
                  className="inline-flex h-9 w-full items-center justify-center rounded-xl border border-border bg-pill text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                >
                  带参数回到创作框微调
                </button>
              </div>
            </div>
          </div>
        )}
      </Dialog>
    </main>
  );
}
