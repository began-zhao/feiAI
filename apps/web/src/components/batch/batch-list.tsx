"use client";

import { ChevronRight, GitBranch, Layers, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { BatchSummaryView } from "@/lib/types";

type BatchFilter = "all" | "active" | "matrix" | "workflow";

const FILTERS: { id: BatchFilter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "active", label: "进行中" },
  { id: "matrix", label: "模板矩阵" },
  { id: "workflow", label: "画布工作流" },
];

/** 批量生产：批次列表（V3 极简全宽轻顶栏 + 轻量过滤胶囊 + 纯白主 CTA） */
export function BatchList({ batches: list }: { batches: BatchSummaryView[] }) {
  const [filter, setFilter] = useState<BatchFilter>("all");
  const [query, setQuery] = useState("");

  const activeCount = useMemo(() => list.filter((b) => b.active > 0).length, [list]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((b) => {
      if (filter === "active" && b.active === 0) return false;
      if (filter === "matrix" && b.kind !== "matrix") return false;
      if (filter === "workflow" && b.kind !== "workflow") return false;
      if (q && !`${b.name} ${b.summary}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [list, filter, query]);

  return (
    <main className="flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      <header className="sticky top-0 z-20 bg-bg/92 px-6 pt-5 pb-3 backdrop-blur-md md:px-10">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-sm font-semibold text-fg">批量生产</h1>
            <span className="text-xs text-fg-3 tabular-nums">{list.length}</span>
            <span className="hidden text-xs text-fg-3 md:inline">· 多 SKU × 多风格模板或画布工作流矩阵出图</span>
          </div>
          <Link
            href="/batch/new"
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
          >
            <Plus className="size-3.5" strokeWidth={2.2} />
            新建批次
          </Link>
        </div>

        {list.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {FILTERS.map((f) => {
                const on = filter === f.id;
                const badge = f.id === "active" && activeCount > 0 ? activeCount : null;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
                      on ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
                    }`}
                  >
                    {f.label}
                    {badge !== null && <span className="text-[11px] text-accent-text tabular-nums">{badge}</span>}
                  </button>
                );
              })}
            </div>

            <label className="relative block w-56 max-sm:w-full">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3" strokeWidth={1.75} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                type="search"
                placeholder="搜索批次名称…"
                aria-label="搜索批次"
                className="h-7.5 w-full rounded-full border border-border bg-pill pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 focus:border-border-strong"
              />
            </label>
          </div>
        )}
      </header>

      <div className="flex-1 px-6 pt-3 md:px-10">
        {list.length === 0 ? (
          <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
            <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
              <Layers className="size-5" strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-fg">还没有批量任务</div>
              <p className="text-xs text-fg-3">选择多个商品与风格模板（或画布工作流），一次批量生成整套电商主图。</p>
            </div>
            <Link
              href="/batch/new"
              className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              <Plus className="size-3.5" strokeWidth={2.2} />
              创建第一个批次
            </Link>
          </div>
        ) : filtered.length === 0 ? (
          <div className="grid place-items-center gap-2 rounded-3xl border border-dashed border-border py-20 text-center text-xs text-fg-3">
            <span>当前筛选下没有匹配的批次</span>
            <button
              type="button"
              onClick={() => {
                setFilter("all");
                setQuery("");
              }}
              className="text-fg underline-offset-2 hover:underline"
            >
              查看全部批次
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {filtered.map((b) => {
              const done = b.succeeded + b.failed;
              const pct = b.cells ? Math.round((Math.min(done, b.cells) / b.cells) * 100) : 0;
              return (
                <li key={b.id}>
                  <Link
                    href={`/batch/${b.id}`}
                    className="group flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-border bg-panel px-5 py-4 transition-colors duration-150 hover:border-border-strong hover:bg-hover"
                  >
                    <div className="min-w-[220px] flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-fg">{b.name}</span>
                        <span className="inline-flex h-5 items-center gap-1 rounded-full bg-pill px-2 text-[11px] text-fg-2">
                          {b.kind === "workflow" ? (
                            <>
                              <GitBranch className="size-3" strokeWidth={1.8} />
                              工作流
                            </>
                          ) : (
                            <>
                              <Layers className="size-3" strokeWidth={1.8} />
                              模板矩阵
                            </>
                          )}
                        </span>
                        {b.active > 0 ? (
                          <span className="inline-flex h-5 items-center gap-1 rounded-full bg-accent-soft px-2 text-[11px] font-medium text-accent-text">
                            <span className="size-1.5 rounded-full bg-accent" />
                            生成中
                          </span>
                        ) : b.failed > 0 ? (
                          <span className="inline-flex h-5 items-center rounded-full bg-danger-soft px-2 text-[11px] font-medium text-danger">
                            {b.failed} 格待重跑
                          </span>
                        ) : (
                          <span className="inline-flex h-5 items-center rounded-full bg-pill px-2 text-[11px] text-fg-3">已完成</span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-fg-3">
                        {b.summary} · {new Date(b.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                      </div>
                    </div>

                    <div className="w-44 max-sm:w-full">
                      <div className="mb-1.5 flex text-xs text-fg-2">
                        <span className="flex-1 tabular-nums">
                          {Math.min(done, b.cells)}/{b.cells} 格
                        </span>
                        {b.failed > 0 ? (
                          <span className="text-danger tabular-nums">{b.failed} 失败</span>
                        ) : (
                          <span className="text-fg-3 tabular-nums">{pct}%</span>
                        )}
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-pill">
                        <div className="h-full rounded-full bg-cta-bg transition-[width]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>

                    <div className="w-16 text-right text-xs text-fg-3 tabular-nums">
                      <div className="text-sm font-semibold text-fg">{b.picked}</div>
                      <div>已精选</div>
                    </div>
                    <div className="w-16 text-right text-xs text-fg-3 tabular-nums">
                      <div className="text-sm font-semibold text-fg">{b.credits}</div>
                      <div>消耗点</div>
                    </div>
                    <ChevronRight className="size-4 text-fg-3 transition-transform group-hover:translate-x-0.5 group-hover:text-fg max-sm:hidden" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
