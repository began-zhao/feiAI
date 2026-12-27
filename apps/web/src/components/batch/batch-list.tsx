"use client";

import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronRight, Layers, Play, Plus, Search, SlidersHorizontal, Star } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import type { BatchSummaryView } from "@/lib/types";
import { VideoTile } from "../video-tile";
import "./batch-list.css";

type BatchFilter = "all" | "active" | "failed";

const FILTERS: { id: BatchFilter; label: string }[] = [
  { id: "all", label: "全部批次" },
  { id: "active", label: "进行中" },
  { id: "failed", label: "有异常" },
];

const kinds = { all: "全部方式", matrix: "模板矩阵", workflow: "画布工作流" };

export function BatchList({ batches }: { batches: BatchSummaryView[] }) {
  const [list, setList] = useState(batches);
  const [kind, setKind] = useState<keyof typeof kinds>("all");
  useEffect(() => setList(batches), [batches]);
  const running = list.some((b) => b.active > 0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const res = await api<{ batches: BatchSummaryView[] }>("/api/batches");
      if (res.ok) setList(res.data.batches);
    }, 4000);
    return () => clearInterval(timer);
  }, [running]);
  const [filter, setFilter] = useState<BatchFilter>("all");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const saved = sessionStorage.getItem("fei:batch-list");
    if (!saved) return;
    sessionStorage.removeItem("fei:batch-list");
    const back = JSON.parse(saved);
    setFilter(back.filter);
    setKind(back.kind);
    setQuery(back.query);
    requestAnimationFrame(() => window.scrollTo({ top: back.scroll, behavior: "instant" }));
  }, []);

  function rememberList(e: React.MouseEvent) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    sessionStorage.setItem("fei:batch-list", JSON.stringify({ filter, kind, query, scroll: window.scrollY }));
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return list.filter((b) => {
      if (filter !== "all" && !b[filter]) return false;
      if (kind !== "all" && b.kind !== kind) return false;
      if (q && !`${b.name} ${b.summary}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [list, filter, query, kind]);

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const periods = filtered.map((b) => {
    const date = new Date(b.createdAt);
    if (date.toDateString() === today.toDateString()) return "今天";
    if (date.toDateString() === yesterday.toDateString()) return "昨天";
    return date.toLocaleDateString("zh-CN", { year: "numeric", month: "long" });
  });
  const grouped = filtered.length >= 8 && periods[0] !== periods[periods.length - 1];

  return (
    <main className="mx-auto flex min-h-full w-full max-w-[1400px] min-w-0 flex-1 flex-col bg-bg pb-20">
      <header className="px-6 pt-7 pb-2 md:px-10">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold tracking-tight">批量生产</h1>
          <Link href="/batch/new" className="lib-btn primary rounded-full! px-4!">
            <Plus />
            新建批次
          </Link>
        </div>
        {list.length > 0 && (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
            <div className="flex gap-6 text-[13px]">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className="relative h-8 text-fg-3 hover:text-fg aria-pressed:font-semibold aria-pressed:text-fg aria-pressed:after:absolute aria-pressed:after:inset-x-0 aria-pressed:after:-bottom-2 aria-pressed:after:h-0.5 aria-pressed:after:bg-fg"
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <label className="relative block">
                <Search className="absolute top-2 left-3 size-4 text-fg-3" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索批次"
                  aria-label="搜索批次"
                  className="h-8 w-44 max-w-[41vw] rounded-full border border-line bg-pill pr-3 pl-9 text-xs outline-none focus:border-border-strong"
                />
              </label>
              <Popover.Root>
                <Popover.Trigger className="lib-btn rounded-full!" aria-label="按生产方式筛选">
                  <SlidersHorizontal />
                  {kind === "all" ? "筛选" : kinds[kind]}
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content align="end" sideOffset={6} className="z-50 w-40 rounded-2xl border border-line bg-panel p-1.5 shadow-xl">
                    {(Object.keys(kinds) as (keyof typeof kinds)[]).map((k) => (
                      <Popover.Close
                        key={k}
                        onClick={() => setKind(k)}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs hover:bg-hover"
                      >
                        {kinds[k]}
                        {kind === k && <Check className="size-4" />}
                      </Popover.Close>
                    ))}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </div>
          </div>
        )}
      </header>

      <div className="flex-1 px-6 md:px-10">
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
                setKind("all");
                setQuery("");
              }}
              className="text-fg underline-offset-2 hover:underline"
            >
              查看全部批次
            </button>
          </div>
        ) : (
          <ul className="batch-rows">
            {filtered.map((b, index) => {
              const pct = b.cells ? Math.min(100, Math.round(((b.succeeded + b.failed) / b.cells) * 100)) : 0;
              const date = new Date(b.createdAt);
              const recent = periods[index] === "今天" || periods[index] === "昨天";
              const time = recent
                ? date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
                : date.toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
              return (
                <li key={b.id}>
                  {grouped && periods[index] !== periods[index - 1] && (
                    <h2 className="pt-5 pb-1 text-xs font-medium text-fg-3">{periods[index]}</h2>
                  )}
                  <div className="relative">
                    <Link
                      href={`/batch/${b.id}`}
                      onClick={rememberList}
                      className="batch-row rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2"
                    >
                      <div className="batch-name">
                        <h3 className="truncate text-[15px] leading-5 font-semibold" title={b.name}>
                          {b.name}
                        </h3>
                        <p className="mt-2 truncate text-xs text-fg-3" title={b.summary}>
                          {b.products} 个商品 · {b.works != null && `${b.works} 项作品 · `}
                          {kinds[b.kind]}
                        </p>
                      </div>
                      <div className="batch-film" aria-hidden>
                        {b.covers.map((cover, i) => (
                          <div className="batch-frame" key={cover.videoUrl ?? cover.url ?? i}>
                            {cover.videoUrl ? (
                              <VideoTile
                                url={cover.videoUrl}
                                posterUrl={cover.url}
                                durationMs={null}
                                label={b.name}
                                className="size-full [&>span>span]:size-6 [&_svg]:size-3"
                              />
                            ) : (
                              <>
                                {cover.url && <img src={cover.url} alt="" loading="lazy" />}
                                {cover.video && (
                                  <Play
                                    className="absolute inset-0 m-auto size-6 rounded-full bg-black/45 p-1.5 text-white"
                                    fill="currentColor"
                                  />
                                )}
                              </>
                            )}
                            {b.works > i + 1 && <span className="batch-extra">+{b.works - i - 1}</span>}
                          </div>
                        ))}
                        {!b.covers.length && (
                          <div className="batch-frame grid place-items-center text-fg-3">
                            <Layers className="size-5" />
                          </div>
                        )}
                      </div>
                      <div className="batch-status text-xs tabular-nums text-fg-2">
                        {b.active > 0 ? (
                          <div className="w-full max-w-28 text-right text-[11px]">
                            生成中 {pct}%
                            <div className="mt-1 h-1 overflow-hidden rounded-full bg-pill">
                              <div className="h-full rounded-full bg-fg-2" style={{ width: pct + "%" }} />
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <Star className={b.picked ? "size-3.5 fill-[#e5b34b] text-[#e5b34b]" : "size-3.5 text-fg-3"} />
                            已精选 {b.picked}
                          </span>
                        )}
                        {b.failed > 0 ? (
                          <span className="h-4" />
                        ) : (
                          <time className="text-[11px] leading-4 text-fg-3" dateTime={b.createdAt} title={date.toLocaleString("zh-CN")}>
                            {recent && !grouped ? periods[index] + " " : ""}
                            {time}
                          </time>
                        )}
                        <ChevronRight className="batch-next size-4 text-fg-3" />
                      </div>
                    </Link>
                    {b.failed > 0 && (
                      <Link
                        onClick={rememberList}
                        href={`/batch/${b.id}?filter=failed`}
                        aria-label={`查看 ${b.failed} 项异常`}
                        className="batch-error"
                      >
                        {b.failed} 项异常
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
