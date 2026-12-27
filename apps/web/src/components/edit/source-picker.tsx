"use client";

import {
  Eraser,
  ImageIcon,
  Loader2,
  Maximize2,
  Package,
  Scissors,
  Search,
  Star,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter,useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLibrary } from "@/components/library/context";
import { ProductThumb } from "@/components/product-thumb";
import { toast } from "@/components/toast";
import { ErrorNote } from "@/components/ui";
import { api, apiForm, fileForm } from "@/lib/client";
import type { AssetView, EditOpName, ProductView } from "@/lib/types";

export interface RecentImage {
  id: string;
  url: string;
  width: number;
  height: number;
}

type SourceTab = "recent" | "products" | "starred";

/**
 * 图片精修入口（对齐定稿原型：影棚单焦点呼吸舞台 + 雕塑感玻璃投递台 + 内联三标签零跳出选图墙）：
 * - 上半区：克制影棚顶光（.hero-ambient）+ 雕塑感磨砂投递台（支持全屏拖入 & ⌘V / Ctrl+V 剪贴板直贴）
 * - 下半区：无边框三标签「最近生成 | 商品库 SKU | 精选资产」+ 折叠搜索，点击一步直达沉浸暗房
 * - 悬停卡片：轻浮现纯白「进入精修」+ 3 个高频快捷工具图标（消除 / 扩图 / 抠图），自动带入 ?op= 参数
 */
export function SourcePicker({ missing, recent }: { missing: boolean; recent: RecentImage[] }) {
  const router = useRouter();
  const method=useSearchParams().get("method");
  const suffix=method?"&method="+encodeURIComponent(method):"";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(missing ? "图片不存在，或当前账号无权限编辑" : null);

  const { editPicker } = useLibrary();
  const [resume] = useState(() => editPicker.current);
  const [tab, setTab] = useState<SourceTab>(resume?.tab ?? "recent");
  const [searchOpen, setSearchOpen] = useState(!!resume?.query);
  const [query, setQuery] = useState(resume?.query ?? "");

  // 按需懒加载商品库与精选资产（零路由跳出，复用现有 /api/products 与 /api/assets）
  const [products, setProducts] = useState<ProductView[] | null>(null);
  const [starred, setStarred] = useState<AssetView[] | null>(null);
  const [loadingTab, setLoadingTab] = useState<SourceTab | null>(null);

  const remember = useCallback(() => {
    editPicker.current = { tab, query, scroll: window.scrollY };
  }, [editPicker, tab, query]);

  useLayoutEffect(() => {
    if (!resume || editPicker.current !== resume) return;
    if ((tab === "products" && !products) || (tab === "starred" && !starred)) return;
    editPicker.current = null;
    const restore=()=>window.scrollTo({ top: resume.scroll, behavior: "instant" });
    restore();
    const observer=new ResizeObserver(restore);
    observer.observe(document.body);
    const stop=()=>observer.disconnect();
    const timer=setTimeout(stop,450);
    window.addEventListener("wheel",stop,{once:true});
    window.addEventListener("touchstart",stop,{once:true});
    return ()=>{stop();clearTimeout(timer);window.removeEventListener("wheel",stop);window.removeEventListener("touchstart",stop)};
  }, [editPicker, resume, tab, products, starred]);

  const upload = useCallback(
    async (file: File, via?: "paste" | "drop") => {
      if (!file.type.startsWith("image/")) {
        setError("请上传 PNG / JPG / WebP 格式的图片");
        return;
      }
      if (file.size > 10 * 1024 * 1024) {
        setError("图片不能超过 10MB");
        return;
      }
      setBusy(true);
      setError(null);
      if (via === "paste") toast.success("已读取剪贴板图片，正在进入精修暗房…");
      const res = await apiForm<{ id: string }>("/api/uploads", fileForm("file", file));
      setBusy(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      remember();
      router.push(`/edit?src=upload:${res.data.id}`+suffix);
    },
    [router, remember,suffix],
  );

  // 全局 Ctrl+V / ⌘V 粘贴剪贴板图片直入暗房
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable]")) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void upload(file, "paste");
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [upload]);

  // 切换 Tab 时按需拉取商品库 / 精选资产
  useEffect(() => {
    let alive = true;
    if (tab === "products" && products === null) {
      setLoadingTab("products");
      void api<{ products: ProductView[] }>("/api/products").then((res) => {
        if (!alive) return;
        setLoadingTab(null);
        if (res.ok) setProducts(res.data.products.filter((p) => !p.archived && (p.originalUrl || p.cutoutUrl)));
        else setProducts([]);
      });
    } else if (tab === "starred" && starred === null) {
      setLoadingTab("starred");
      void api<{ items: AssetView[] }>("/api/assets?picked=1&media=image").then((res) => {
        if (!alive) return;
        setLoadingTab(null);
        if (res.ok) setStarred(res.data.items.filter((a) => a.type === "image"));
        else setStarred([]);
      });
    }
    return () => {
      alive = false;
    };
  }, [tab, products, starred]);

  const q = query.trim().toLowerCase();

  const filteredProducts = useMemo(() => {
    const list = products ?? [];
    if (!q) return list;
    return list.filter((p) => `${p.name} ${p.sku} ${p.category ?? ""}`.toLowerCase().includes(q));
  }, [products, q]);

  const filteredStarred = useMemo(() => {
    const list = starred ?? [];
    if (!q) return list;
    return list.filter((a) => `${a.productName ?? ""} ${a.sku ?? ""} ${a.templateName ?? ""}`.toLowerCase().includes(q));
  }, [starred, q]);

  const activeCountText =
    tab === "recent"
      ? `${recent.length} 张近期图片`
      : tab === "products"
        ? products === null
          ? "加载中…"
          : `${filteredProducts.length} 款商品`
        : starred === null
          ? "加载中…"
          : `${filteredStarred.length} 张精选`;

  const openHref = (src: string, op?: EditOpName) => (op ? `/edit?src=${encodeURIComponent(src)}&op=${op}` : `/edit?src=${encodeURIComponent(src)}`)+suffix;

  const renderHoverBar = (src: string) => (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/82 via-black/35 to-transparent px-2 pt-7 pb-2 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-within:opacity-100">
      <span className="@max-[160px]:sr-only inline-flex h-6.5 shrink-0 items-center rounded-full bg-[#f5f6f8] px-2.5 text-[11px] font-semibold whitespace-nowrap text-[#0b0c0e] shadow-xs">
        精修
      </span>
      <div
        className="pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto ml-auto flex shrink-0 items-center gap-1"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {(
          [
            ["erase", "直接智能消除", Eraser],
            ["outpaint", "直接无损扩图", Maximize2],
            ["cutout", "直接本机抠图", Scissors],
          ] as const
        ).map(([opId, title, OpIcon]) => (
          <button
            key={opId}
            type="button"
            title={title}
            aria-label={title}
            onClick={() => router.push(openHref(src, opId))}
            className="grid size-6.5 place-items-center rounded-full bg-white/15 text-white backdrop-blur-xs transition-colors hover:bg-white/30"
          >
            <OpIcon className="size-3" strokeWidth={2} />
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <main
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files[0];
        if (f) void upload(f, "drop");
      }}
      className="studio-discover relative flex min-h-full min-w-0 flex-1 flex-col overflow-x-clip pt-3 pb-20"
    >
      <div className="studio-light" aria-hidden="true" />

      {/* 全屏拖拽落点磨砂遮罩 */}
      {dragging && (
        <div
          className="pointer-events-none fixed inset-0 z-50 grid place-items-center p-6 backdrop-blur-md"
          style={{ background: "var(--backdrop)" }}
        >
          <div className="glass fade-in rounded-3xl border-2 border-dashed border-cta-bg px-10 py-8 text-center">
            <div className="text-base font-semibold text-fg">松手即刻进入精修暗房</div>
            <p className="mt-1.5 text-xs text-fg-3">支持 PNG / JPG / WebP，单张不超过 10MB</p>
          </div>
        </div>
      )}

      {/* 上半区：影棚单焦点玻璃投递台（零虚线表单框、零冗余侧边卡片） */}
      <section className="studio-hero fade-in relative z-10 flex flex-col items-center px-5 text-center md:px-10">
        <h1 className="hero-title font-semibold tracking-tight text-fg">拖入图片，即刻进入精修暗房</h1>

        <div
          role="button"
          tabIndex={0}
          data-dragging={dragging ? "true" : undefined}
          onClick={() => !busy && fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !busy) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`dock-surface pressable group flex h-[72px] w-full max-w-[560px] cursor-pointer items-center justify-between gap-3 rounded-full bg-[var(--dock)]! pr-5 pl-[15px] text-left backdrop-blur-md ${
            busy ? "pointer-events-none opacity-65" : ""
          }`}
        >
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-cta-bg text-cta-fg shadow-xs transition-transform duration-200 ease-[var(--ease-out-soft)] group-hover:scale-105">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" strokeWidth={2.1} />}
            </span>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-medium text-fg">
                {busy ? "正在上传并准备精修暗房…" : "点击上传、拖入任意位置，或直接粘贴"}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-fg-3">支持 PNG / JPG / WebP · 单张 10MB 以内</div>
            </div>
          </div>

          <kbd className="hidden h-7 shrink-0 items-center rounded-full border border-border bg-pill px-2.5 font-mono text-[11px] text-fg-2 sm:inline-flex">
            Ctrl+V
          </kbd>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            aria-label="选择本地图片进入精修"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
        </div>

        {error && (
          <div className="mt-4 w-full max-w-[660px] text-left">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </section>

      {/* 下半区：全宽内联三标签选图墙（零页面跳出、一步直达暗房） */}
      <section className="relative z-10 flex-1 space-y-4 px-4 md:px-10"
        onClickCapture={(e) => {
          if ((e.target as Element).closest("a") && !e.metaKey && !e.ctrlKey && !e.shiftKey) remember();
        }}>
        <div className="relative flex h-9 items-center justify-between gap-2">
          <div className="no-scrollbar flex items-center gap-6 overflow-x-auto whitespace-nowrap">
            {(
              [
                ["recent", "最近生成"],
                ["products", "商品库 SKU"],
                ["starred", "精选资产"],
              ] as const
            ).map(([id, label]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { if (!active) { setTab(id); setQuery(""); setSearchOpen(false); } }}
                  className={`relative h-9 text-sm font-medium transition-colors ${
                    active ? "font-semibold text-fg" : "text-fg-3 hover:text-fg-2"
                  }`}
                >
                  {label}
                  {active && <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-fg" />}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="hidden text-fg-3 tabular-nums sm:inline">{activeCountText}</span>
            {tab !== "recent" && (
              <div className="flex items-center">
                {searchOpen && (
                  <div className="relative mr-1 flex items-center max-sm:absolute max-sm:inset-y-0 max-sm:right-8 max-sm:left-0 max-sm:bg-bg">
                    <input
                      ref={searchInputRef}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      onBlur={() => !query.trim() && setSearchOpen(false)}
                      placeholder={tab === "products" ? "搜商品或 SKU…" : "搜精选资产…"}
                      className="surface-input h-8 w-44 max-sm:w-full rounded-xl border border-transparent focus:border-border-strong bg-pill pr-7 pl-3 text-xs text-fg outline-none placeholder:text-fg-3"
                    />
                    {query && (
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setQuery("")}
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
                  title="搜索图片"
                  aria-label="搜索图片"
                  className={`grid size-8 place-items-center rounded-full transition-colors ${
                    searchOpen || query ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                  }`}
                >
                  <Search className="size-4" strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 内容展示：最近生成/精选资产采用自然比例瀑布流，商品库 SKU 保持哑光方台 */}
        {loadingTab === tab ? (
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skeleton aspect-[4/5] rounded-2xl" />
            ))}
          </div>
        ) : tab === "recent" ? (
          recent.length === 0 ? (
            <EmptyHint icon={ImageIcon} title="暂无最近生成的图片" desc="拖入一张本地图片，或切到「商品库 SKU」挑选商品图开始精修。" />
          ) : (
            <ul className="columns-2 gap-3.5 sm:columns-3 md:columns-4 lg:columns-5">
              {recent.map((r) => {
                const src = `result:${r.id}`;
                const ratio = r.width > 0 && r.height > 0 ? Math.min(1.65, Math.max(0.62, r.width / r.height)) : 1;
                return (
                  <li key={r.id} className="mb-3.5 break-inside-avoid">
                    <Link
                      href={openHref(src)}
                      aria-label="进入精修"
                      style={{ aspectRatio: String(ratio) }}
                      className="surface-media @container group studio-stage relative block w-full overflow-hidden rounded-2xl"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={r.url}
                        alt=""
                        loading="lazy"
                        className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.028]"
                      />
                      {renderHoverBar(src)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )
        ) : tab === "products" ? (
          filteredProducts.length === 0 ? (
            <EmptyHint
              icon={Package}
              title={q ? "没有匹配的商品 SKU" : "商品库里暂无带图商品"}
              desc={q ? "换个品名或 SKU 关键词试试。" : "先在商品库上传商品原图后，即可在这里一键挑图精修。"}
            />
          ) : (
            <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {filteredProducts.map((p) => {
                const src = `product:${p.id}:${p.cutoutUrl ? "cutout" : "original"}`;
                return (
                  <li key={p.id}>
                    <Link href={openHref(src)} className="group block text-left">
                      <div className={`surface-media @container relative aspect-square overflow-hidden rounded-2xl ${p.cutoutUrl ? "studio-stage p-5" : "[&_img]:object-cover"}`}>
                        <ProductThumb
                          product={p}
                          checker={false}
                          className="size-full transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.03]"
                        />
                        {renderHoverBar(src)}
                      </div>
                      <div className="px-0.5 pt-2">
                        <div className="truncate text-xs font-medium text-fg">{p.name}</div>
                        <div className="truncate font-mono text-[11px] text-fg-3">{p.sku}</div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )
        ) : filteredStarred.length === 0 ? (
          <EmptyHint
            icon={Star}
            title={q ? "没有匹配的精选资产" : "还没有标星的精选图片"}
            desc={q ? "换个关键词试试。" : "在资产中心或精修台点击 ★ 标星的图片会集中出现在这里，方便快速复用。"}
          />
        ) : (
          <ul className="columns-2 gap-3.5 sm:columns-3 md:columns-4 lg:columns-5">
            {filteredStarred.map((a) => {
              const src = `result:${a.id}`;
              const ratio = a.width && a.height ? Math.min(1.65, Math.max(0.62, a.width / a.height)) : 1;
              return (
                <li key={a.id} className="mb-3.5 break-inside-avoid">
                  <Link
                    href={openHref(src)}
                    style={{ aspectRatio: String(ratio) }}
                    className="surface-media @container group studio-stage relative block w-full overflow-hidden rounded-2xl"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={a.url}
                      alt=""
                      loading="lazy"
                      className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out-soft)] group-hover:scale-[1.028]"
                    />
                    <span className="pointer-events-none absolute top-2.5 right-2.5 grid size-6 place-items-center rounded-full bg-black/58 text-[#f4c96b] opacity-0 backdrop-blur-xs transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <Star className="size-3 fill-current" />
                    </span>
                    {renderHoverBar(src)}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}

function EmptyHint({
  icon: EmptyIcon,
  title,
  desc,
}: {
  icon: typeof ImageIcon;
  title: string;
  desc: string;
}) {
  return (
    <div className="grid place-items-center gap-2.5 rounded-3xl border border-dashed border-border-strong py-20 text-center">
      <div className="grid size-11 place-items-center rounded-2xl bg-pill text-fg-3">
        <EmptyIcon className="size-5" strokeWidth={1.75} />
      </div>
      <div className="text-sm font-medium text-fg">{title}</div>
      <p className="max-w-sm text-xs text-fg-3">{desc}</p>
    </div>
  );
}
