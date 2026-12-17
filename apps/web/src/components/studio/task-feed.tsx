"use client";

import {
  AlertCircle,
  Download,
  ExternalLink,
  LayoutGrid,
  Loader2,
  Plus,
  RotateCcw,
  Rows3,
  Search,
  Star,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import type { ProductView, ResultView, TaskView, TemplateView } from "@/lib/types";
import { toast } from "../toast";
import { VideoTile } from "../video-tile";

type FeedFilter = "all" | "running" | "image" | "video" | "failed";
type FeedView = "flow" | "grid";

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
  if (ratio === "3:4") return "aspect-[3/4]";
  if (ratio === "9:16") return "aspect-[9/16]";
  return "aspect-square";
}

export function TaskFeed({
  tasks,
  products,
  templates,
  onTogglePick,
  onReuseTask,
  onContinueCreate,
}: {
  tasks: TaskView[];
  products: Map<string, ProductView>;
  templates: Map<string, TemplateView>;
  onTogglePick: (resultId: string, picked: boolean) => void;
  onReuseTask?: (task: TaskView) => void;
  onContinueCreate?: () => void;
}) {
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [view, setView] = useState<FeedView>("flow");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<{ result: ResultView; title: string } | null>(null);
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
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPreview(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview]);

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
    const out: { task: TaskView; prod?: ProductView; result?: ResultView; idx: number }[] = [];
    for (const tk of filtered) {
      if (tk.status === "failed") continue;
      const prod = tk.productId ? products.get(tk.productId) : undefined;
      if (isRunning(tk)) {
        for (let i = 0; i < Math.max(1, tk.count); i++) out.push({ task: tk, prod, idx: i });
      } else {
        tk.results.forEach((r, i) => out.push({ task: tk, prod, result: r, idx: i }));
      }
    }
    return out;
  }, [filtered, products]);

  return (
    <section className="w-full space-y-6">
      {/* 1 行清爽筛选与视图工具栏（1:1 对齐定稿原型） */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="thin-scroll flex items-center gap-1.5 overflow-x-auto whitespace-nowrap text-xs">
          {pills.map((p) => {
            const active = filter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setFilter(p.id)}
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
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜商品或提示词..."
              className="h-8 w-44 rounded-full border border-border bg-card pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 focus:border-border-strong sm:w-52"
            />
          </label>

          <div className="inline-flex items-center rounded-xl border border-border bg-pill p-0.5">
            <button
              type="button"
              onClick={() => setView("flow")}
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
              onClick={() => setView("grid")}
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
                setFilter("all");
                setQuery("");
              }}
              className="h-7 rounded-full border border-border-strong px-3 text-fg transition-colors hover:bg-hover"
            >
              重置筛选
            </button>
          )}
        </div>
      ) : view === "grid" ? (
        /* ==================== MODE 2: 紧凑画廊视图 ==================== */
        compactTiles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border py-16 text-center text-xs text-fg-3">
            紧凑画廊仅展示进行中与已成功成片，可切换回任务流查看失败退点记录
          </div>
        ) : (
          <div className="fade-in grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
            {compactTiles.map(({ task, prod, result, idx }) => {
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
              return (
                <div
                  key={result.id}
                  className="blur-in group relative aspect-square cursor-pointer overflow-hidden rounded-2xl border border-border bg-card"
                  onClick={() => setPreview({ result, title: taskHeadline(task) })}
                >
                  {result.type === "video" ? (
                    <VideoTile url={result.url} posterUrl={result.posterUrl} durationMs={result.durationMs} label="成片视频" className="size-full" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={result.url} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                  )}
                  {result.picked && (
                    <span className="absolute top-2 left-2 grid size-6 place-items-center rounded-full bg-black/60 text-accent backdrop-blur">
                      <Star className="size-3 fill-current" />
                    </span>
                  )}
                  <div
                    className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1.5 p-2 opacity-0 transition-opacity group-hover:opacity-100"
                    style={{ background: "linear-gradient(to top, rgba(0,0,0,0.82), transparent)" }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="truncate text-[11px] text-white/95">{prod?.name ?? TOOL_LABELS[task.tool] ?? "成片"}</span>
                    <div className="flex shrink-0 gap-1">
                      {result.type === "image" && (
                        <Link
                          href={`/edit?src=result:${result.id}`}
                          className="inline-flex h-6 items-center rounded-md bg-white/20 px-2 text-[11px] font-medium text-white backdrop-blur hover:bg-white/30"
                        >
                          精修
                        </Link>
                      )}
                      <a
                        href={result.url}
                        download
                        className="inline-flex h-6 items-center rounded-md bg-white/20 px-2 text-[11px] font-medium text-white backdrop-blur hover:bg-white/30"
                      >
                        下载
                      </a>
                    </div>
                  </div>
                </div>
              );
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
                  {onReuseTask && (
                    <button
                      type="button"
                      onClick={() => onReuseTask(task)}
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-border-strong bg-elevated px-3 text-xs font-semibold text-fg transition-colors hover:bg-hover"
                    >
                      <RotateCcw className="size-3.5" strokeWidth={1.8} />
                      一键重试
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

            return (
              <article key={task.id} className="fade-in">
                {/* 利落 1 行批次头（左：状态点 + 商品·模板 + 模型 + 比例点数；右：同参数复用 + 时间） */}
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span
                      className={`size-2 shrink-0 rounded-full ${active ? "animate-pulse bg-accent" : "bg-success"}`}
                    />
                    <span className="truncate font-semibold text-fg">{headline}</span>
                    <span className="rounded-md bg-pill px-2 py-0.5 text-[11px] text-fg-2">{task.model}</span>
                    <span className="font-mono text-[11px] text-fg-3 tabular-nums">
                      {task.aspectRatio} · {task.cost}点
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {onReuseTask && (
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
                          className={`breathe-card relative flex flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border border-border text-xs ${aspect}`}
                        >
                          <Loader2 className="size-4.5 animate-spin text-accent" strokeWidth={2} />
                          <div className="font-medium text-fg">{stageLabel(task, elapsed)}</div>
                          <div className="text-[11px] text-fg-3 tabular-nums">
                            {formatElapsed(elapsed)} · {idx + 1}/{count}
                          </div>
                        </div>
                      ))
                    : task.results.map((r) => (
                        <div
                          key={r.id}
                          onClick={() => setPreview({ result: r, title: headline })}
                          className={`blur-in group relative cursor-pointer overflow-hidden rounded-2xl border border-border bg-card ${aspect}`}
                        >
                          {r.type === "video" ? (
                            <VideoTile url={r.url} posterUrl={r.posterUrl} durationMs={r.durationMs} label="生成视频" className="size-full" />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={r.url} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
                          )}

                          {/* 标星角标 */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void togglePick(r);
                            }}
                            title={r.picked ? "取消精选" : "加入精选（同步至资产中心）"}
                            aria-label={r.picked ? "取消精选" : "加入精选"}
                            className={`absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-full backdrop-blur-md transition-opacity ${
                              r.picked
                                ? "bg-black/52 text-[#f4c96b] opacity-100 ring-1 ring-white/15"
                                : "bg-black/34 text-white/80 opacity-0 group-hover:opacity-100 hover:bg-black/50 hover:text-white"
                            }`}
                          >
                            <Star className={`size-3.5 ${r.picked ? "fill-current" : ""}`} strokeWidth={1.85} />
                          </button>

                          {/* 悬停底部精修 / 下载 */}
                          <div
                            className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1.5 p-2.5 opacity-0 transition-opacity group-hover:opacity-100"
                            style={{ background: "linear-gradient(to top, rgba(0,0,0,0.78), transparent)" }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            {r.type === "image" && (
                              <Link
                                href={`/edit?src=result:${r.id}`}
                                className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/20 px-2.5 text-xs font-medium text-white backdrop-blur hover:bg-white/30"
                              >
                                <Wand2 className="size-3" strokeWidth={1.85} />
                                精修
                              </Link>
                            )}
                            <a
                              href={r.url}
                              download
                              className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/20 px-2.5 text-xs font-medium text-white backdrop-blur hover:bg-white/30"
                            >
                              <Download className="size-3" strokeWidth={1.85} />
                              导出
                            </a>
                          </div>
                        </div>
                      ))}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 高清看图弹窗 */}
      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={preview.title}
          onClick={() => setPreview(null)}
          className="fixed inset-0 z-50 grid place-items-center bg-black/85 p-6 backdrop-blur-xs"
        >
          <div className="relative flex max-h-[90dvh] max-w-[90vw] flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex w-full items-center justify-between gap-4 text-xs text-white">
              <span className="truncate font-medium">{preview.title}</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {preview.result.type === "image" && (
                  <Link
                    href={`/edit?src=result:${preview.result.id}`}
                    className="inline-flex h-7 items-center gap-1 rounded-full bg-white/15 px-3 text-white hover:bg-white/25"
                  >
                    <Wand2 className="size-3" />
                    精修
                  </Link>
                )}
                <a
                  href={preview.result.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-white/15 px-3 text-white hover:bg-white/25"
                >
                  <ExternalLink className="size-3" />
                  原图
                </a>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  aria-label="关闭预览"
                  className="grid size-7 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            {preview.result.type === "video" ? (
              <video src={preview.result.url} controls autoPlay className="max-h-[82dvh] max-w-[88vw] rounded-2xl" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview.result.url} alt={preview.title} className="max-h-[82dvh] max-w-[88vw] rounded-2xl object-contain" />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
