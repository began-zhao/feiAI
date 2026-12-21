"use client";

import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, LayoutGrid, List, Loader2, Package, RefreshCw, Search, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { ProductStatsView, ProductView } from "@/lib/types";
import { ProductThumb } from "../product-thumb";
import { toast } from "../toast";
import { NewProductButton } from "./new-product";
import { ProductEditor } from "./product-editor";
import { ImportProductsButton } from "./product-import";

export type ProductFilter = "all" | "no_image" | "cutout_failed" | "archived";

export interface ProductsQuery {
  q: string;
  category: string;
  filter: ProductFilter;
}

export interface ProductsData {
  query: ProductsQuery;
  initialItems: ProductView[];
  initialNext: string | null;
  stats: ProductStatsView;
  cutoutEnabled: boolean;
}

function toQuery(q: ProductsQuery, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  if (q.q.trim()) p.set("q", q.q.trim());
  if (q.category) p.set("category", q.category);
  if (q.filter !== "all") p.set("filter", q.filter);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

/** 商品卡片状态标识 */
export function productBadge(p: ProductView): { label: string; tone: "accent" | "success" | "danger" | "muted" } {
  if (!p.originalUrl) return { label: "缺主图", tone: "accent" };
  if (p.cutoutStatus === "pending") return { label: "排队抠图", tone: "muted" };
  if (p.cutoutStatus === "running") return { label: "抠图中", tone: "muted" };
  if (p.cutoutStatus === "failed") return { label: "抠图失败", tone: "danger" };
  if (p.cutoutUrl) return { label: "透明图", tone: "success" };
  return { label: "原图", tone: "muted" };
}

const TONE = {
  accent: "bg-accent-soft text-accent-text",
  success: "bg-success-soft text-success-text",
  danger: "bg-danger-soft text-danger",
  muted: "bg-pill text-fg-2",
};

const busy = (p: ProductView) => p.cutoutStatus === "pending" || p.cutoutStatus === "running";
const VIEW_KEY = "feiai-products-view";

/** 商品库页面（全宽无边框双行顶栏 + 展台画廊 / 高密清单 + 右侧 SKU 抽屉） */
export function ProductsScreen({ query: initialQuery, initialItems, initialNext, stats, cutoutEnabled }: ProductsData) {
  const router = useRouter();
  const [query, setQuery] = useState<ProductsQuery>(initialQuery);
  const [items, setItems] = useState(initialItems);
  const [next, setNext] = useState(initialNext);
  const [shown, setShown] = useState(initialItems);
  if (shown !== initialItems) {
    setShown(initialItems);
    if (toQuery(query) === toQuery(initialQuery)) {
      setItems(initialItems);
      setNext(initialNext);
    }
  }

  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(Boolean(initialQuery.q));
  const [search, setSearch] = useState(initialQuery.q);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [editing, setEditing] = useState<string | null>(null);
  const [catOpen, setCatOpen] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fetchSeq = useRef(0);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === "grid" || saved === "list") setViewMode(saved);
    } catch {
      // ignore
    }
  }, []);

  const switchView = (m: "grid" | "list") => {
    setViewMode(m);
    try {
      localStorage.setItem(VIEW_KEY, m);
    } catch {
      // ignore
    }
  };

  const apply = useCallback(
    async (patch: Partial<ProductsQuery>) => {
      const nextQuery: ProductsQuery = { ...query, ...patch };
      setQuery(nextQuery);
      const qs = toQuery(nextQuery);
      try {
        window.history.replaceState(null, "", qs ? `/products?${qs}` : "/products");
      } catch {
        // ignore
      }
      const seq = ++fetchSeq.current;
      setFetching(true);
      const res = await api<{ products: ProductView[]; next: string | null }>(`/api/products${qs ? `?${qs}` : ""}`);
      if (seq !== fetchSeq.current) return;
      setFetching(false);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setItems(res.data.products);
      setNext(res.data.next);
    },
    [query],
  );

  const loadMore = useCallback(async () => {
    if (!next || loading) return;
    setLoading(true);
    const res = await api<{ products: ProductView[]; next: string | null }>(`/api/products?${toQuery(query, { cursor: next })}`);
    setLoading(false);
    if (!res.ok) return;
    setItems((list) => [...list, ...res.data.products.filter((p) => !list.some((x) => x.id === p.id))]);
    setNext(res.data.next);
  }, [next, loading, query]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next) return;
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && void loadMore(), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, next]);

  // 正在抠图的商品每 3 秒静默轮询刷新状态
  const pendingIds = items.filter(busy).map((p) => p.id);
  const pendingKey = pendingIds.join(",");
  useEffect(() => {
    if (!pendingKey) return;
    let stop = false;
    const timer = setInterval(async () => {
      const res = await api<{ products: ProductView[] }>(`/api/products?ids=${pendingKey}`);
      if (stop || !res.ok) return;
      const fresh = new Map(res.data.products.map((p) => [p.id, p]));
      setItems((list) => list.map((p) => fresh.get(p.id) ?? p));
      if (res.data.products.every((p) => !busy(p))) router.refresh();
    }, 3000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [pendingKey, router]);

  function onChanged(p: ProductView) {
    setItems((list) => {
      const leaves = (query.filter === "archived") !== p.archived;
      return leaves ? list.filter((x) => x.id !== p.id) : list.map((x) => (x.id === p.id ? p : x));
    });
    router.refresh();
  }

  const missingCutouts = stats.cutoutFailed + stats.cutoutMissing;
  async function fillCutouts() {
    const res = await api<{ queued: number }>("/api/products/cutout", { body: {} });
    if (res.ok) {
      toast.success(`已将 ${res.data.queued} 个商品加入后台自动抠图队列`);
      router.refresh();
    } else {
      toast.error(res.error);
    }
  }

  const filters: { value: ProductFilter; label: string; count: number; show: boolean }[] = [
    { value: "all", label: "全部商品", count: stats.active, show: true },
    { value: "no_image", label: "缺商品图", count: stats.noImage, show: stats.noImage > 0 || query.filter === "no_image" },
    { value: "cutout_failed", label: "抠图失败", count: stats.cutoutFailed, show: stats.cutoutFailed > 0 || query.filter === "cutout_failed" },
    { value: "archived", label: "已归档", count: stats.archived, show: true },
  ];
  const filtered = Boolean(query.q || query.category || query.filter !== "all");
  const editingProduct = items.find((p) => p.id === editing) ?? null;

  return (
    <main className="relative flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      {/* 紧致轻盈无边框双行顶栏 */}
      <header className="sticky top-0 z-20 bg-bg/92 px-6 pt-3.5 pb-2.5 backdrop-blur-md md:px-10">
        {/* Row 1：标题 + 总数 + 静默抠图进度胶囊 + 批量导入 / 新建商品 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex items-center gap-3">
            <div className="flex items-baseline gap-2">
              <h1 className="text-sm font-semibold text-fg">商品库</h1>
              <span className="text-xs text-fg-3 tabular-nums">{stats.active}</span>
            </div>
            {stats.cutoutActive > 0 && (
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-pill px-2.5 text-[11px] text-fg-2">
                <Loader2 className="size-3 animate-spin text-accent" />
                <span>后台自动抠图中 ({stats.cutoutActive})</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            {cutoutEnabled && missingCutouts > 0 && query.filter !== "archived" && (
              <button
                type="button"
                onClick={fillCutouts}
                title={`给 ${missingCutouts} 个未完成抠图的商品补齐透明底图`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
                <RefreshCw className="size-3.5" strokeWidth={1.75} />
                <span className="max-sm:hidden">补齐透明图 ({missingCutouts})</span>
              </button>
            )}
            <ImportProductsButton cutoutEnabled={cutoutEnabled} />
            <NewProductButton cutoutEnabled={cutoutEnabled} />
          </div>
        </div>

        {/* Row 2：状态与类目胶囊 + 右侧折叠搜索 & 展台画廊/高密清单切换 */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto whitespace-nowrap">
            {filters
              .filter((f) => f.show)
              .map((f) => {
                const active = query.filter === f.value;
                return (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => void apply({ filter: f.value })}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 font-medium transition-colors ${
                      active ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                    }`}
                  >
                    <span>{f.label}</span>
                    <span className="text-[11px] text-fg-3 tabular-nums">{f.count}</span>
                  </button>
                );
              })}

            {stats.categories.length > 0 && (
              <>
                <span className="mx-1 h-3.5 w-px bg-line" />
                <Popover.Root open={catOpen} onOpenChange={setCatOpen}>
                  <Popover.Trigger asChild>
                    <button
                      type="button"
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-3 font-medium transition-colors ${
                        query.category ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                      }`}
                    >
                      <span>{query.category || "全部类目"}</span>
                      <ChevronDown className="size-3 opacity-60" />
                    </button>
                  </Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content
                      side="bottom"
                      align="start"
                      sideOffset={8}
                      className="glass fade-in z-40 max-h-72 w-48 overflow-y-auto rounded-2xl p-1.5 text-xs text-fg"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          void apply({ category: "" });
                          setCatOpen(false);
                        }}
                        className={`flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-left transition-colors hover:bg-hover ${
                          !query.category ? "bg-pill-active font-semibold text-fg" : "text-fg-2"
                        }`}
                      >
                        <span>全部类目</span>
                        <span className="text-[11px] text-fg-3 tabular-nums">{stats.active}</span>
                      </button>
                      {stats.categories.map((c) => (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => {
                            void apply({ category: c.name });
                            setCatOpen(false);
                          }}
                          className={`flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-left transition-colors hover:bg-hover ${
                            query.category === c.name ? "bg-pill-active font-semibold text-fg" : "text-fg-2"
                          }`}
                        >
                          <span className="truncate">{c.name}</span>
                          <span className="text-[11px] text-fg-3 tabular-nums">{c.count}</span>
                        </button>
                      ))}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </>
            )}

            {filtered && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setSearchOpen(false);
                  void apply({ q: "", category: "", filter: "all" });
                }}
                className="ml-1 h-7 rounded-full px-2.5 text-fg-3 transition-colors hover:text-fg"
              >
                重置
              </button>
            )}
          </div>

          <div className="flex items-center gap-1">
            {fetching && <span className="mr-1.5 text-[11px] text-fg-3">更新中…</span>}
            <form
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                void apply({ q: search });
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
                      if (search !== query.q) void apply({ q: search });
                      if (!search.trim()) setSearchOpen(false);
                    }}
                    placeholder="搜 SKU、品名或卖点…"
                    aria-label="搜索商品"
                    className="surface-input h-8 w-44 rounded-full border border-border-strong bg-pill pr-7 pl-3 text-xs text-fg outline-none placeholder:text-fg-3 sm:w-52"
                  />
                  {search && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSearch("");
                        void apply({ q: "" });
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
                title="搜索商品"
                aria-label="搜索商品"
                className={`grid size-8 place-items-center rounded-full transition-colors ${
                  searchOpen || query.q ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                <Search className="size-4" strokeWidth={1.75} />
              </button>
            </form>

            <button
              type="button"
              onClick={() => switchView("grid")}
              title="展台画廊"
              aria-label="展台画廊"
              className={`grid size-8 place-items-center rounded-full transition-colors ${
                viewMode === "grid" ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
              }`}
            >
              <LayoutGrid className="size-4" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => switchView("list")}
              title="高密清单"
              aria-label="高密清单"
              className={`grid size-8 place-items-center rounded-full transition-colors ${
                viewMode === "list" ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
              }`}
            >
              <List className="size-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      {/* 全宽展台画廊 / 高密清单内容区 */}
      <div className="flex-1 px-6 pt-3 md:px-10">
        {items.length === 0 ? (
          <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
            <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
              <Package className="size-5" strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-fg">{filtered ? "没有符合条件的商品" : "商品库还是空的"}</div>
              <p className="text-xs text-fg-3">
                {filtered ? "换个关键词或重置筛选试试。" : "点击右上角「新建商品」或「批量导入」建立你的 SKU 档案库。"}
              </p>
            </div>
          </div>
        ) : viewMode === "grid" ? (
          <ul className="grid grid-cols-2 gap-5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {items.map((p) => {
              const badge = productBadge(p);
              const showOriginal = p.originalUrl && !p.cutoutUrl;
              // 正常状态（透明图 / 原图）静默不打扰；仅异常/进行中/已归档显示轻量提醒角标
              const showBadge = p.archived || !p.originalUrl || p.cutoutStatus === "failed" || busy(p);
              return (
                <li key={p.id} className="group">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setEditing(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setEditing(p.id);
                      }
                    }}
                    aria-label={`查看并编辑 ${p.sku} ${p.name}`}
                    className="cursor-pointer text-left outline-none"
                  >
                    <div
                      className={`surface-media relative aspect-square w-full overflow-hidden rounded-2xl ${
                        showOriginal ? "[&_img]:object-cover" : "studio-stage p-5"
                      }`}
                    >
                      <ProductThumb
                        product={p}
                        checker={false}
                        className={`size-full transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.03] ${
                          p.archived ? "opacity-55" : ""
                        }`}
                      />
                      {busy(p) && (
                        <span className="absolute inset-0 grid place-items-center bg-black/30 backdrop-blur-xs">
                          <Loader2 className="size-6 animate-spin text-white" />
                        </span>
                      )}

                      {showBadge && (
                        <span
                          className={`absolute top-2.5 right-2.5 inline-flex h-5.5 items-center rounded-full px-2 text-[10.5px] font-medium backdrop-blur-xs ${
                            TONE[p.archived ? "muted" : badge.tone]
                          }`}
                        >
                          {p.archived ? "已归档" : badge.label}
                        </span>
                      )}

                      {/* 悬停快速直达创作（携带当前商品 ID） */}
                      {!p.archived && (
                        <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex items-center justify-end gap-1.5 opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                          <Link
                            href={`/studio?productId=${p.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full bg-cta-bg px-3 text-[11px] font-semibold text-cta-fg shadow-sm transition-opacity hover:opacity-90"
                          >
                            <Sparkles className="size-3" strokeWidth={2} />
                            <span>去出图</span>
                          </Link>
                        </div>
                      )}
                    </div>

                    <div className="px-0.5 pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-medium text-fg">{p.name}</span>
                        <span className="shrink-0 font-mono text-[11px] text-fg-3">{p.sku}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[11.5px] text-fg-3">
                        {p.sellingPoints.length > 0 ? p.sellingPoints.join(" · ") : (p.category ?? "未填写核心卖点")}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          /* 高密清单视图：面向大批量 SKU 检索与核对 */
          <div className="overflow-x-auto rounded-2xl border border-border bg-panel">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium text-fg-3">
                  <th className="py-2.5 pr-3 pl-4">商品</th>
                  <th className="px-3 py-2.5">SKU</th>
                  <th className="px-3 py-2.5">类目</th>
                  <th className="px-3 py-2.5">核心卖点</th>
                  <th className="px-3 py-2.5">底图状态</th>
                  <th className="py-2.5 pr-4 pl-3 text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {items.map((p) => {
                  const badge = productBadge(p);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setEditing(p.id)}
                      className="group cursor-pointer transition-colors hover:bg-hover"
                    >
                      <td className="py-2.5 pr-3 pl-4">
                        <div className="flex items-center gap-3">
                          <div className="studio-stage size-10 shrink-0 overflow-hidden rounded-xl border border-line p-1">
                            <ProductThumb product={p} checker={false} className="size-full" />
                          </div>
                          <span className="max-w-[240px] truncate font-medium text-fg">{p.name}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11.5px] text-fg-2">{p.sku}</td>
                      <td className="px-3 py-2.5 text-fg-2">{p.category ?? "—"}</td>
                      <td className="max-w-[260px] px-3 py-2.5">
                        <div className="truncate text-fg-3">{p.sellingPoints.length ? p.sellingPoints.join(" · ") : "—"}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-flex h-5.5 items-center rounded-full px-2 text-[11px] font-medium ${TONE[p.archived ? "muted" : badge.tone]}`}>
                          {p.archived ? "已归档" : badge.label}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 pl-3 text-right" onClick={(e) => e.stopPropagation()}>
                        {!p.archived ? (
                          <Link
                            href={`/studio?productId=${p.id}`}
                            className="inline-flex h-7 items-center gap-1 rounded-full bg-cta-bg px-3 text-[11.5px] font-semibold text-cta-fg opacity-0 transition-opacity hover:opacity-90 group-hover:opacity-100 focus-visible:opacity-100"
                          >
                            <Sparkles className="size-3" strokeWidth={2} />
                            <span>去出图</span>
                          </Link>
                        ) : (
                          <span className="text-[11px] text-fg-3">点击恢复</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div ref={sentinel} className="h-1" />
        {loading && <p className="py-6 text-center text-xs text-fg-3">正在加载更多商品…</p>}
      </div>

      <ProductEditor product={editingProduct} cutoutEnabled={cutoutEnabled} onClose={() => setEditing(null)} onChanged={onChanged} />
    </main>
  );
}
