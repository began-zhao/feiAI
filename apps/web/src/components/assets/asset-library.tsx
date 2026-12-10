"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { AssetView, ExportPresetView } from "@/lib/types";
import { ExportDialog, type ExportChoice } from "../export-dialog";
import { Icon } from "../icon";
import { btnPrimary, btnSecondary, inputCls } from "../ui";
import { VideoTile, formatDuration } from "../video-tile";

export interface AssetFilters {
  scope: "mine" | "team";
  tool: "" | "scene" | "white_bg" | "free" | "edit" | "video";
  q: string;
  picked: boolean;
}

const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", edit: "图片编辑", video: "商品视频" };
const MAX_EXPORT = 500;

function toQuery(f: AssetFilters, cursor?: string | null, api = false) {
  const q = new URLSearchParams();
  if (api) q.set("media", "all");
  if (f.scope !== "mine") q.set("scope", f.scope);
  if (f.tool) q.set("tool", f.tool);
  if (f.q.trim()) q.set("q", f.q.trim());
  if (f.picked) q.set("picked", "1");
  if (cursor) q.set("cursor", cursor);
  return q.toString();
}

const title = (a: AssetView) => a.templateName ?? TOOL_LABEL[a.tool] ?? a.tool;

export function AssetLibrary({
  filters,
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
  const [items, setItems] = useState(initialItems);
  const [next, setNext] = useState(initialNext);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [search, setSearch] = useState(filters.q);
  const sentinel = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);

  const applyFilters = (patch: Partial<AssetFilters>) => {
    const q = toQuery({ ...filters, ...patch });
    router.replace(q ? `/assets?${q}` : "/assets");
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

  // ---- 选择：点选框切换，Shift 点击连选；已经在选择状态时点图片也是切换 ----
  function toggleAt(i: number, shift: boolean) {
    const id = items[i]!.id;
    setSelected((prev) => {
      const s = new Set(prev);
      if (shift && anchor !== null) {
        const [a, b] = anchor < i ? [anchor, i] : [i, anchor];
        for (let k = a; k <= b; k++) s.add(items[k]!.id);
      } else if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
    setAnchor(i);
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

  const selecting = selected.size > 0;
  const selectedIds = items.filter((a) => selected.has(a.id)).map((a) => a.id);
  const exportVideos = exportIds ? items.filter((a) => a.type === "video" && exportIds.includes(a.id)).length : 0;
  const tooMany = selectedIds.length > MAX_EXPORT;
  const filtered = filters.tool || filters.q || filters.picked;

  return (
    <main className="min-w-0 flex-1 px-7 py-6 pb-24 max-sm:px-4">
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">作品库</h1>
          <p className="mt-1 text-[13px] text-fg-3">
            {filters.scope === "team" ? "团队所有成员生成的图片和视频" : "你生成的所有图片和视频"}，可以按 SKU 找图，导出各平台尺寸。
          </p>
        </div>
      </div>

      {/* 筛选 */}
      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <div role="radiogroup" aria-label="范围" className="grid grid-cols-2 gap-1 rounded-[10px] border border-border bg-card p-[3px]">
          {(
            [
              ["mine", "我的"],
              ["team", "团队"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={filters.scope === v}
              onClick={() => applyFilters({ scope: v })}
              className={`h-[28px] rounded-[7px] px-3 text-xs transition-colors ${
                filters.scope === v ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          aria-label="类型"
          value={filters.tool}
          onChange={(e) => applyFilters({ tool: e.target.value as AssetFilters["tool"] })}
          className="h-9 rounded-[10px] border border-border bg-card px-2.5 text-xs outline-none focus:border-accent"
        >
          <option value="">全部类型</option>
          <option value="white_bg">白底图</option>
          <option value="scene">场景图</option>
          <option value="free">自由生成</option>
          <option value="edit">图片编辑</option>
          <option value="video">商品视频</option>
        </select>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            applyFilters({ q: search });
          }}
          className="relative w-60 max-sm:w-full"
        >
          <Icon name="search" size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onBlur={() => search !== filters.q && applyFilters({ q: search })}
            placeholder="SKU 或商品名，回车搜索"
            aria-label="搜索 SKU 或商品名"
            className={`${inputCls} h-9 pl-8 text-xs`}
          />
        </form>
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[10px] border border-border px-3 text-xs text-fg-2 hover:text-fg">
          <input
            type="checkbox"
            checked={filters.picked}
            onChange={(e) => applyFilters({ picked: e.target.checked })}
            className="accent-[var(--accent)]"
          />
          只看批量审核选中的
        </label>
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              applyFilters({ tool: "", q: "", picked: false });
            }}
            className="h-9 px-2 text-xs text-fg-3 hover:text-fg"
          >
            清除筛选
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border py-24 text-center text-[13px] text-fg-2">
          <Icon name="image" size={22} className="text-fg-3" />
          {filtered ? (
            "没有符合条件的作品"
          ) : (
            <span>
              还没有作品，去<Link href="/studio" className="text-accent-text underline-offset-2 hover:underline">工作台</Link>
              或<Link href="/batch/new" className="text-accent-text underline-offset-2 hover:underline">批量生产</Link>生成第一张
            </span>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
          {items.map((a, i) => {
            const on = selected.has(a.id);
            return (
              <li key={a.id} data-video-hover className="group relative">
                <button
                  type="button"
                  onClick={(e) => (selecting || e.shiftKey ? toggleAt(i, e.shiftKey) : setViewing(i))}
                  aria-label={`${a.sku ?? "未关联商品"} ${title(a)}${selecting ? (on ? "，已选择" : "，未选择") : "，查看大图"}`}
                  className={`checker block aspect-square w-full overflow-hidden rounded-xl transition-shadow ${
                    on ? "ring-2 ring-accent ring-offset-2 ring-offset-bg" : ""
                  }`}
                >
                  {a.type === "video" ? (
                    <VideoTile
                      url={a.url}
                      posterUrl={a.posterUrl}
                      durationMs={a.durationMs}
                      label=""
                      fit="contain"
                      className={`size-full transition-transform duration-200 ${on ? "scale-[0.94]" : ""}`}
                    />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
                    <img src={a.url} alt="" loading="lazy" className={`size-full object-contain transition-transform duration-200 ${on ? "scale-[0.94]" : ""}`} />
                  )}
                </button>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  aria-label={on ? "取消选择" : "选择"}
                  onClick={(e) => toggleAt(i, e.shiftKey)}
                  className={`absolute top-2 left-2 grid size-6 place-items-center rounded-md border transition-opacity ${
                    on
                      ? "border-accent bg-accent text-accent-fg opacity-100"
                      : `border-white/70 bg-black/30 text-transparent ${selecting ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`
                  }`}
                >
                  <Icon name="check" size={13} strokeWidth={2.8} />
                </button>
                {a.picked && (
                  <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/55 px-1.5 py-0.5 text-[10.5px] text-white">已选</span>
                )}
                <div className="px-0.5 pt-2">
                  <div className="truncate text-[12.5px]">
                    {a.sku ?? <span className="text-fg-3">未关联商品</span>}
                    <span className="text-fg-3"> · {title(a)}</span>
                  </div>
                  <div className="truncate text-[11px] text-fg-3">
                    {filters.scope === "team" && <>{a.mine ? "我" : a.userName} · </>}
                    {new Date(a.createdAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}
                    {a.batchId && " · 批量"}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div ref={sentinel} className="h-1" />
      {loading && <p className="py-6 text-center text-xs text-fg-3">加载中…</p>}
      {!next && items.length > 0 && <p className="py-8 text-center text-xs text-fg-3">共 {items.length} 个，已经到底了</p>}

      {/* 选择操作栏 */}
      {selecting && (
        <div className="fade-in fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-panel px-4 py-2.5 shadow-float">
            <span className="mr-2 text-[13px]">
              已选 <span className="font-semibold tabular-nums">{selected.size}</span> 个
            </span>
            {tooMany && <span className="text-xs text-danger">一次最多导出 {MAX_EXPORT} 个</span>}
            <button type="button" onClick={() => setSelected(new Set(items.map((a) => a.id)))} className={`${btnSecondary} h-8 px-3 text-xs`}>
              全选已加载的 {items.length} 个
            </button>
            <button type="button" onClick={() => setSelected(new Set())} className={`${btnSecondary} h-8 px-3 text-xs`}>
              取消选择
            </button>
            <button type="button" disabled={tooMany} onClick={() => setExportIds(selectedIds)} className={`${btnPrimary} h-8 px-3 text-xs`}>
              <Icon name="download" size={14} />
              导出
            </button>
          </div>
        </div>
      )}

      {viewing !== null && items[viewing] && (
        <Lightbox
          asset={items[viewing]}
          position={`${viewing + 1} / ${items.length}${next ? "+" : ""}`}
          onClose={() => setViewing(null)}
          onMove={(d) => {
            const n = viewing + d;
            if (n >= 0 && n < items.length) setViewing(n);
            if (n >= items.length - 3) void loadMore();
          }}
          onExport={() => setExportIds([items[viewing]!.id])}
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
  onExport,
}: {
  asset: AssetView;
  position: string;
  onClose: () => void;
  onMove: (d: number) => void;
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
      aria-label={`${asset.sku ?? ""} ${title(asset)}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
        else if (e.key === "ArrowLeft") onMove(-1);
        else if (e.key === "ArrowRight") onMove(1);
        else return;
        e.preventDefault();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center gap-6 bg-black/85 p-6 outline-none max-lg:flex-col max-lg:gap-3"
    >
      <button type="button" onClick={() => onMove(-1)} aria-label="上一张" className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 max-lg:hidden">
        <Icon name="chevronLeft" />
      </button>
      <div className="checker flex max-h-[calc(100dvh-48px)] min-w-0 items-center overflow-hidden rounded-xl max-lg:max-h-[60dvh]">
        {asset.type === "video" ? (
          <video
            key={asset.id}
            src={asset.url}
            poster={asset.posterUrl ?? undefined}
            controls
            autoPlay
            loop
            playsInline
            className="block max-h-[calc(100dvh-48px)] max-w-[min(1000px,calc(100vw-420px))] bg-black max-lg:max-h-[60dvh] max-lg:max-w-full"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
          <img src={asset.url} alt="" className="block max-h-[calc(100dvh-48px)] max-w-[min(1000px,calc(100vw-420px))] object-contain max-lg:max-h-[60dvh] max-lg:max-w-full" />
        )}
      </div>
      <aside className="w-64 shrink-0 text-[12.5px] text-white/85 max-lg:w-full max-lg:max-w-md">
        <div className="text-[15px] font-semibold text-white">{asset.sku ?? "未关联商品"}</div>
        <div className="mt-0.5 text-white/60">{asset.productName ?? "—"}</div>
        <dl className="mt-4 grid grid-cols-[56px_1fr] gap-y-1.5">
          <dt className="text-white/50">类型</dt>
          <dd>{TOOL_LABEL[asset.tool] ?? asset.tool}</dd>
          <dt className="text-white/50">模板</dt>
          <dd>{asset.templateName ?? "—"}</dd>
          <dt className="text-white/50">模型</dt>
          <dd className="truncate">{asset.model}</dd>
          <dt className="text-white/50">尺寸</dt>
          <dd className="tabular-nums">{asset.width && asset.height ? `${asset.width}×${asset.height}` : "—"}</dd>
          {asset.type === "video" && (
            <>
              <dt className="text-white/50">时长</dt>
              <dd className="tabular-nums">{formatDuration(asset.durationMs) || "—"}</dd>
            </>
          )}
          <dt className="text-white/50">作者</dt>
          <dd>{asset.mine ? "我" : asset.userName}</dd>
          <dt className="text-white/50">时间</dt>
          <dd>{new Date(asset.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}</dd>
        </dl>
        <div className="mt-5 flex flex-wrap gap-2">
          <a
            href={asset.url}
            download={`${asset.sku ?? (asset.type === "video" ? "video" : "image")}-${title(asset)}.${ext}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-xs text-white hover:bg-white/25"
          >
            <Icon name="download" size={14} />
            {asset.type === "video" ? "下载视频" : "原图"}
          </a>
          {asset.type !== "video" && (
            <Link href={`/edit?src=result:${asset.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-xs text-white hover:bg-white/25">
              <Icon name="wand" size={14} />
              编辑
            </Link>
          )}
          {asset.type !== "video" && (
            <button type="button" onClick={onExport} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-fg hover:opacity-90">
              导出平台尺寸
            </button>
          )}
          {asset.batchId && asset.mine && (
            <Link href={`/batch/${asset.batchId}`} className="inline-flex h-8 items-center rounded-lg bg-white/15 px-3 text-xs text-white hover:bg-white/25">
              所在批次
            </Link>
          )}
        </div>
        <p className="mt-5 text-[11px] text-white/40">
          {position} · ← → 切换 · Esc 关闭
        </p>
      </aside>
      <button type="button" onClick={() => onMove(1)} aria-label="下一张" className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20 max-lg:hidden">
        <Icon name="chevronRight" />
      </button>
      <button type="button" onClick={onClose} aria-label="关闭" className="absolute top-4 right-4 grid size-9 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
        <Icon name="close" />
      </button>
    </div>
  );
}
