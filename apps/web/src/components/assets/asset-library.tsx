"use client";

import { isGenKind } from "@feiai/core/canvas-graph";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Video,
  Wand2,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { AssetView, ExportPresetView, WorkflowView } from "@/lib/types";
import { ExportDialog, type ExportChoice } from "../export-dialog";
import { toast } from "../toast";
import { ConfirmDialog } from "../ui";
import { VideoTile, formatDuration } from "../video-tile";

export interface AssetFilters {
  scope: "mine" | "team";
  tool: "" | "scene" | "white_bg" | "free" | "edit" | "video";
  q: string;
  picked: boolean;
}

type AssetTab = "all" | "starred" | "by_sku" | "canvases";
type MediaFilter = "all" | "image" | "video";
type GalleryLayout = "masonry" | "grid";

interface CanvasSummary {
  id: string;
  name: string;
  nodes: number;
  tasks: number;
  workflowVersion: number | null;
  updatedAt: string;
}

const TOOL_LABEL: Record<string, string> = {
  scene: "场景图",
  white_bg: "白底图",
  free: "自由生成",
  edit: "图片精修",
  video: "商品视频",
};

const TOOL_OPTIONS: { id: AssetFilters["tool"]; label: string }[] = [
  { id: "", label: "全部类型" },
  { id: "white_bg", label: "白底图" },
  { id: "scene", label: "场景图" },
  { id: "free", label: "自由生成" },
  { id: "edit", label: "图片精修" },
  { id: "video", label: "商品视频" },
];

const DENSITY_GRID: Record<number, string> = {
  3: "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4",
  5: "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5",
};

const DENSITY_MASONRY: Record<number, string> = {
  3: "columns-1 gap-4 sm:columns-2 lg:columns-3",
  4: "columns-2 gap-4 sm:columns-3 lg:columns-4",
  5: "columns-2 gap-4 sm:columns-3 lg:columns-4 xl:columns-5",
};

const MAX_EXPORT = 500;
const DENSITY_KEY = "feiai-assets-density-v2";
const LAYOUT_KEY = "feiai-assets-layout";

function cardAspectRatio(a: AssetView): string {
  if (a.width && a.height && a.width > 0 && a.height > 0) {
    const r = Math.min(1.78, Math.max(0.56, a.width / a.height));
    return `${r.toFixed(3)} / 1`;
  }
  return a.type === "video" ? "9 / 14" : "1 / 1";
}

function toQuery(f: AssetFilters, cursor?: string | null, forApi = false) {
  const q = new URLSearchParams();
  if (forApi) q.set("media", "all");
  if (f.scope !== "mine") q.set("scope", f.scope);
  if (f.tool) q.set("tool", f.tool);
  if (f.q.trim()) q.set("q", f.q.trim());
  if (f.picked) q.set("picked", "1");
  if (cursor) q.set("cursor", cursor);
  return q.toString();
}

const assetTitle = (a: AssetView) => a.templateName ?? TOOL_LABEL[a.tool] ?? a.tool;

function dateBucket(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const ts = d.getTime();
  if (ts >= startToday) return "今天";
  if (ts >= startToday - 86_400_000) return "昨天";
  if (ts >= startToday - 7 * 86_400_000) return "近 7 天";
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

export function AssetLibrary({
  filters: initialFilters,
  initialItems,
  initialNext,
  presets,
}: {
  filters: AssetFilters;
  initialItems: AssetView[];
  initialNext: string | null;
  presets: ExportPresetView[];
}) {
  const router = useRouter();
  const [filters, setFilters] = useState<AssetFilters>(initialFilters);
  const [items, setItems] = useState(initialItems);
  const [next, setNext] = useState(initialNext);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);

  const [tab, setTab] = useState<AssetTab>(initialFilters.picked ? "starred" : "all");
  const [media, setMedia] = useState<MediaFilter>("all");
  const [density, setDensity] = useState<number>(4);
  const [layoutMode, setLayoutMode] = useState<GalleryLayout>("masonry");
  const [searchOpen, setSearchOpen] = useState(Boolean(initialFilters.q));
  const [search, setSearch] = useState(initialFilters.q);
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [starring, setStarring] = useState<Set<string>>(new Set());
  const [canvasSub, setCanvasSub] = useState<"mine" | "workflows">("mine");
  const [canvases, setCanvases] = useState<CanvasSummary[] | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowView[] | null>(null);
  const [workflowAdmin, setWorkflowAdmin] = useState(false);
  const [creatingCanvas, setCreatingCanvas] = useState(false);
  const [canvasBusyId, setCanvasBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: "canvas"; id: string; name: string }
    | { kind: "workflow"; id: string; name: string }
    | null
  >(null);
  const fetchSeq = useRef(0);

  const loadCanvasesAndWorkflows = useCallback(async () => {
    const [cRes, wRes] = await Promise.all([
      api<{ canvases: CanvasSummary[] }>("/api/canvases"),
      api<{ workflows: WorkflowView[]; isAdmin: boolean }>("/api/workflows"),
    ]);
    setCanvases(cRes.ok ? cRes.data.canvases : []);
    if (wRes.ok) {
      setWorkflows(wRes.data.workflows);
      setWorkflowAdmin(wRes.data.isAdmin);
    } else {
      setWorkflows([]);
    }
  }, []);

  useEffect(() => {
    if (tab === "canvases" && (canvases === null || workflows === null)) void loadCanvasesAndWorkflows();
  }, [tab, canvases, workflows, loadCanvasesAndWorkflows]);

  async function createNewCanvas() {
    if (creatingCanvas) return;
    setCreatingCanvas(true);
    const res = await api<{ id: string }>("/api/canvases", { method: "POST", body: { name: "未命名画布" } });
    setCreatingCanvas(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    router.push(`/canvas/${res.data.id}`);
  }

  async function duplicateCanvas(id: string) {
    setCanvasBusyId(id);
    const res = await api<{ id: string }>(`/api/canvases/${id}/duplicate`, { method: "POST" });
    setCanvasBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("已复制一份画布副本");
    void loadCanvasesAndWorkflows();
  }

  async function forkWorkflow(w: WorkflowView) {
    setCanvasBusyId(w.id);
    const res = await api<{ id: string }>(`/api/workflows/${w.id}/fork`, { method: "POST" });
    setCanvasBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    router.push(`/canvas/${res.data.id}`);
  }

  async function confirmDeleteCanvasOrWorkflow() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setCanvasBusyId(target.id);
    const url = target.kind === "canvas" ? `/api/canvases/${target.id}` : `/api/workflows/${target.id}`;
    const res = await api(url, { method: "DELETE" });
    setCanvasBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(target.kind === "canvas" ? `已删除画布「${target.name}」` : `已删除工作流「${target.name}」`);
    void loadCanvasesAndWorkflows();
  }

  const sentinel = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    try {
      const savedDensity = Number(localStorage.getItem(DENSITY_KEY));
      if (savedDensity >= 3 && savedDensity <= 5) setDensity(savedDensity);
      const savedLayout = localStorage.getItem(LAYOUT_KEY);
      if (savedLayout === "masonry" || savedLayout === "grid") setLayoutMode(savedLayout);
      const sp = new URLSearchParams(window.location.search);
      const urlTab = sp.get("tab");
      if (urlTab === "all" || urlTab === "starred" || urlTab === "by_sku" || urlTab === "canvases") {
        setTab(urlTab);
      }
      if (sp.get("sub") === "workflows") setCanvasSub("workflows");
    } catch {
      // ignore
    }
  }, []);

  const changeDensity = (val: number) => {
    setDensity(val);
    try {
      localStorage.setItem(DENSITY_KEY, String(val));
    } catch {
      // ignore
    }
  };

  const changeLayoutMode = (mode: GalleryLayout) => {
    setLayoutMode(mode);
    try {
      localStorage.setItem(LAYOUT_KEY, mode);
    } catch {
      // ignore
    }
  };

  const syncUrl = useCallback((nextFilters: AssetFilters, nextTab: AssetTab, nextSub: "mine" | "workflows" = canvasSub) => {
    try {
      const qs = new URLSearchParams(toQuery(nextFilters));
      if (nextTab !== "all" && !(nextTab === "starred" && nextFilters.picked)) qs.set("tab", nextTab);
      if (nextTab === "canvases" && nextSub === "workflows") qs.set("sub", "workflows");
      const str = qs.toString();
      window.history.replaceState(null, "", str ? `/assets?${str}` : "/assets");
    } catch {
      // ignore
    }
  }, [canvasSub]);

  const applyFilters = useCallback(
    async (patch: Partial<AssetFilters>, targetTab?: AssetTab) => {
      const nextFilters: AssetFilters = { ...filters, ...patch };
      const resolvedTab = targetTab ?? tab;
      setFilters(nextFilters);
      syncUrl(nextFilters, resolvedTab);
      const seq = ++fetchSeq.current;
      setFetching(true);
      const res = await api<{ items: AssetView[]; next: string | null }>(`/api/assets?${toQuery(nextFilters, null, true)}`);
      if (seq !== fetchSeq.current) return;
      setFetching(false);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setItems(res.data.items);
      setNext(res.data.next);
    },
    [filters, syncUrl, tab],
  );

  const switchTab = (nextTab: AssetTab) => {
    setTab(nextTab);
    setSelected(new Set());
    setBatchMode(false);
    if (nextTab === "canvases") {
      syncUrl(filters, nextTab);
      return;
    }
    if (nextTab === "starred" && !filters.picked) {
      void applyFilters({ picked: true }, nextTab);
    } else if (nextTab !== "starred" && filters.picked) {
      void applyFilters({ picked: false }, nextTab);
    } else {
      syncUrl(filters, nextTab);
    }
  };

  // ---- 无限滚动 ----
  const loadMore = useCallback(async () => {
    if (!next || loading) return;
    setLoading(true);
    const res = await api<{ items: AssetView[]; next: string | null }>(`/api/assets?${toQuery(filters, next, true)}`);
    setLoading(false);
    if (!res.ok) return;
    setItems((list) => [...list, ...res.data.items]);
    setNext(res.data.next);
  }, [filters, next, loading]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next) return;
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && void loadMore(), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, next]);

  // 客户端媒体类型筛选（图片 / 视频即时过滤，无需重载页面）
  const visibleItems = useMemo(() => {
    if (media === "all") return items;
    return items.filter((a) => a.type === media);
  }, [items, media]);

  // 按时间段分组
  const dateGroups = useMemo(() => {
    const map = new Map<string, AssetView[]>();
    for (const a of visibleItems) {
      const key = dateBucket(a.createdAt);
      const arr = map.get(key) ?? [];
      arr.push(a);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [visibleItems]);

  // 按商品 SKU 归档
  const skuGroups = useMemo(() => {
    const map = new Map<string, { key: string; sku: string; name: string; items: AssetView[] }>();
    for (const a of visibleItems) {
      const key = a.sku ?? "__free__";
      const cur = map.get(key) ?? {
        key,
        sku: a.sku ?? "自由创作",
        name: a.productName ?? "未关联商品档案",
        items: [],
      };
      cur.items.push(a);
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [visibleItems]);

  const selecting = batchMode || selected.size > 0;

  function toggleItem(id: string, shift: boolean) {
    const idx = visibleItems.findIndex((a) => a.id === id);
    if (idx < 0) return;
    setSelected((prev) => {
      const s = new Set(prev);
      if (shift && anchor !== null) {
        const [a, b] = anchor < idx ? [anchor, idx] : [idx, anchor];
        for (let k = a; k <= b; k++) s.add(visibleItems[k]!.id);
      } else if (s.has(id)) {
        s.delete(id);
      } else {
        s.add(id);
      }
      return s;
    });
    setAnchor(idx);
  }

  async function toggleStar(asset: AssetView) {
    if (starring.has(asset.id)) return;
    const nextPicked = !asset.picked;
    setStarring((prev) => new Set(prev).add(asset.id));
    setItems((prev) => prev.map((x) => (x.id === asset.id ? { ...x, picked: nextPicked } : x)));
    const res = await api(`/api/results/${asset.id}`, { method: "PATCH", body: { picked: nextPicked } });
    setStarring((prev) => {
      const s = new Set(prev);
      s.delete(asset.id);
      return s;
    });
    if (!res.ok) {
      setItems((prev) => prev.map((x) => (x.id === asset.id ? { ...x, picked: !nextPicked } : x)));
      toast.error(res.error);
      return;
    }
    toast.success(nextPicked ? "已加入精选资产" : "已取消精选标记");
  }

  async function batchStar(picked: boolean) {
    const ids = visibleItems.filter((a) => selected.has(a.id)).map((a) => a.id);
    if (ids.length === 0) return;
    setItems((prev) => prev.map((x) => (selected.has(x.id) ? { ...x, picked } : x)));
    const results = await Promise.all(ids.map((id) => api(`/api/results/${id}`, { method: "PATCH", body: { picked } })));
    const failed = results.filter((r) => !r.ok).length;
    if (failed) {
      toast.error(`有 ${failed} 项更新失败`);
    } else {
      toast.success(picked ? `已为 ${ids.length} 项添加精选标记` : `已取消 ${ids.length} 项精选标记`);
    }
  }

  function doExport(ids: string[], c: ExportChoice) {
    const f = form.current;
    if (!f) return;
    (f.elements.namedItem("resultIds") as HTMLInputElement).value = ids.join(",");
    (f.elements.namedItem("presets") as HTMLInputElement).value = c.presets.join(",");
    (f.elements.namedItem("fit") as HTMLInputElement).value = c.fit;
    (f.elements.namedItem("layoutId") as HTMLInputElement).value = c.layoutId ?? "";
    f.submit();
    setExportIds(null);
  }

  const selectedIds = visibleItems.filter((a) => selected.has(a.id)).map((a) => a.id);
  const allSelectedPicked =
    selectedIds.length > 0 && visibleItems.filter((a) => selected.has(a.id)).every((a) => a.picked);
  const filteredCanvases = useMemo(() => {
    if (!canvases) return null;
    const q = search.trim().toLowerCase();
    if (!q) return canvases;
    return canvases.filter((c) => c.name.toLowerCase().includes(q));
  }, [canvases, search]);

  const filteredWorkflows = useMemo(() => {
    if (!workflows) return null;
    const q = search.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.description.toLowerCase().includes(q) ||
        w.form.outputs.some((o) => o.label.toLowerCase().includes(q)),
    );
  }, [workflows, search]);
  const exportVideos = exportIds ? items.filter((a) => a.type === "video" && exportIds.includes(a.id)).length : 0;
  const tooMany = selectedIds.length > MAX_EXPORT;
  const hasServerFilter = Boolean(filters.tool || filters.q || filters.scope === "team");
  const viewingIdx = viewingId ? visibleItems.findIndex((a) => a.id === viewingId) : -1;
  const viewingAsset = viewingIdx >= 0 ? visibleItems[viewingIdx] : null;
  const isMasonry = layoutMode === "masonry";
  const galleryCls = isMasonry
    ? (DENSITY_MASONRY[density] ?? DENSITY_MASONRY[4])
    : (DENSITY_GRID[density] ?? DENSITY_GRID[4]);

  const renderCard = (a: AssetView) => {
    const on = selected.has(a.id);
    const isWhiteBg = a.tool === "white_bg";
    return (
      <div key={a.id} data-video-hover className={`group relative ${isMasonry ? "mb-4 break-inside-avoid" : ""}`}>
        <div
          onClick={(e) => (selecting || e.shiftKey ? toggleItem(a.id, e.shiftKey) : setViewingId(a.id))}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (selecting) toggleItem(a.id, false);
              else setViewingId(a.id);
            }
          }}
          aria-label={`${a.sku ?? "未关联商品"} ${assetTitle(a)}`}
          style={isMasonry ? { aspectRatio: cardAspectRatio(a) } : undefined}
          className={`relative w-full cursor-pointer overflow-hidden rounded-2xl transition-all duration-200 ${
            isMasonry ? "" : "aspect-square"
          } ${isWhiteBg ? "studio-stage" : "bg-surface"} ${
            on
              ? "ring-[1.5px] ring-cta-bg"
              : "ring-1 ring-border/75 hover:ring-border-strong"
          }`}
        >
          {a.type === "video" ? (
            <VideoTile
              url={a.url}
              posterUrl={a.posterUrl}
              durationMs={a.durationMs}
              label=""
              fit="cover"
              className={`size-full transition-transform duration-300 ${on ? "scale-[0.95]" : "group-hover:scale-[1.03]"}`}
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
            <img
              src={a.url}
              alt=""
              loading="lazy"
              className={`size-full transition-transform duration-300 ${
                isWhiteBg ? "object-contain p-3.5" : "object-cover"
              } ${on ? "scale-[0.95]" : "group-hover:scale-[1.03]"}`}
            />
          )}

          {/* 左上角多选框：平时隐匿，悬停或批量态显现 */}
          <button
            type="button"
            role="checkbox"
            aria-checked={on}
            aria-label={on ? "取消选择" : "选择"}
            onClick={(e) => {
              e.stopPropagation();
              toggleItem(a.id, e.shiftKey);
            }}
            className={`absolute top-2.5 left-2.5 grid size-6 place-items-center rounded-full border transition-all ${
              on
                ? "border-cta-bg bg-cta-bg text-cta-fg opacity-100 shadow-xs"
                : `border-white/75 bg-black/35 text-transparent backdrop-blur-xs ${
                    selecting ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  }`
            }`}
          >
            <Check className="size-3.5" strokeWidth={2.75} />
          </button>

          {/* 右上角轻盈标星（缩小为 size-6 柔金星，降低视觉压迫） */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void toggleStar(a);
            }}
            title={a.picked ? "取消精选" : "标记为精选"}
            aria-label={a.picked ? "取消精选" : "标记为精选"}
            className={`absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full backdrop-blur-md transition-all ${
              a.picked
                ? "bg-black/48 text-[#f4c96b] opacity-100 ring-1 ring-white/15"
                : "bg-black/32 text-white/80 opacity-0 hover:bg-black/50 hover:text-white group-hover:opacity-100 focus-visible:opacity-100"
            }`}
          >
            <Star className={`size-3 ${a.picked ? "fill-current" : ""}`} strokeWidth={1.85} />
          </button>

          {/* 悬停底部轻量信息与动作条（常态干净无遮挡） */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/72 via-black/28 to-transparent px-3 pt-8 pb-2.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
            <div className="min-w-0 text-white">
              <div className="truncate text-[11.5px] font-medium leading-tight">
                {a.sku ?? "自由创作"}
              </div>
              <div className="truncate text-[10.5px] text-white/70">
                {assetTitle(a)}
                {filters.scope === "team" && ` · ${a.mine ? "我" : a.userName}`}
              </div>
            </div>
            <div className="pointer-events-auto flex shrink-0 items-center gap-1">
              {a.type !== "video" && (
                <Link
                  href={`/edit?src=result:${a.id}`}
                  onClick={(e) => e.stopPropagation()}
                  title="去精修台编辑"
                  className="grid size-7 place-items-center rounded-full bg-white/15 text-white backdrop-blur-xs transition-colors hover:bg-white/30"
                >
                  <Wand2 className="size-3.5" strokeWidth={1.85} />
                </Link>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExportIds([a.id]);
                }}
                title="多平台导出"
                className="grid size-7 place-items-center rounded-full bg-white text-black transition-opacity hover:opacity-90"
              >
                <Download className="size-3.5" strokeWidth={2} />
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <main className="relative flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-24">
      {/* 紧致轻盈双行无边框顶栏（多留首屏空间给作品呼吸） */}
      <header className="sticky top-0 z-20 bg-bg/92 px-6 pt-3.5 pb-2.5 backdrop-blur-md md:px-10">
        {/* Row 1：无边框文字标签 + 右侧极简工具 */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-3">
          <div className="no-scrollbar flex items-center gap-6 overflow-x-auto whitespace-nowrap">
            {(
              [
                ["all", "全部资产"],
                ["starred", "精选资产"],
                ["by_sku", "按商品归档"],
                ["canvases", "画布项目"],
              ] as const
            ).map(([id, label]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => switchTab(id)}
                  className={`relative pb-1 text-sm font-medium transition-colors ${
                    active ? "text-fg" : "text-fg-3 hover:text-fg-2"
                  }`}
                >
                  {label}
                  {active && <span className="absolute inset-x-0 -bottom-[13px] h-[2px] rounded-full bg-fg" />}
                </button>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-xs">
            {/* 折叠式搜索：平时静默图标，点击平滑展开 */}
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                if (tab !== "canvases") void applyFilters({ q: search });
              }}
              className="flex items-center"
            >
              {searchOpen && (
                <div className="relative mr-1 flex items-center">
                  <input
                    ref={searchInputRef}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onBlur={() => {
                      if (tab !== "canvases" && search !== filters.q) void applyFilters({ q: search });
                      if (!search.trim()) setSearchOpen(false);
                    }}
                    placeholder={tab === "canvases" ? "搜索画布名称…" : "搜 SKU 或品名，回车…"}
                    aria-label={tab === "canvases" ? "搜索画布名称" : "搜索 SKU 或商品名"}
                    className="h-8 w-44 rounded-full border border-border-strong bg-pill pr-7 pl-3 text-xs text-fg outline-none transition-all placeholder:text-fg-3 focus:border-fg sm:w-52"
                  />
                  {search && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSearch("");
                        if (tab !== "canvases") void applyFilters({ q: "" });
                      }}
                      aria-label="清空搜索"
                      className="absolute right-2 text-fg-3 hover:text-fg"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  setTimeout(() => searchInputRef.current?.focus(), 30);
                }}
                title={tab === "canvases" ? "搜索画布" : "搜索商品或 SKU"}
                aria-label={tab === "canvases" ? "搜索画布" : "搜索商品或 SKU"}
                className={`grid size-8 place-items-center rounded-full transition-colors ${
                  searchOpen || filters.q ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                <Search className="size-4" strokeWidth={1.75} />
              </button>
            </form>

            {tab !== "canvases" && (
              <button
                type="button"
                onClick={() => {
                  setBatchMode((v) => !v);
                  if (batchMode) setSelected(new Set());
                }}
                className={`h-8 rounded-full px-3 font-medium transition-colors ${
                  batchMode ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                {batchMode ? "退出批量" : "批量操作"}
              </button>
            )}
          </div>
        </div>

        {/* Row 2：上下文轻过滤 */}
        {tab === "canvases" ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1">
              {(
                [
                  ["mine", `我的画布`, canvases?.length],
                  ["workflows", `团队工作流`, workflows?.length],
                ] as const
              ).map(([sub, label, count]) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => {
                    setCanvasSub(sub);
                    syncUrl(filters, "canvases", sub);
                  }}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 font-medium transition-colors ${
                    canvasSub === sub ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                  }`}
                >
                  <span>{label}</span>
                  {count !== undefined && <span className="text-[11px] text-fg-3 tabular-nums">{count}</span>}
                </button>
              ))}
            </div>
            <span className="hidden text-[11.5px] text-fg-3 sm:inline">
              {canvasSub === "mine" ? "在左侧「最近画布 +」或创作首页新建画布" : "发布后的工作流可供团队批量生产复用"}
            </span>
          </div>
        ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto whitespace-nowrap">
            {(
              [
                ["all", "全部"],
                ["image", "图片"],
                ["video", "视频"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMedia(id)}
                className={`h-7 rounded-full px-3 font-medium transition-colors ${
                  media === id ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                {label}
              </button>
            ))}

            {/* 仅当开启了服务端筛选时显示可一键关闭的轻量中性胶囊 */}
            {filters.scope === "team" && (
              <button
                type="button"
                onClick={() => void applyFilters({ scope: "mine" })}
                className="ml-1 inline-flex h-6 items-center gap-1 rounded-full bg-pill-active px-2.5 text-[11px] text-fg"
              >
                <span>团队全部</span>
                <X className="size-3 opacity-70" />
              </button>
            )}
            {filters.tool && (
              <button
                type="button"
                onClick={() => void applyFilters({ tool: "" })}
                className="ml-1 inline-flex h-6 items-center gap-1 rounded-full bg-pill-active px-2.5 text-[11px] text-fg"
              >
                <span>{TOOL_LABEL[filters.tool]}</span>
                <X className="size-3 opacity-70" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden text-[11.5px] text-fg-3 tabular-nums sm:inline">
              {fetching ? "更新中…" : `${visibleItems.length} 项${next ? "+" : ""}`}
            </span>

            <Popover.Root>
              <Popover.Trigger asChild>
                <button
                  type="button"
                  className={`inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 font-medium transition-colors ${
                    hasServerFilter ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                  }`}
                >
                  <SlidersHorizontal className="size-3.5" strokeWidth={1.75} />
                  <span>视图与筛选</span>
                  <ChevronDown className="size-3 opacity-60" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="bottom"
                  align="end"
                  sideOffset={8}
                  className="glass fade-in z-40 w-72 space-y-4 rounded-2xl p-4 text-xs text-fg"
                >
                  <div className="space-y-2">
                    <div className="text-fg-2">展示方式</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ["masonry", "自然瀑布流"],
                          ["grid", "整齐方格"],
                        ] as const
                      ).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => changeLayoutMode(m)}
                          className={`h-7.5 rounded-xl font-medium transition-colors ${
                            layoutMode === m ? "bg-pill-active text-fg" : "bg-pill text-fg-2 hover:bg-hover"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="border-t border-line pt-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-fg-2">每行列数</span>
                      <span className="font-medium tabular-nums">{density} 列</span>
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={5}
                      value={density}
                      onChange={(e) => changeDensity(Number(e.target.value))}
                      className="w-full cursor-pointer accent-[var(--cta-bg)]"
                    />
                  </div>

                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="text-fg-2">资产范围</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ["mine", "仅看我的"],
                          ["team", "团队全部"],
                        ] as const
                      ).map(([v, label]) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => void applyFilters({ scope: v })}
                          className={`h-7.5 rounded-xl font-medium transition-colors ${
                            filters.scope === v ? "bg-pill-active text-fg" : "bg-pill text-fg-2 hover:bg-hover"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="text-fg-2">创作类型</div>
                    <div className="flex flex-wrap gap-1.5">
                      {TOOL_OPTIONS.map((t) => (
                        <button
                          key={t.id || "all"}
                          type="button"
                          onClick={() => void applyFilters({ tool: t.id })}
                          className={`h-6.5 rounded-full px-2.5 transition-colors ${
                            filters.tool === t.id ? "bg-pill-active font-medium text-fg" : "bg-pill text-fg-2 hover:bg-hover"
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(hasServerFilter || media !== "all") && (
                    <div className="flex justify-end border-t border-line pt-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMedia("all");
                          setSearch("");
                          setSearchOpen(false);
                          void applyFilters({ scope: "mine", tool: "", q: "", picked: tab === "starred" });
                        }}
                        className="text-fg-3 hover:text-fg"
                      >
                        重置全部筛选
                      </button>
                    </div>
                  )}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
        )}
      </header>

      {/* 全宽呼吸画廊内容区 */}
      <div className="flex-1 px-6 pt-3 md:px-10">
        {tab === "canvases" ? (
          canvasSub === "workflows" ? (
            filteredWorkflows === null ? (
              <div className="flex items-center justify-center gap-2 py-24 text-xs text-fg-3">
                <Loader2 className="size-4 animate-spin" />
                <span>正在加载团队工作流…</span>
              </div>
            ) : filteredWorkflows.length === 0 ? (
              <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
                <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
                  <GitBranch className="size-5" strokeWidth={1.75} />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-medium text-fg">{search.trim() ? "没有匹配的团队工作流" : "还没有团队工作流"}</div>
                  <p className="max-w-md text-xs text-fg-3">在画布里编排好节点并点右上角「发布为工作流」，团队成员即可在这里复刻或批量生产。</p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filteredWorkflows.map((w) => {
                  const steps = (w.graph.nodes as { type: string }[]).filter((n) => isGenKind(n.type)).length;
                  return (
                    <div
                      key={w.id}
                      className="flex flex-col rounded-2xl border border-border bg-card p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-border-strong"
                    >
                      <div className="dot-grid mb-3.5 flex h-16 items-center justify-center gap-2 rounded-xl border border-line bg-canvas px-3 text-[11px] text-fg-2">
                        <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-border bg-elevated px-2">
                          <Package className="size-3 text-fg-2" strokeWidth={1.8} />
                          商品
                        </span>
                        <ArrowRight className="size-3 text-fg-3" strokeWidth={1.75} />
                        <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-border bg-elevated px-2">
                          <Sparkles className="size-3 text-fg-2" strokeWidth={1.8} />
                          {steps} 步
                        </span>
                        <ArrowRight className="size-3 text-fg-3" strokeWidth={1.75} />
                        <span className="inline-flex h-6 items-center gap-1 rounded-lg bg-cta-bg px-2 font-semibold text-cta-fg">
                          <Layers className="size-3" strokeWidth={2} />
                          {w.form.outputs.length} 输出
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{w.name}</span>
                        <span className="rounded-full bg-pill px-2 py-0.5 text-[10.5px] font-medium text-fg-2 tabular-nums">v{w.version}</span>
                      </div>

                      <p className="mt-1.5 line-clamp-2 min-h-[2lh] text-xs leading-relaxed text-fg-2">{w.description || "暂无流程说明"}</p>

                      <div className="mt-2.5 flex flex-wrap gap-1">
                        {w.form.outputs.map((o) => (
                          <span key={o.node} className="inline-flex h-5 items-center rounded-md bg-pill px-2 text-[11px] text-fg-2">
                            {o.label}
                          </span>
                        ))}
                      </div>

                      <div className="mt-2.5 text-[11px] text-fg-3">
                        {w.mine ? "我" : w.author} · {new Date(w.updatedAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} 更新
                        {w.form.fields.length > 0 && ` · ${w.form.fields.length} 项可调参数`}
                      </div>

                      <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                        <Link
                          href={`/batch/new?workflow=${w.id}`}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
                        >
                          <Layers className="size-3.5" strokeWidth={2} />
                          批量生产
                        </Link>
                        {w.canvasId ? (
                          <Link
                            href={`/canvas/${w.canvasId}`}
                            className="inline-flex h-8 items-center rounded-full border border-border bg-pill px-3 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                          >
                            打开画布
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={canvasBusyId === w.id}
                            onClick={() => void forkWorkflow(w)}
                            className="inline-flex h-8 items-center rounded-full border border-border bg-pill px-3 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
                          >
                            复制到我的画布
                          </button>
                        )}
                        <span className="flex-1" />
                        {(w.mine || workflowAdmin) && (
                          <button
                            type="button"
                            disabled={canvasBusyId === w.id}
                            onClick={() => setDeleteTarget({ kind: "workflow", id: w.id, name: w.name })}
                            aria-label={`删除工作流 ${w.name}`}
                            title="删除工作流"
                            className="grid size-8 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                          >
                            <Trash2 className="size-3.5" strokeWidth={1.75} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : filteredCanvases === null ? (
            <div className="flex items-center justify-center gap-2 py-24 text-xs text-fg-3">
              <Loader2 className="size-4 animate-spin" />
              <span>正在加载画布项目…</span>
            </div>
          ) : filteredCanvases.length === 0 ? (
            <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
              <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
                <Workflow className="size-5" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-fg">{search.trim() ? "没有匹配的画布项目" : "还没有画布项目"}</div>
                <p className="text-xs text-fg-3">用无限画布编排「主图 → 精修 → 5s 商品视频」可复用工作流。</p>
              </div>
              <button
                type="button"
                onClick={() => void createNewCanvas()}
                className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
              >
                <Plus className="size-3.5" strokeWidth={2.2} />
                新建画布
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filteredCanvases.map((c) => (
                <div
                  key={c.id}
                  onClick={() => router.push(`/canvas/${c.id}`)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      router.push(`/canvas/${c.id}`);
                    }
                  }}
                  className="group relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border bg-card transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong"
                >
                  <div className="dot-grid relative flex aspect-[16/10] items-center justify-center overflow-hidden bg-canvas p-5">
                    <div className="flex items-center gap-2.5 transition-transform duration-300 group-hover:scale-105">
                      <span className="grid size-10 place-items-center rounded-xl border border-border-strong bg-panel text-fg-2 shadow-sm">
                        <ImageIcon className="size-4" strokeWidth={1.75} />
                      </span>
                      <span className="h-px w-6 bg-border-strong" />
                      <span className="grid size-10 place-items-center rounded-xl border border-border-strong bg-panel text-fg shadow-sm">
                        <Workflow className="size-4" strokeWidth={1.75} />
                      </span>
                    </div>
                    {c.workflowVersion !== null && (
                      <span className="glass-sm absolute top-2.5 left-2.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium text-fg">
                        已发布 v{c.workflowVersion}
                      </span>
                    )}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-2.5 right-2.5 flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
                    >
                      <button
                        type="button"
                        disabled={canvasBusyId === c.id}
                        onClick={() => void duplicateCanvas(c.id)}
                        title="复制一份"
                        className="glass-sm grid size-7 place-items-center rounded-lg text-fg-2 hover:text-fg disabled:opacity-40"
                      >
                        <Copy className="size-3.5" strokeWidth={1.8} />
                      </button>
                      <button
                        type="button"
                        disabled={canvasBusyId === c.id}
                        onClick={() => setDeleteTarget({ kind: "canvas", id: c.id, name: c.name })}
                        title="删除画布"
                        className="glass-sm grid size-7 place-items-center rounded-lg text-fg-2 hover:text-danger disabled:opacity-40"
                      >
                        <Trash2 className="size-3.5" strokeWidth={1.8} />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 p-3.5 text-xs">
                    <div className="truncate font-semibold text-fg">{c.name}</div>
                    <div className="flex items-center justify-between text-[11px] text-fg-3">
                      <span className="tabular-nums">
                        {c.nodes} 个节点 · {c.tasks} 次运行
                      </span>
                      <span className="tabular-nums">
                        {new Date(c.updatedAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : visibleItems.length === 0 ? (
          <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
            <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
              {tab === "starred" ? <Star className="size-5" strokeWidth={1.75} /> : <ImageIcon className="size-5" strokeWidth={1.75} />}
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-fg">
                {tab === "starred" ? "还没有精选资产" : hasServerFilter || media !== "all" ? "没有符合筛选条件的资产" : "资产库还是空的"}
              </div>
              <p className="text-xs text-fg-3">
                {tab === "starred"
                  ? "悬停任意成片点击右上角 ★ 即可沉淀到精选，便于批量套排版导出。"
                  : "去创作首页或画布工作流生成你的第一批电商视觉成片。"}
              </p>
            </div>
            {!hasServerFilter && tab !== "starred" && (
              <div className="mt-2 flex items-center gap-2">
                <Link
                  href="/studio"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
                >
                  <Sparkles className="size-3.5" strokeWidth={2} />
                  去创作首页
                </Link>
                <Link
                  href="/batch/new"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong px-4 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                >
                  <Layers className="size-3.5" strokeWidth={1.75} />
                  批量生产
                </Link>
              </div>
            )}
          </div>
        ) : tab === "by_sku" ? (
          <div className="space-y-9">
            {skuGroups.map((g) => {
              const allPicked = g.items.every((x) => selected.has(x.id));
              return (
                <section key={g.key}>
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-baseline gap-2.5">
                      <h2 className="truncate text-sm font-semibold text-fg">{g.name}</h2>
                      <span className="shrink-0 font-mono text-[11.5px] text-fg-3">
                        {g.sku} · {g.items.length} 项
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setBatchMode(true);
                          setSelected((prev) => {
                            const s = new Set(prev);
                            if (allPicked) g.items.forEach((x) => s.delete(x.id));
                            else g.items.forEach((x) => s.add(x.id));
                            return s;
                          });
                        }}
                        className="text-fg-3 transition-colors hover:text-fg"
                      >
                        {allPicked ? "取消该组" : "全选该商品"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportIds(g.items.map((x) => x.id))}
                        className="inline-flex items-center gap-1 rounded-full bg-pill px-2.5 py-1 font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                      >
                        <Download className="size-3" strokeWidth={2} />
                        <span>导出该商品</span>
                      </button>
                    </div>
                  </div>
                  <div className={galleryCls}>{g.items.map(renderCard)}</div>
                </section>
              );
            })}
          </div>
        ) : (
          <div className="space-y-10">
            {dateGroups.map(([label, list]) => (
              <section key={label}>
                <div className="mb-3.5 flex items-center gap-2">
                  <h2 className="text-xs font-medium text-fg-2">{label}</h2>
                  <span className="text-[11px] text-fg-3 tabular-nums">{list.length}</span>
                </div>
                <div className={galleryCls}>{list.map(renderCard)}</div>
              </section>
            ))}
          </div>
        )}

        {tab !== "canvases" && <div ref={sentinel} className="h-1" />}
        {tab !== "canvases" && loading && <p className="py-6 text-center text-xs text-fg-3">正在加载更多资产…</p>}
        {tab !== "canvases" && !next && visibleItems.length > 0 && (
          <p className="py-8 text-center text-xs text-fg-3">共 {visibleItems.length} 项资产，已经到底了</p>
        )}
      </div>

      {/* 底部悬浮上下文批量条（仅选中项 > 0 时浮现，纯白主 CTA） */}
      {selected.size > 0 && (
        <div className="fade-in fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="glass flex flex-wrap items-center gap-2 rounded-full px-4 py-2 text-xs text-fg">
            <span className="font-semibold tabular-nums">已选 {selected.size} 项</span>
            <span className="h-3.5 w-px bg-line" />
            {tooMany && <span className="text-danger">单次最多导出 {MAX_EXPORT} 项</span>}
            <button
              type="button"
              onClick={() => setSelected(new Set(visibleItems.map((a) => a.id)))}
              className="h-7 rounded-full px-2.5 text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              全选当前 ({visibleItems.length})
            </button>
            <button
              type="button"
              onClick={() => void batchStar(!allSelectedPicked)}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              <Star className={`size-3.5 text-[#f4c96b] ${allSelectedPicked ? "fill-current" : ""}`} strokeWidth={1.85} />
              <span>{allSelectedPicked ? "取消精选" : "加入精选"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSelected(new Set());
                setBatchMode(false);
              }}
              className="h-7 rounded-full px-2.5 text-fg-3 transition-colors hover:bg-hover hover:text-fg"
            >
              取消
            </button>
            <button
              type="button"
              disabled={tooMany}
              onClick={() => setExportIds(selectedIds)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-4 font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              <Download className="size-3.5" strokeWidth={2} />
              <span>套排版 & 多平台导出</span>
            </button>
          </div>
        </div>
      )}

      {viewingAsset && (
        <Lightbox
          asset={viewingAsset}
          position={`${viewingIdx + 1} / ${visibleItems.length}${next ? "+" : ""}`}
          onClose={() => setViewingId(null)}
          onMove={(d) => {
            const n = viewingIdx + d;
            if (n >= 0 && n < visibleItems.length) setViewingId(visibleItems[n]!.id);
            if (n >= visibleItems.length - 3) void loadMore();
          }}
          onToggleStar={() => void toggleStar(viewingAsset)}
          onExport={() => setExportIds([viewingAsset.id])}
        />
      )}

      <ExportDialog
        open={exportIds !== null}
        onClose={() => setExportIds(null)}
        count={exportIds?.length ?? 0}
        videoCount={exportVideos}
        presets={presets}
        onExport={(c) => exportIds && doExport(exportIds, c)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDeleteCanvasOrWorkflow()}
        danger
        title={deleteTarget?.kind === "canvas" ? `删除画布「${deleteTarget.name}」？` : `删除工作流「${deleteTarget?.name ?? ""}」？`}
        description={
          deleteTarget?.kind === "canvas"
            ? "已经生成的图片会保留在资产中心里，不会被删除。"
            : "已运行过的批量任务不受影响，来源画布也会继续保留。"
        }
        confirmLabel="确认删除"
      />

      {/* 用普通表单提交导出请求，浏览器直接接管下载；结果写进隐藏 iframe，不离开当前页面 */}
      <form ref={form} method="post" action="/api/exports" target="export-frame" className="hidden">
        <input type="hidden" name="resultIds" />
        <input type="hidden" name="presets" />
        <input type="hidden" name="fit" />
        <input type="hidden" name="layoutId" />
      </form>
      <iframe name="export-frame" title="导出" className="hidden" />
    </main>
  );
}

function Lightbox({
  asset,
  position,
  onClose,
  onMove,
  onToggleStar,
  onExport,
}: {
  asset: AssetView;
  position: string;
  onClose: () => void;
  onMove: (d: number) => void;
  onToggleStar: () => void;
  onExport: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const ext = asset.url.split(".").pop();

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={`${asset.sku ?? ""} ${assetTitle(asset)}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        else if (e.key === "ArrowLeft") onMove(-1);
        else if (e.key === "ArrowRight") onMove(1);
        else if ((e.key === "c" || e.key === "C") && !e.metaKey && !e.ctrlKey && !e.altKey) onToggleStar();
        else return;
        e.preventDefault();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fade-in fixed inset-0 z-50 flex items-center justify-center gap-6 bg-black/88 p-6 backdrop-blur-md outline-none max-lg:flex-col max-lg:gap-4"
    >
      <button
        type="button"
        onClick={() => onMove(-1)}
        aria-label="上一张"
        className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 max-lg:hidden"
      >
        <ChevronLeft className="size-5" />
      </button>

      <div className="flex max-h-[calc(100dvh-56px)] min-w-0 items-center overflow-hidden rounded-2xl border border-white/10 bg-[#12141a] shadow-2xl max-lg:max-h-[58dvh]">
        {asset.type === "video" ? (
          <video
            key={asset.id}
            src={asset.url}
            poster={asset.posterUrl ?? undefined}
            controls
            autoPlay
            loop
            playsInline
            className="block max-h-[calc(100dvh-56px)] max-w-[min(960px,calc(100vw-420px))] bg-black max-lg:max-h-[58dvh] max-lg:max-w-full"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
          <img
            src={asset.url}
            alt=""
            className="block max-h-[calc(100dvh-56px)] max-w-[min(960px,calc(100vw-420px))] object-contain max-lg:max-h-[58dvh] max-lg:max-w-full"
          />
        )}
      </div>

      <aside className="w-72 shrink-0 rounded-2xl border border-white/10 bg-[#15171d]/92 p-5 text-xs text-white/85 backdrop-blur-md max-lg:w-full max-lg:max-w-md">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-white">{asset.sku ?? "自由创作"}</div>
            <div className="mt-0.5 truncate text-white/55">{asset.productName ?? "未关联商品档案"}</div>
          </div>
          <button
            type="button"
            onClick={onToggleStar}
            title={asset.picked ? "取消精选（C）" : "加入精选（C）"}
            className={`grid size-8 shrink-0 place-items-center rounded-full transition-colors ${
              asset.picked ? "bg-[#f4c96b]/18 text-[#f4c96b] ring-1 ring-[#f4c96b]/30" : "bg-white/10 text-white/75 hover:bg-white/20"
            }`}
          >
            <Star className={`size-4 ${asset.picked ? "fill-current" : ""}`} />
          </button>
        </div>

        <dl className="mt-4 grid grid-cols-[56px_1fr] gap-y-2 border-t border-white/10 pt-4 text-[12px]">
          <dt className="text-white/45">类型</dt>
          <dd>{TOOL_LABEL[asset.tool] ?? asset.tool}</dd>
          <dt className="text-white/45">风格</dt>
          <dd className="truncate">{asset.templateName ?? "—"}</dd>
          <dt className="text-white/45">模型</dt>
          <dd className="truncate font-mono text-[11px]">{asset.model}</dd>
          <dt className="text-white/45">尺寸</dt>
          <dd className="tabular-nums">{asset.width && asset.height ? `${asset.width}×${asset.height}` : "—"}</dd>
          {asset.type === "video" && (
            <>
              <dt className="text-white/45">时长</dt>
              <dd className="tabular-nums">{formatDuration(asset.durationMs) || "—"}</dd>
            </>
          )}
          <dt className="text-white/45">作者</dt>
          <dd>{asset.mine ? "我" : asset.userName}</dd>
          <dt className="text-white/45">时间</dt>
          <dd>{new Date(asset.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}</dd>
        </dl>

        <div className="mt-5 flex flex-col gap-2">
          {asset.type !== "video" && (
            <button
              type="button"
              onClick={onExport}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-full bg-white text-xs font-semibold text-black transition-opacity hover:opacity-90"
            >
              <Download className="size-3.5" strokeWidth={2} />
              套排版 & 导出平台尺寸
            </button>
          )}
          <div className="flex items-center gap-2">
            <a
              href={asset.url}
              download={`${asset.sku ?? (asset.type === "video" ? "video" : "image")}-${assetTitle(asset)}.${ext}`}
              className="inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-white/12 px-3 text-xs text-white transition-colors hover:bg-white/22"
            >
              <Download className="size-3.5" />
              {asset.type === "video" ? "下载视频" : "原图"}
            </a>
            {asset.type !== "video" && (
              <Link
                href={`/edit?src=result:${asset.id}`}
                className="inline-flex h-8.5 flex-1 items-center justify-center gap-1.5 rounded-full bg-white/12 px-3 text-xs text-white transition-colors hover:bg-white/22"
              >
                <Wand2 className="size-3.5" />
                去精修
              </Link>
            )}
          </div>
          {asset.type !== "video" && (
            <Link
              href={`/studio?mode=video&videoResultId=${encodeURIComponent(asset.id)}&videoUrl=${encodeURIComponent(asset.url)}&videoLabel=${encodeURIComponent(asset.sku ?? assetTitle(asset))}`}
              className="inline-flex h-8.5 w-full items-center justify-center gap-1.5 rounded-full bg-white/10 px-3 text-xs text-white/90 transition-colors hover:bg-white/20"
            >
              <Video className="size-3.5" />
              设为商品视频首帧
            </Link>
          )}
          {asset.batchId && asset.mine && (
            <Link
              href={`/batch/${asset.batchId}`}
              className="inline-flex h-8 w-full items-center justify-center rounded-full border border-white/15 text-xs text-white/80 transition-colors hover:bg-white/10"
            >
              查看所在批次
            </Link>
          )}
        </div>

        <p className="mt-4 text-center text-[11px] text-white/40 tabular-nums">
          {position} · ← → 切换 · C 精选 · Esc 关闭
        </p>
      </aside>

      <button
        type="button"
        onClick={() => onMove(1)}
        aria-label="下一张"
        className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 max-lg:hidden"
      >
        <ChevronRight className="size-5" />
      </button>

      <button
        type="button"
        onClick={onClose}
        aria-label="关闭"
        className="absolute top-4 right-4 grid size-9 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
