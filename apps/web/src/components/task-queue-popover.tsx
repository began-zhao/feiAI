"use client";

import {taskLabel as editLabel} from "@/components/edit/process";
import * as Popover from "@radix-ui/react-popover";
import { ArrowUpRight, CheckCircle2, Clock, ListTodo, Loader2, RefreshCw, XCircle } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { TaskView } from "@/lib/types";

const TOOL_LABEL: Record<string, string> = {
  scene: "场景图",
  white_bg: "白底图",
  free: "自由生成",
  edit: "图片精修",
  video: "商品视频",
};

const ACTIVE_STATES = new Set(["queued", "running", "blocked"]);

function taskLabel(t: TaskView): string {
  if (t.provider === "film") return t.model;
  if(t.soundRole)return "AI "+t.soundRole;
  if(t.provider.startsWith("speech-"))return "AI 配音";
  if(t.provider==="local"&&t.tool==="video")return t.model;
  if (t.edit) return `${TOOL_LABEL.edit} · ${editLabel(t)}`;
  return TOOL_LABEL[t.tool] ?? t.tool;
}

function relativeTime(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins} 分钟前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} 小时前`;
  return new Date(iso).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

function taskHref(t: TaskView): string {
  if (t.batchId) return `/batch/${t.batchId}`;
  if (t.canvasId) return `/canvas/${t.canvasId}`;
  return "/assets";
}

function taskSourceTag(t: TaskView): string {
  if (t.provider === "film") return "成片合成";
  if (t.batchId) return "批量";
  if (t.canvasId) return "画布";
  return t.soundRole?"音频创作":t.provider==="local"&&t.tool==="video"?"媒体处理":"工作台";
}

export function TaskQueuePopover() {
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    const res = await api<{ tasks: TaskView[] }>("/api/tasks?all=1");
    if (res.ok) {
      setTasks(res.data.tasks.slice(0, 12));
      setLoaded(true);
    }
    if (manual) setRefreshing(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeCount = tasks.filter((t) => ACTIVE_STATES.has(t.status)).length;

  useEffect(() => {
    if (!open && activeCount === 0) return;
    if (open) void load();
    const timer = window.setInterval(() => void load(), activeCount > 0 ? 3000 : 12000);
    return () => window.clearInterval(timer);
  }, [open, activeCount, load]);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label="实时任务队列"
          title={activeCount ? `任务队列 · 生成中 ${activeCount}` : "任务队列 · 空闲"}
          className={`relative inline-flex h-8 shrink-0 items-center justify-center gap-2 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors max-[900px]:w-8 max-[900px]:px-0 ${
            activeCount > 0
              ? "border-accent/35 bg-accent-soft text-fg"
              : "border-transparent bg-pill text-fg-2 hover:bg-hover hover:text-fg"
          }`}
        >
          <ListTodo className="size-4 min-[900px]:hidden" aria-hidden />
          <span
            className={`size-1.5 shrink-0 rounded-full max-[900px]:absolute max-[900px]:top-1 max-[900px]:right-1 ${
              activeCount > 0 ? "animate-pulse bg-accent" : "bg-success"
            }`}
          />
          <span className="max-[900px]:hidden">
            {activeCount > 0 ? `生成中 ${activeCount}` : "任务队列 · 空闲"}
          </span>
        </button>
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="fade-in z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[380px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-border-strong bg-panel text-xs text-fg shadow-float outline-none"
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3 whitespace-nowrap">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-fg">实时任务进度</span>
              {activeCount > 0 && (
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-medium text-accent-text tabular-nums">
                  {activeCount} 进行中
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void load(true)}
                title="刷新进度"
                aria-label="刷新进度"
                className="grid size-7 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-hover hover:text-fg"
              >
                <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} strokeWidth={1.8} />
              </button>
              <Link
                href="/tasks"
                onClick={() => setOpen(false)}
                className="inline-flex h-7 items-center gap-0.5 rounded-lg px-2 font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
                <span>全部明细</span>
                <ArrowUpRight className="size-3" />
              </Link>
            </div>
          </div>

          <div className="thin-scroll min-h-0 max-h-[366px] divide-y divide-line overflow-y-auto overscroll-contain">
            {!loaded ? (
              <div className="flex items-center justify-center gap-2 py-10 text-fg-3">
                <Loader2 className="size-3.5 animate-spin" />
                <span>读取近期任务…</span>
              </div>
            ) : tasks.length === 0 ? (
              <div className="py-10 text-center text-fg-3">
                <Clock className="mx-auto mb-2 size-5 opacity-60" strokeWidth={1.6} />
                <div>暂无任务记录</div>
              </div>
            ) : (
              tasks.map((t) => {
                const thumb = t.results[0]?.posterUrl ?? t.results[0]?.url ?? null;
                const isRunning = ACTIVE_STATES.has(t.status);
                const isFailed = t.status === "failed";
                return (
                  <Link
                    key={t.id}
                    href={taskHref(t)}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-hover"
                  >
                    <div className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border border-border bg-card">
                      {thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumb} alt="" className="absolute inset-0 size-full object-cover" />
                      ) : isRunning ? (
                        <Loader2 className="size-4 animate-spin text-accent" />
                      ) : isFailed ? (
                        <XCircle className="size-4 text-danger" />
                      ) : (
                        <CheckCircle2 className="size-4 text-success" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-fg" title={taskLabel(t)}>{taskLabel(t)}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-fg-3">
                        <span className="shrink-0 rounded bg-pill px-1.5 py-px text-[10px] whitespace-nowrap text-fg-2">{taskSourceTag(t)}</span>
                        <span className="min-w-0 truncate" title={t.userPrompt || t.model}>{t.userPrompt || t.model}</span>
                      </div>
                    </div>

                    <div className="flex w-14 shrink-0 flex-col items-end gap-0.5 whitespace-nowrap">
                      {isRunning ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-medium text-accent-text">
                          生成中
                        </span>
                      ) : isFailed ? (
                        <span className="text-[11px] font-medium text-danger">失败</span>
                      ) : (
                        <span className="text-[11px] font-medium text-success-text">已完成</span>
                      )}
                      <span className="text-[10.5px] text-fg-3 tabular-nums">{relativeTime(t.createdAt)}</span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
