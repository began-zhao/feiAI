"use client";

import { AlertCircle, Layers, LayoutGrid, Loader2, Plus, RotateCcw, Rows3, Search, Star } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { EXPORT_PRESETS } from "@feiai/core/shared";
import type { FeedTask } from "@/lib/feed";
import { fromAsset } from "@/lib/library";
import { Lightbox } from "../assets/lightbox";
import { ExportDialog } from "../export-dialog";
import { useLibrary } from "../library/context";
import { ShareCaseDialog } from "../library/forms";
import { sendSelection } from "../library/generator";
import { api } from "@/lib/client";
import type { AssetView, ProductView, ResultView, TaskView, TemplateView } from "@/lib/types";
import { toast } from "../toast";
import { VideoTile } from "../video-tile";

type FeedFilter = "all" | "running" | "image" | "video" | "failed";
type FeedView = "flow" | "grid";
export type FeedState = { filter: FeedFilter; view: FeedView; query: string; anchor?: string; detail?: string };

export function readFeedState(sp: URLSearchParams): FeedState {
  const filter = sp.get("filter");
  return {
    filter: filter === "image" || filter === "video" || filter === "running" || filter === "failed" ? filter : "all",
    view: sp.get("layout") === "grid" ? "grid" : "flow",
    query: sp.get("q") ?? "",
    anchor: sp.get("anchor") ?? undefined,
    detail: sp.get("detail") ?? undefined,
  };
}

const TOOL_LABELS: Record<string, string> = {
  scene: "场景主图",
  white_bg: "白底棚拍",
  free: "自由生成",
  video: "商品视频",
  edit: "图片精修",
};

const isRunning = (t: TaskView) => t.status === "queued" || t.status === "running" || t.status === "blocked";

function relativeTime(iso: string) {
  const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  return new Date(iso).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

function formatElapsed(sec: number) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function stageLabel(t: TaskView, elapsed: number) {
  if (t.status === "queued" || t.status === "blocked" || elapsed < 2) return "排队中";
  if (t.tool === "video") return "视频渲染中 · 约 1–3 分钟";
  if (elapsed < 6) return "AI 渲染光影中";
  return "高清写入成片中";
}

function aspectClass(ratio: string) {
  if (ratio === "16:9") return "aspect-video";
  if (ratio === "4:3") return "aspect-[4/3]";
  if (ratio === "3:4") return "aspect-[3/4]";
  if (ratio === "9:16") return "aspect-[9/16]";
  return "aspect-square";
}

export function TaskFeed({
  tasks,
  state,
  setState,
  onRefresh,
  onVideo,
  products,
  templates,
  onTogglePick,
  onReuseTask,
  onContinueCreate,
}: {
  tasks: FeedTask[];
  state: FeedState;
  setState: (state: FeedState) => void;
  onRefresh: () => Promise<void>;
  onVideo: (asset: AssetView) => void;
  products: Map<string, ProductView>;
  templates: Map<string, TemplateView>;
  onTogglePick: (resultId: string, picked: boolean) => void;
  onReuseTask?: (task: TaskView) => void;
  onContinueCreate?: () => void;
}) {
  const { filter, view, query } = state;
  const { data } = useLibrary();
  const router = useRouter();
  const [review, setReview] = useState(false);
  const [preview, setPreview] = useState(state.detail);
  const [immersive, setImmersive] = useState(false);
  const [share, setShare] = useState<AssetView>();
  const [exporting, setExporting] = useState<AssetView>();
  const [retrying, setRetrying] = useState<string>();
  const feed = useRef<HTMLElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const restored = useRef(false);
  const [now, setNow] = useState(() => Date.now());

  const runningCount = useMemo(() => tasks.filter(isRunning).length, [tasks]);
  const failedCount = useMemo(() => tasks.filter((t) => t.status === "failed").length, [tasks]);

  // 实时秒表：仅在有进行中任务时按秒刷新
  useEffect(() => {
    if (runningCount === 0) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [runningCount]);

  useEffect(() => {
    if (!state.anchor || restored.current) return;
    const tile = Array.from(feed.current?.querySelectorAll<HTMLElement>("[data-result]") ?? []).find(
      (el) => el.dataset.result === state.anchor,
    );
    if (tile) {
      restored.current = true;
      tile.scrollIntoView({ block: "center", behavior: "instant" });
    }
  }, [state.anchor, tasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter === "running" && !isRunning(t)) return false;
      if (filter === "failed" && t.status !== "failed") return false;
      if (filter === "image" && t.tool === "video") return false;
      if (filter === "video" && t.tool !== "video") return false;
      if (q) {
        const p = t.productId ? products.get(t.productId) : undefined;
        const tpl = t.templateId ? templates.get(t.templateId) : undefined;
        const hay = `${p?.name ?? ""} ${p?.sku ?? ""} ${tpl?.name ?? ""} ${t.userPrompt ?? ""} ${t.model}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tasks, filter, query, products, templates]);

  async function togglePick(r: ResultView) {
    const next = !r.picked;
    onTogglePick(r.id, next);
    const res = await api(`/api/results/${r.id}`, { method: "PATCH", body: { picked: next } });
    if (!res.ok) {
      onTogglePick(r.id, !next);
      toast.error(res.error);
    } else {
      toast.success(next ? "已加入精选（同步至资产中心）" : "已取消精选");
    }
  }

  const pills: { id: FeedFilter; label: string; danger?: boolean }[] = [
    { id: "all", label: `全部 (${tasks.length})` },
    { id: "running", label: runningCount ? `进行中 (${runningCount})` : "进行中" },
    { id: "image", label: "图片" },
    { id: "video", label: "视频" },
    { id: "failed", label: failedCount ? `失败 (${failedCount})` : "失败", danger: failedCount > 0 },
  ];

  const taskHeadline = (t: TaskView) => {
    const prod = t.productId ? products.get(t.productId) : undefined;
    const tpl = t.templateId ? templates.get(t.templateId) : undefined;
    if (prod && tpl) return `${prod.name} · ${tpl.name}`;
    if (prod) return `${prod.name} · ${TOOL_LABELS[t.tool] ?? t.tool}`;
    if (tpl) return `${tpl.name} · ${TOOL_LABELS[t.tool] ?? t.tool}`;
    if (t.userPrompt) return t.userPrompt.slice(0, 36);
    return TOOL_LABELS[t.tool] ?? t.tool;
  };

  const compactTiles = useMemo(() => {
    const out: { task: FeedTask; result?: AssetView; idx: number }[] = [];
    const byResult = new Map<string, AssetView>();
    const groups = new Map<string, AssetView[]>();
    for (const task of filtered) {
      if (isRunning(task)) {
        for (let i = 0; i < Math.max(1, task.count); i++) out.push({ task, idx: i });
      } else if (task.status === "succeeded") {
        const prod = task.productId ? products.get(task.productId) : undefined;
        const tpl = task.templateId ? templates.get(task.templateId) : undefined;
        const group: AssetView[] = [];
        for (const version of [task, ...task.variants]) {
          for (const r of version.results) {
            const result: AssetView = {
              ...r,
              createdAt: version.createdAt,
              tool: version.tool,
              model: version.model,
              provider: version.provider,
              aspectRatio: version.aspectRatio,
              userPrompt: version.userPrompt,
              productId: task.productId,
              templateId: task.templateId,
              batchId: task.batchId,
              sourceResultId: version.edit?.sourceResultId ?? null,
              mine: true,
              userName: "我",
              sku: prod?.sku ?? null,
              productName: prod?.name ?? null,
              templateName: tpl?.name ?? null,
            };
            group.push(result);
            byResult.set(result.id, result);
            groups.set(result.id, group);
          }
        }
        task.results.forEach((r, idx) => out.push({ task, result: byResult.get(r.id), idx }));
      }
    }
    return { tiles: out, assets: byResult, groups };
  }, [filtered, products, templates]);

  const { tiles, assets, groups } = compactTiles;
  const selected = preview && assets.get(preview);
  const group = preview ? (groups.get(preview) ?? []) : [];
  const activeTask = selected && tiles.find((t) => t.result?.id === group[0]?.id)?.task;
  const pool = group.length > 1 ? group : [...assets.values()];
  const at = pool.findIndex((a) => a.id === preview);
  const closePreview = () => {
    setReview(false);
    setPreview(undefined);
    setImmersive(false);
    if (state.detail || state.anchor) setState({ filter, view, query });
  };

  function returnTo(id: string, detail = false) {
    const anchor = assets.get(id)?.sourceResultId ? (groups.get(id)?.[0]?.id ?? id) : id;
    const sp = new URLSearchParams({ view: "feed", layout: view, filter, anchor });
    if (query) sp.set("q", query);
    if (detail) sp.set("detail", id);
    return "/studio?" + sp;
  }

  function batchButton(asset: AssetView) {
    if (asset.type !== "image") return null;
    return (
      <button
        type="button"
        className="inline-flex h-7 items-center gap-1 rounded-lg bg-pill px-2.5 text-xs text-fg-2 hover:bg-hover hover:text-fg"
        onClick={() => {
          sendSelection({ skill: fromAsset(asset), productId: asset.productId ?? undefined }, "batch");
          router.push("/batch/new?use=skill");
        }}
      >
        <Layers className="size-3.5" />
        批量套用
      </button>
    );
  }

  async function cancel(task: TaskView) {
    const res = await api<{ refunded: number }>(`/api/tasks/${task.id}/cancel`, { method: "POST" });
    if (res.ok) toast.success(`已取消任务，退回 ${res.data.refunded} 点`);
    else toast.error(res.error);
    await onRefresh();
    router.refresh();
  }

  async function retry(task: TaskView) {
    if (retrying) return;
    setRetrying(task.id);
    try {
      const response = await api("/api/tasks", {
        body: {
          tool: task.tool,
          modelId: task.model,
          providerId: task.provider,
          templateId: task.templateId ?? undefined,
          productId: task.productId ?? undefined,
          userPrompt: task.userPrompt ?? undefined,
          count: task.count,
          aspectRatio: task.aspectRatio,
          videoMode: task.videoMode ?? undefined,
          duration: task.duration ?? undefined,
          audio: task.audio,
          ...task.frames,
        },
      });
      if (!response.ok) return toast.error(response.error);
      setState({ view, filter: "all", query: "" });
      await onRefresh();
      router.refresh();
      window.scrollTo({ top: 0 });
      toast.success("已重新提交生成");
    } finally {
      setRetrying(undefined);
    }
  }

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (
        preview ||
        share ||
        exporting ||
        e.defaultPrevented ||
        e.repeat ||
        e.isComposing ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        (e.key !== " " && e.key.toLowerCase() !== "c") ||
        document.querySelector('[role="dialog"],[role="menu"]')
      )
        return;
      const target = e.target as HTMLElement;
      if (
        target.isContentEditable ||
        target.closest("input,textarea,select,video") ||
        (e.key === " " && target.closest("[data-result] button, [data-result] a"))
      )
        return;
      const tile =
        feed.current?.querySelector<HTMLElement>("[data-result]:hover") ??
        feed.current?.querySelector<HTMLElement>("[data-result]:focus-within");
      const asset = tile && assets.get(tile.dataset.result!);
      if (!asset) return;
      e.preventDefault();
      if (e.key === " ") setPreview(asset.id);
      else void togglePick(asset);
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [preview, share, exporting, assets, onTogglePick]);

  function tile(asset: AssetView, aspect: string) {
    const published = data?.cases.some((c) => c.result === asset.id);
    const action =
      "inline-flex h-7 items-center whitespace-nowrap rounded-lg bg-black/50 px-1 text-[11px] @min-[150px]:px-1.5 @min-[180px]:px-2 font-medium text-white backdrop-blur-md transition-colors hover:bg-black/75";
    return (
      <div
        key={asset.id}
        data-result={asset.id}
        className={`@container blur-in group relative overflow-hidden rounded-2xl border border-line bg-card ${aspect}`}
      >
        <button
          type="button"
          className="absolute inset-0 size-full text-left"
          onClick={() => setPreview(asset.id)}
          aria-label={"查看作品 · " + (asset.productName || asset.templateName || TOOL_LABELS[asset.tool])}
        >
          {asset.type === "video" ? (
            <VideoTile
              url={asset.url}
              posterUrl={asset.posterUrl}
              durationMs={asset.durationMs}
              label="生成视频"
              className="size-full"
            />
          ) : (
            <img
              src={asset.url}
              alt=""
              loading="lazy"
              className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.025]"
            />
          )}
        </button>
        {groups.get(asset.id)?.some((a) => a.tool === "edit") && asset.type === "image" && (
          <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/50 px-2 py-1 text-[10px] text-white">
            有精修版
          </span>
        )}
        <button
          type="button"
          onClick={() => void togglePick(asset)}
          aria-pressed={asset.picked}
          title={asset.picked ? "取消精选（C）" : "加入精选（C）"}
          aria-label={asset.picked ? "取消精选" : "加入精选"}
          className={`absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-black/45 text-white backdrop-blur-md transition-opacity hover:bg-black/60 ${asset.picked ? "text-amber-300" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"}`}
        >
          <Star className={`size-3.5 ${asset.picked ? "fill-amber-300 text-amber-300" : ""}`} />
        </button>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center gap-0.5 @min-[150px]:gap-1 bg-gradient-to-t from-black/50 to-transparent px-1 pb-2 pt-5 opacity-0 transition-opacity group-hover:[&>*]:pointer-events-auto group-focus-within:[&>*]:pointer-events-auto [@media(hover:none)]:[&>*]:pointer-events-auto group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          {asset.type === "image" && (
            <Link className={action} href={"/edit?src=result:" + asset.id + "&returnTo=" + encodeURIComponent(returnTo(asset.id))}>
              精修
            </Link>
          )}
          <button className={action} onClick={() => setShare(asset)}>
            {published ? "管理案例" : "分享案例"}
          </button>
          <button className={action} onClick={() => setExporting(asset)}>
            导出
          </button>
        </div>
      </div>
    );
  }

  return (
    <section ref={feed} className="w-full space-y-6">
      {/* 1 行清爽筛选与视图工具栏（1:1 对齐定稿原型） */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="thin-scroll flex items-center gap-1.5 overflow-x-auto whitespace-nowrap text-xs">
          {pills.map((p) => {
            const active = filter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={filter === p.id}
                onClick={() => setState({ filter: p.id, query, view })}
                className={`h-7 rounded-full px-3 font-medium transition-colors ${
                  active
                    ? "bg-pill-active text-fg"
                    : p.danger
                      ? "bg-pill text-danger hover:bg-hover"
                      : "bg-pill text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 size-3.5 text-fg-3" strokeWidth={1.75} />
            <input
              value={query}
              onChange={(e) => setState({ filter, view, query: e.target.value })}
              placeholder="搜商品或提示词..."
              className="h-8 w-44 rounded-full border border-border bg-card pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 focus:border-border-strong sm:w-52"
            />
          </label>

          <div className="inline-flex items-center rounded-xl border border-border bg-pill p-0.5">
            <button
              type="button"
              aria-pressed={view === "flow"}
              onClick={() => setState({ filter, query, view: "flow" })}
              title="任务流视图（按批次显示参数与复用）"
              aria-label="任务流视图"
              className={`grid size-7 place-items-center rounded-lg transition-colors ${
                view === "flow" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
              }`}
            >
              <Rows3 className="size-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              aria-pressed={view === "grid"}
              onClick={() => setState({ filter, query, view: "grid" })}
              title="紧凑画廊视图（纯图快速扫选）"
              aria-label="紧凑画廊视图"
              className={`grid size-7 place-items-center rounded-lg transition-colors ${
                view === "grid" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
              }`}
            >
              <LayoutGrid className="size-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {onContinueCreate && (
            <button
              type="button"
              onClick={onContinueCreate}
              className="inline-flex h-8 items-center gap-1 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              <Plus className="size-3.5" strokeWidth={2.2} />
              继续生成
            </button>
          )}
        </div>
      </div>

      {/* 空状态 */}
      {filtered.length === 0 ? (
        <div className="space-y-2.5 rounded-2xl border border-dashed border-border py-16 text-center text-xs text-fg-3">
          <div>{tasks.length === 0 ? "还没有生成记录，回到创作浮岛发起第一组主图吧" : "当前筛选下暂无生成记录"}</div>
          {(filter !== "all" || query) && (
            <button
              type="button"
              onClick={() => {
                setState({ filter: "all", view, query: "" });
              }}
              className="h-7 rounded-full border border-border-strong px-3 text-fg transition-colors hover:bg-hover"
            >
              重置筛选
            </button>
          )}
        </div>
      ) : view === "grid" ? (
        /* ==================== MODE 2: 紧凑画廊视图 ==================== */
        tiles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border py-16 text-center text-xs text-fg-3">
            紧凑画廊仅展示进行中与已成功成片，可切换回任务流查看失败退点记录
          </div>
        ) : (
          <div className="fade-in grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {tiles.map(({ task, result, idx }) => {
              if (!result) {
                const elapsed = Math.max(0, Math.floor((now - new Date(task.createdAt).getTime()) / 1000));
                return (
                  <div
                    key={`${task.id}-pending-${idx}`}
                    className="breathe-card relative flex aspect-square flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border border-border text-xs"
                  >
                    <Loader2 className="size-4 animate-spin text-accent" strokeWidth={2} />
                    <div className="text-[11px] text-fg-3 tabular-nums">{formatElapsed(elapsed)}</div>
                  </div>
                );
              }
              return tile(result, "aspect-square");
            })}
          </div>
        )
      ) : (
        /* ==================== MODE 1: 任务流视图 ==================== */
        <div className="space-y-8">
          {filtered.map((task) => {
            const headline = taskHeadline(task);
            const active = isRunning(task);

            // 失败任务：紧凑红底横条 + 一键重试
            if (task.status === "failed") {
              return (
                <article
                  key={task.id}
                  className="fade-in flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger-line bg-danger-soft p-4"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <AlertCircle className="size-[18px] shrink-0 text-danger" strokeWidth={1.85} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-fg">{headline} — 生成失败</div>
                      <div className="mt-0.5 text-xs text-fg-2">
                        {task.error ?? task.errorLabel ?? "模型服务暂不可用，额度已自动退回"}
                      </div>
                    </div>
                  </div>
                  {task.tool === "edit" ? (
                    task.edit?.sourceResultId && (
                      <Link
                        className="lib-btn"
                        href={"/edit?src=result:" + task.edit.sourceResultId + "&returnTo=" + encodeURIComponent("/studio?view=feed")}
                      >
                        返回精修
                      </Link>
                    )
                  ) : task.needsFrames ? (
                    <button className="lib-btn" onClick={() => onReuseTask?.(task)}>
                      补充参考图重试
                    </button>
                  ) : (
                    <button
                      className="lib-btn"
                      disabled={!!retrying}
                      onClick={() => void retry(task)}
                      title={"重新生成，预计 " + task.cost + " 点"}
                    >
                      <RotateCcw />
                      {retrying === task.id ? "提交中…" : "一键重试"}
                    </button>
                  )}
                </article>
              );
            }

            const elapsed = Math.max(0, Math.floor((now - new Date(task.createdAt).getTime()) / 1000));
            const count = active ? Math.max(1, task.count) : Math.max(1, task.results.length);
            const gridCls =
              count === 1
                ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                : count === 2
                  ? "grid-cols-2 lg:grid-cols-4"
                  : "grid-cols-2 md:grid-cols-4";
            const aspect = aspectClass(task.aspectRatio);
            const first = task.results.length ? assets.get(task.results[0]!.id) : undefined;
            if (!active && !first) return null;

            return (
              <article key={task.id} className="fade-in">
                {/* 利落 1 行批次头（左：状态点 + 商品·模板 + 模型 + 比例点数；右：同参数复用 + 时间） */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className={`size-2 shrink-0 rounded-full ${active ? "animate-pulse bg-accent" : "bg-success"}`} />
                    <span className="truncate font-semibold text-fg">{headline}</span>
                    <span className="rounded-md bg-pill px-2 py-0.5 text-[11px] text-fg-2">{task.model}</span>
                    <span className="font-mono text-[11px] text-fg-3 tabular-nums">
                      {task.aspectRatio} · {task.cost}点
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {first && batchButton(first)}
                    {onReuseTask && task.tool !== "edit" && (
                      <button
                        type="button"
                        onClick={() => onReuseTask(task)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                      >
                        <RotateCcw className="size-3" strokeWidth={1.8} />
                        同参数复用
                      </button>
                    )}
                    <span className="text-fg-3 tabular-nums">
                      {active ? `${stageLabel(task, elapsed)} · ${formatElapsed(elapsed)}` : relativeTime(task.createdAt)}
                    </span>
                  </div>
                </div>

                {/* 批次媒体卡片网格 */}
                <div className={`grid gap-3 ${gridCls}`}>
                  {active
                    ? Array.from({ length: count }, (_, idx) => (
                        <div
                          key={idx}
                          className={`breathe-card group relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-border text-xs ${aspect}`}
                        >
                          <Loader2 className="size-4.5 animate-spin text-accent" strokeWidth={2} />
                          <div className="font-medium text-fg">{stageLabel(task, elapsed)}</div>
                          <div className="text-[11px] text-fg-3 tabular-nums">
                            {formatElapsed(elapsed)} · {idx + 1}/{count}
                          </div>
                          {task.canCancel && (
                            <button
                              type="button"
                              onClick={() => void cancel(task)}
                              className="absolute bottom-3 rounded-full bg-pill px-3 py-1.5 opacity-0 hover:bg-hover group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                            >
                              取消任务
                            </button>
                          )}
                        </div>
                      ))
                    : task.results.map((r) => tile(assets.get(r.id)!, aspect))}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {selected && activeTask && (
        <Lightbox
          key={selected.id}
          review={review}
          setReview={setReview}
          asset={selected}
          versions={group}
          position={`${at + 1} / ${pool.length}`}
          startImmersive={immersive}
          onClose={closePreview}
          onSelect={setPreview}
          onMove={
            pool.length > 1
              ? (step, full) => {
                  setImmersive(full);
                  setPreview(pool[(at + step + pool.length) % pool.length]!.id);
                }
              : undefined
          }
          onToggleStar={() => void togglePick(selected)}
          onExport={() => {
            closePreview();
            setExporting(selected);
          }}
          returnTo={returnTo(selected.id, true)}
          actions={batchButton(selected)}
          onVideo={() => (selected.type === "image" ? onVideo(selected) : onReuseTask?.(activeTask))}
        />
      )}
      {share && <ShareCaseDialog asset={share} close={() => setShare(undefined)} />}
      {exporting && (
        <ExportDialog
          open
          count={1}
          videoCount={exporting.type === "video" ? 1 : 0}
          presets={EXPORT_PRESETS}
          onClose={() => setExporting(undefined)}
          onExport={(choice) => {
            const el = form.current!;
            (el.elements.namedItem("presets") as HTMLInputElement).value = choice.presets.join(",");
            (el.elements.namedItem("fit") as HTMLInputElement).value = choice.fit;
            (el.elements.namedItem("layoutId") as HTMLInputElement).value = choice.layoutId ?? "";
            el.submit();
            setExporting(undefined);
          }}
        />
      )}
      <form ref={form} method="post" action="/api/exports" target="feed-export" className="hidden">
        <input type="hidden" name="resultIds" value={exporting?.id ?? ""} />
        <input type="hidden" name="presets" />
        <input type="hidden" name="fit" />
        <input type="hidden" name="layoutId" />
      </form>
      <iframe name="feed-export" title="导出作品" className="hidden" />
    </section>
  );
}
