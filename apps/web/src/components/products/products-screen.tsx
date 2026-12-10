"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { ProductStatsView, ProductView } from "@/lib/types";
import { Icon } from "../icon";
import { ProductThumb } from "../product-thumb";
import { btnSmall, inputCls } from "../ui";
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

/** 商品卡片右下角的状态 */
export function productBadge(p: ProductView): { label: string; tone: "accent" | "success" | "danger" | "muted" } {
  if (!p.originalUrl) return { label: "缺商品图", tone: "accent" };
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
  muted: "bg-chip text-fg-2",
};

const busy = (p: ProductView) => p.cutoutStatus === "pending" || p.cutoutStatus === "running";

/** 商品库页面。 */
export function ProductsScreen({ query, initialItems, initialNext, stats, cutoutEnabled }: ProductsData) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [next, setNext] = useState(initialNext);
  // 页面数据刷新后（新建、导入、抠图完成后 router.refresh()）用新的第一页替换列表
  const [shown, setShown] = useState(initialItems);
  if (shown !== initialItems) {
    setShown(initialItems);
    setItems(initialItems);
    setNext(initialNext);
  }
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState(query.q);
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  const apply = (patch: Partial<ProductsQuery>) => {
    const q = toQuery({ ...query, ...patch });
    router.replace(q ? `/products?${q}` : "/products");
  };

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

  // 正在抠图的商品每 3 秒刷新一次状态；全部处理完后刷新一下页面上的统计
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

  // 抠图失败的 + 有原图但从没抠过的
  const missingCutouts = stats.cutoutFailed + stats.cutoutMissing;
  async function fillCutouts() {
    const res = await api<{ queued: number }>("/api/products/cutout", { body: {} });
    setNotice(res.ok ? `已加入抠图队列：${res.data.queued} 个商品` : res.error);
    if (res.ok) router.refresh();
  }

  const filters: { value: ProductFilter; label: string; count: number; show: boolean }[] = [
    { value: "all", label: "全部", count: stats.active, show: true },
    { value: "no_image", label: "缺商品图", count: stats.noImage, show: true },
    { value: "cutout_failed", label: "抠图失败", count: stats.cutoutFailed, show: cutoutEnabled || stats.cutoutFailed > 0 },
    { value: "archived", label: "已归档", count: stats.archived, show: true },
  ];
  const filtered = !!(query.q || query.category || query.filter !== "all");
  const editingProduct = items.find((p) => p.id === editing) ?? null;

  return (
    <main className="min-w-0 flex-1 px-7 py-6 pb-24 max-sm:px-4">
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1 max-sm:basis-full">
          <h1 className="text-[22px] font-semibold tracking-tight">商品库</h1>
          <p className="mt-1 text-[13px] text-fg-3">
            {stats.active} 个商品
            {stats.noImage ? ` · ${stats.noImage} 个缺商品图` : ""}
            {stats.cutoutActive ? ` · ${stats.cutoutActive} 个正在抠图` : ""}
            {cutoutEnabled ? "" : " · 自动抠图未开启"}
          </p>
        </div>
        <ImportProductsButton cutoutEnabled={cutoutEnabled} />
        <NewProductButton cutoutEnabled={cutoutEnabled} />
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <div role="radiogroup" aria-label="状态" className="flex gap-1 rounded-[10px] border border-border bg-card p-[3px]">
          {filters
            .filter((f) => f.show)
            .map((f) => (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={query.filter === f.value}
                onClick={() => apply({ filter: f.value })}
                className={`h-[28px] rounded-[7px] px-3 text-xs whitespace-nowrap transition-colors ${
                  query.filter === f.value ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"
                }`}
              >
                {f.label}{" "}
                <span className="text-fg-3">{f.count}</span>
              </button>
            ))}
        </div>
        {stats.categories.length > 0 && (
          <select
            aria-label="类目"
            value={query.category}
            onChange={(e) => apply({ category: e.target.value })}
            className="h-9 max-w-44 rounded-[10px] border border-border bg-card px-2.5 text-xs outline-none focus:border-accent"
          >
            <option value="">全部类目</option>
            {stats.categories.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}（{c.count}）
              </option>
            ))}
            {query.category && !stats.categories.some((c) => c.name === query.category) && <option value={query.category}>{query.category}</option>}
          </select>
        )}
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            apply({ q: search });
          }}
          className="relative w-64 max-sm:w-full"
        >
          <Icon name="search" size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onBlur={() => search !== query.q && apply({ q: search })}
            placeholder="SKU、商品名或卖点，回车搜索"
            aria-label="搜索商品"
            className={`${inputCls} h-9 pl-8 text-xs`}
          />
        </form>
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              apply({ q: "", category: "", filter: "all" });
            }}
            className="h-9 px-2 text-xs text-fg-3 hover:text-fg"
          >
            清除筛选
          </button>
        )}
        <span className="flex-1" />
        {cutoutEnabled && missingCutouts > 0 && query.filter !== "archived" && (
          <button
            type="button"
            onClick={fillCutouts}
            className={btnSmall}
            title={`给 ${missingCutouts} 个还没有透明图的商品抠图（${stats.cutoutFailed ? `${stats.cutoutFailed} 个之前失败，` : ""}已有透明图的不受影响）`}
          >
            <Icon name="refresh" size={13} />
            补齐透明图（{missingCutouts}）
          </button>
        )}
      </div>

      {notice && (
        <p role="status" className="mb-4 rounded-lg border border-line bg-card px-3 py-2 text-xs text-fg-2">
          {notice}
        </p>
      )}

      {items.length === 0 ? (
        <div className="grid place-items-center rounded-2xl border border-dashed border-border py-24 text-[13px] text-fg-2">
          {filtered ? "没有符合条件的商品" : "还没有商品，点右上角「新建商品」或「批量导入」"}
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-4 max-sm:grid-cols-2 max-sm:gap-3">
          {items.map((p) => {
            const badge = productBadge(p);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setEditing(p.id)}
                  aria-label={`编辑 ${p.sku} ${p.name}`}
                  className="block w-full rounded-xl border border-line bg-card p-1.5 text-left transition-colors duration-150 hover:border-border"
                >
                  <span className="relative block">
                    <ProductThumb product={p} className={`aspect-square w-full rounded-[10px] ${p.archived ? "opacity-60" : ""}`} />
                    {busy(p) && (
                      <span className="absolute inset-0 grid place-items-center rounded-[10px] bg-black/25">
                        <span className="size-6 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      </span>
                    )}
                  </span>
                  <span className="block px-1 pt-2.5 pb-1">
                    <span className="block truncate text-[13px] font-medium">{p.name}</span>
                    <span className="mt-1.5 flex items-center gap-1.5">
                      <span className="truncate text-[11.5px] text-fg-3">{p.sku}</span>
                      <span className="flex-1" />
                      <span className={`inline-flex h-[22px] shrink-0 items-center rounded-md px-1.5 text-[11px] ${TONE[badge.tone]}`}>
                        {p.archived ? "已归档" : badge.label}
                      </span>
                    </span>
                    {p.sellingPoints.length > 0 && <span className="mt-2 block truncate text-[11.5px] text-fg-2">{p.sellingPoints.join(" · ")}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div ref={sentinel} />
      {loading && <p className="py-6 text-center text-xs text-fg-3">加载中…</p>}

      <ProductEditor
        product={editingProduct}
        cutoutEnabled={cutoutEnabled}
        onClose={() => setEditing(null)}
        onChanged={onChanged}
      />
    </main>
  );
}
