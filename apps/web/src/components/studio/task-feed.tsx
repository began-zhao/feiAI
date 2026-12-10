"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { EDIT_META } from "@feiai/core/edit-ops";
import type { ProductView, TaskView, TemplateView } from "@/lib/types";
import { Icon } from "../icon";
import { VideoTile } from "../video-tile";

const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", edit: "图片编辑", video: "商品视频" };
const toolTitle = (t: TaskView) => (t.edit ? `${TOOL_LABEL.edit} · ${EDIT_META[t.edit.op].label}` : (TOOL_LABEL[t.tool] ?? t.tool));
type Filter = "all" | "scene" | "white_bg" | "free" | "edit" | "video";

function relativeTime(iso: string, now: number): string {
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}

// 每 30 秒走一次的时钟。服务端和水合时没有时间（显示空），挂载后才显示「几分钟前」，避免两边算出来不一样
const listeners = new Set<() => void>();
let tick = 0;
let timer: ReturnType<typeof setInterval> | undefined;
function subscribe(fn: () => void) {
  listeners.add(fn);
  timer ??= setInterval(() => {
    tick = Date.now();
    listeners.forEach((l) => l());
  }, 30_000);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) {
      clearInterval(timer);
      timer = undefined;
      tick = 0; // 下次挂载时重新取当前时间

    }
  };
}

function RelativeTime({ iso }: { iso: string }) {
  const now = useSyncExternalStore(
    subscribe,
    () => tick || (tick = Date.now()),
    () => 0,
  );
  return <time dateTime={iso}>{now ? relativeTime(iso, now) : ""}</time>;
}

export function TaskFeed({
  tasks,
  products,
  templates,
}: {
  tasks: TaskView[];
  products: ProductView[];
  templates: TemplateView[];
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const templateById = useMemo(() => new Map(templates.map((t) => [t.id, t])), [templates]);
  const shown = filter === "all" ? tasks : tasks.filter((t) => t.tool === filter);

  return (
    <main className="flex min-w-0 flex-1 flex-col gap-6 px-7 py-5 max-sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-2 text-lg font-semibold">生成记录</h1>
        {(["all", "scene", "white_bg", "free", "edit", "video"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            aria-pressed={filter === f}
            className={`h-7 rounded-md px-2.5 text-xs transition-colors duration-150 ${
              filter === f ? "bg-selected text-fg" : "bg-chip text-fg-2 hover:text-fg"
            }`}
          >
            {f === "all" ? "全部" : TOOL_LABEL[f]}
          </button>
        ))}
      </div>

      {shown.length === 0 && (
        <div className="grid flex-1 place-items-center rounded-2xl border border-dashed border-border py-24 text-center">
          <div>
            <Icon name="image" size={24} className="mx-auto text-fg-3" />
            <p className="mt-3 text-[13px] text-fg-2">还没有生成记录</p>
            <p className="mt-1 text-xs text-fg-3">在左侧选好商品和场景，点「生成」</p>
          </div>
        </div>
      )}

      {shown.map((t) => (
        <TaskGroup
          key={t.id}
          task={t}
          product={t.productId ? productById.get(t.productId) : undefined}
          template={t.templateId ? templateById.get(t.templateId) : undefined}
        />
      ))}
    </main>
  );
}

function TaskGroup({ task, product, template }: { task: TaskView; product?: ProductView; template?: TemplateView }) {
  const running = task.status === "queued" || task.status === "running";
  const title = [template?.name ?? toolTitle(task), task.userPrompt].filter(Boolean).join(" · ");
  const aspect = task.aspectRatio.replace(":", " / ");

  if (task.status === "failed") {
    return (
      <article className="flex flex-wrap items-center gap-3.5 rounded-xl border border-danger-line bg-danger-soft px-4 py-3.5">
        <Icon name="alert" size={18} className="text-danger" />
        <div className="min-w-[200px] flex-1">
          <div className="text-[13px] font-medium">
            {title} — {task.errorLabel}
          </div>
          <div className="mt-0.5 text-xs text-fg-2">
            {task.error ? `${task.error}，` : ""}已退回 {task.cost} 点
          </div>
        </div>
        <span className="text-xs text-fg-3">
          <RelativeTime iso={task.createdAt} />
        </span>
      </article>
    );
  }

  const pending = running ? Math.max(0, task.count - task.results.length) : 0;

  return (
    <article>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span
          className={`size-[7px] rounded-full ${running ? "bg-accent shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_25%,transparent)]" : "bg-success"}`}
        />
        <span className="text-[13px] font-medium">{title}</span>
        <Chip>{task.model}</Chip>
        <Chip>{task.aspectRatio}</Chip>
        {task.duration && <Chip>{task.duration} 秒</Chip>}
        {product && <Chip>{product.sku}</Chip>}
        <span className="flex-1" />
        <span className="text-xs text-fg-3">
          {running ? (task.status === "queued" ? "排队中" : task.tool === "video" ? "生成中，视频一般要 1～5 分钟" : "生成中") : <RelativeTime iso={task.createdAt} />}
        </span>
      </div>
      <div className="grid grid-cols-4 gap-3 max-md:grid-cols-2">
        {task.results.map((r, i) => (
          <figure key={r.id} data-video-hover className="fade-in group relative overflow-hidden rounded-[10px] bg-card" style={{ aspectRatio: aspect }}>
            {r.type === "video" ? (
              <VideoTile url={r.url} posterUrl={r.posterUrl} durationMs={r.durationMs} label={`${title} 第 ${i + 1} 条`} className="size-full" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
              <img src={r.url} alt={`${title} 第 ${i + 1} 张`} className="size-full object-cover" />
            )}
            <div className="pointer-events-none absolute inset-0 flex items-end justify-end gap-1 bg-gradient-to-b from-transparent from-55% to-black/50 p-2.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
              {r.type === "image" && (
                <Link
                  href={`/edit?src=result:${r.id}`}
                  aria-label="编辑这张图"
                  title="编辑：消除、扩图、放大……"
                  className="pointer-events-auto grid size-[30px] place-items-center rounded-lg bg-black/60 text-white hover:bg-black/80"
                >
                  <Icon name="wand" size={14} />
                </Link>
              )}
              <a
                href={r.url}
                target="_blank"
                rel="noreferrer"
                aria-label="在新标签页打开"
                className="pointer-events-auto grid size-[30px] place-items-center rounded-lg bg-black/60 text-white hover:bg-black/80"
              >
                <Icon name="external" size={14} />
              </a>
              <a
                href={r.url}
                download
                aria-label="下载"
                className="pointer-events-auto grid size-[30px] place-items-center rounded-lg bg-black/60 text-white hover:bg-black/80"
              >
                <Icon name="download" size={14} />
              </a>
            </div>
          </figure>
        ))}
        {Array.from({ length: pending }, (_, i) => (
          <div
            key={`p${i}`}
            className="skeleton grid place-items-center rounded-[10px] text-xs text-fg-3"
            style={{ aspectRatio: aspect }}
          >
            {task.status === "queued" ? "排队中" : "生成中"}
          </div>
        ))}
      </div>
    </article>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex h-6 items-center rounded-md bg-chip px-2 text-[11.5px] text-fg-2">{children}</span>;
}
