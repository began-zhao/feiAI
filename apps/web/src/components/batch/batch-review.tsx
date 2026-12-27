"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import * as Popover from "@radix-ui/react-popover";
import * as Dialog from "@radix-ui/react-dialog";
import { Lightbox } from "../assets/lightbox";
import { Modal } from "../library/parts";
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  ListFilter,
  Info,
  Keyboard,
  MessageSquare,
  SlidersHorizontal,
  X,
  Play,
  Download,
  Eye,
  RefreshCw,
  Sparkles,
  Star,
  Wand2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { AssetView, BatchDetailView, CellView, ColumnView, ExportPresetView, ResultView } from "@/lib/types";
import { ExportDialog } from "../export-dialog";
import { ProductThumb } from "../product-thumb";
import { toast } from "../toast";
import { ErrorNote } from "../ui";
import { VideoTile } from "../video-tile";

type Pos = { row: number; col: number; slot: number };
/** 一格里可以操作的图：最新任务的结果 + 更早任务里保留下来的已选图。 */
type Slot = ResultView & { old: boolean };
const filters = { all: "全部商品", missing: "未精选的商品", unpicked: "未精选的风格组合", failed: "仅看生成失败" };
type ReviewFilter = keyof typeof filters;
type Selection = Pos & { item: Slot };
const sizes = { 紧凑: 0.78, 标准: 1, 宽松: 1.32 };
type Density = keyof typeof sizes;

const cellKey = (productId: string, columnId: string) => `${productId}|${columnId}`;

function slotsOf(cell: CellView | undefined): Slot[] {
  if (!cell) return [];
  const fresh = cell.task?.status === "succeeded" ? cell.task.results.map((r) => ({ ...r, old: false })) : [];
  return [...fresh, ...cell.kept.map((r) => ({ ...r, old: true }))];
}

function isActive(cell: CellView | undefined) {
  const s = cell?.task?.status;
  return s === "blocked" || s === "queued" || s === "running";
}

/** 每列按自己的比例和张数决定缩略图大小（工作流的各个输出可以不一样）。 */
function thumbSize(col: ColumnView, density: Density) {
  const [w, h] = col.ratio.split(":").map(Number) as [number, number];
  const height = Math.round((col.count >= 4 ? 90 : col.count >= 2 ? 116 : 144) * sizes[density]);
  return { thumbW: Math.round((height * w) / h), thumbH: height };
}

export function BatchReview({ initial, presets }: { initial: BatchDetailView; presets: ExportPresetView[] }) {
  const router = useRouter();
  const [editBack,setEditBack]=useState("");
  useEffect(()=>{const url=sessionStorage.getItem("feiai.batch.back."+initial.id);if(url?.startsWith("/edit?"))setEditBack(url)},[initial.id]);
  const [originCanvas,setOriginCanvas]=useState("");
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get("canvas");
    if(id&&/^[\da-f-]{36}$/i.test(id))setOriginCanvas(id);
  },[]);
  const [batch, setBatch] = useState(initial);
  const [trayOpen, setTrayOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [trayPos, setTrayPos] = useState<Pos | null>(null);
  const [matrixPos, setMatrixPos] = useState<Pos>({ row: 0, col: 0, slot: 0 });
  const pos = trayPos ?? matrixPos;
  const setPos = trayPos ? setTrayPos : setMatrixPos;
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [retained, setRetained] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [density, setDensity] = useState<Density>("标准");
  const [info, setInfo] = useState(false);
  const grid = useRef<HTMLDivElement>(null);

  const { products, columns } = batch;
  function changeFilter(next: ReviewFilter) {
    setTrayOpen(false);
    setRetained(new Set());
    setFilter(next);
  }

  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const sp = new URLSearchParams(location.search);
    const f = sp.get("filter");
    if (f === "unpicked" || f === "failed" || f === "missing") setFilter(f);
    if (f === "picked" || sp.has("tray")) setTrayOpen(true);
    const size = sp.get("size");
    if (size === "紧凑" || size === "宽松") setDensity(size);
    const id = sp.get("result");
    if (!id) return;
    if ((f === "unpicked" || f === "missing") && sp.get("keep")) {
      setRetained(new Set(sp.get("keep")!.split(",").map(Number)));
    }
    for (const [row, p] of initial.products.entries())
      for (const [col, c] of initial.columns.entries()) {
        const slot = slotsOf(initial.cells[cellKey(p.id, c.id)]).findIndex((a) => a.id === id);
        if (slot < 0) continue;
        if (sp.has("tray")) setTrayPos({ row, col, slot });
        else setMatrixPos({ row, col, slot });
        setPreview(true);
        return;
      }
  }, [initial]);
  const hasVideo = columns.some((c) => c.duration);
  const filterLabels = batch.kind === "workflow" ? { ...filters, unpicked: "未精选的输出组合" } : filters;

  const cellAt = useCallback(
    (row: number, col: number) => {
      const p = products[row];
      const c = columns[col];
      return p && c ? batch.cells[cellKey(p.id, c.id)] : undefined;
    },
    [batch.cells, products, columns],
  );

  // ---- 统计 ----
  const stats = useMemo(() => {
    let active = 0;
    let works = 0;
    const selected: Selection[] = [];
    const byProduct = new Map<number, Selection[]>();
    const unpicked = new Set<number>();
    const failedCoords: { productId: string; columnId: string }[] = [];
    for (const [row, product] of products.entries()) {
      for (const [col, column] of columns.entries()) {
        const cell = cellAt(row, col);
        if (cell?.task?.status === "failed") failedCoords.push({ productId: product.id, columnId: column.id });
        if (isActive(cell)) active++;
        const slots = slotsOf(cell);
        works += slots.length;
        if (cell?.task?.status === "succeeded" && slots.length && !slots.some((s) => s.picked)) unpicked.add(row * columns.length + col);
        for (const [slot, item] of slots.entries()) {
          if (!item.picked) continue;
          const selection = { row, col, slot, item };
          selected.push(selection);
          if (!byProduct.has(row)) byProduct.set(row, []);
          byProduct.get(row)!.push(selection);
        }
      }
    }
    return {
      active,
      works,
      selected,
      byProduct,
      unpicked,
      failedCoords,
      picked: selected.length,
      pickedVideos: selected.filter((s) => s.item.type === "video").length,
      failed: failedCoords.length,
    };
  }, [cellAt, products, columns]);

  const thumbnails = [...stats.selected].sort((a, b) => recent.indexOf(b.item.id) - recent.indexOf(a.item.id)).slice(0, 3);
  const covered = stats.byProduct.size;
  useEffect(() => {
    if (!stats.picked) setTrayOpen(false);
  }, [stats.picked]);

  useEffect(() => {
    if (!trayOpen || preview || exporting) return;
    function closeTray(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented) setTrayOpen(false);
    }
    window.addEventListener("keydown", closeTray, true);
    return () => window.removeEventListener("keydown", closeTray, true);
  }, [trayOpen, preview, exporting]);

  const groups = useMemo(
    () =>
      products.flatMap((_, row) => {
        if (filter === "missing" && stats.byProduct.has(row) && !retained.has(row)) return [];
        return columns.flatMap((_, col) => {
          const key = row * columns.length + col;
          if (filter === "failed" && cellAt(row, col)?.task?.status !== "failed") return [];
          if (filter === "unpicked" && !stats.unpicked.has(key) && !(retained.has(key) && cellAt(row, col)?.task?.status === "succeeded"))
            return [];
          return [{ row, col, slot: 0 }];
        });
      }),
    [products, columns, stats, filter, retained, cellAt],
  );
  const visibleCells = new Set(groups.map((g) => g.row * columns.length + g.col));
  const visibleColumns = new Set(groups.map((g) => g.col));
  const visibleRowIndices = [...new Set(groups.map((g) => g.row))];
  const groupIndex = groups.findIndex((g) => g.row === pos.row && g.col === pos.col);
  useEffect(() => {
    if (!preview && groupIndex < 0 && groups.length) {
      setMatrixPos(groups.find((g) => g.row > pos.row || (g.row === pos.row && g.col > pos.col)) ?? groups[0]!);
    }
  }, [groups, preview, groupIndex, pos]);

  // ---- 轮询：有进行中的格子时每 2 秒刷新；全部结束时刷新一次页头额度 ----
  const reload = useCallback(async () => {
    const res = await api<{ batch: BatchDetailView }>(`/api/batches/${batch.id}`);
    if (res.ok) setBatch(res.data.batch);
    return res.ok ? res.data.batch : null;
  }, [batch.id]);

  const wasActive = useRef(stats.active > 0);
  useEffect(() => {
    if (wasActive.current && stats.active === 0) router.refresh();
    wasActive.current = stats.active > 0;
    if (stats.active === 0) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [stats.active, reload, router]);

  // ---- 操作 ----
  async function togglePick(slot: Slot, at = pos) {
    const picked = !slot.picked;
    setRecent((ids) => (picked ? [...ids.filter((id) => id !== slot.id), slot.id] : ids.filter((id) => id !== slot.id)));
    if (picked && (filter === "unpicked" || filter === "missing")) {
      const key = filter === "missing" ? at.row : at.row * columns.length + at.col;
      if (visibleCells.has(at.row * columns.length + at.col)) setRetained((prev) => new Set(prev).add(key));
    }
    const patch = (b: BatchDetailView): BatchDetailView => {
      const cells: Record<string, CellView> = {};
      for (const [k, c] of Object.entries(b.cells)) {
        const fix = (r: ResultView) => (r.id === slot.id ? { ...r, picked } : r);
        cells[k] = { task: c.task && { ...c.task, results: c.task.results.map(fix) }, kept: c.kept.map(fix) };
      }
      return { ...b, cells };
    };
    setBatch(patch);
    const res = await api(`/api/results/${slot.id}`, { method: "PATCH", body: { picked } });
    if (!res.ok) {
      setError(res.error);
      void reload();
    }
  }

  async function rerun(row: number, col: number) {
    if(columns[col]?.id==="retouch")return;
    const p = products[row];
    const c = columns[col];
    if (!p || !c || isActive(cellAt(row, col))) return;
    setBusy(`rerun:${row}:${col}`);
    setError(null);
    const res = await api(`/api/batches/${batch.id}/rerun`, { body: { productId: p.id, column: c.id } });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    toast("已提交重跑，保留此前精选结果");
    await reload();
    router.refresh();
  }

  async function rerunAllFailed() {
    if (stats.failedCoords.length === 0 || busy === "rerun-failed") return;
    setBusy("rerun-failed");
    setError(null);
    let okCount = 0;
    let firstErr: string | null = null;
    for (const item of stats.failedCoords) {
      const res = await api(`/api/batches/${batch.id}/rerun`, { body: { productId: item.productId, column: item.columnId } });
      if (res.ok) okCount++;
      else if (!firstErr) firstErr = res.error;
    }
    setBusy(null);
    if (firstErr) setError(firstErr);
    if (okCount > 0) toast.success(`已重新提交 ${okCount} 个失败格`);
    await reload();
    router.refresh();
  }

  async function autoPick() {
    setBusy("auto");
    setError(null);
    const res = await api<{ picked: number }>(`/api/batches/${batch.id}/auto-pick`, { method: "POST" });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    if (filter === "unpicked" || filter === "missing") {
      setRetained((prev) => new Set([...prev, ...groups.map((g) => (filter === "missing" ? g.row : g.row * columns.length + g.col))]));
    }
    if (res.data.picked > 0) toast.success(`已为 ${res.data.picked} 个组合精选了第一项`);
    else toast("所有已完成的组合都已有精选");
    await reload();
  }

  const candidates = slotsOf(cellAt(pos.row, pos.col));
  const focused = candidates[pos.slot];
  function move(dRow: number, dCol: number) {
    if (dRow) {
      const available = trayPos ? products.map((_, row) => ({ row, col: pos.col, slot: 0 })) : groups;
      const rows = dRow > 0 ? available : [...available].reverse();
      const next = rows.find(
        (g) => g.col === pos.col && (g.row - pos.row) * dRow > 0 && (!preview || slotsOf(cellAt(g.row, g.col)).length),
      );
      if (next)
        setPos({
          ...next,
          slot: Math.min(pos.slot, Math.max(0, slotsOf(cellAt(next.row, next.col)).length - 1)),
        });
      return;
    }
    if (preview && candidates.length) {
      setPos({ ...pos, slot: (pos.slot + dCol + candidates.length) % candidates.length });
      return;
    }
    const slot = pos.slot + dCol;
    if (slot >= 0 && slot < candidates.length) return setPos({ ...pos, slot });
    const next = groups[groupIndex + dCol];
    if (next) setPos({ ...next, slot: dCol > 0 ? next.slot : Math.max(0, slotsOf(cellAt(next.row, next.col)).length - 1) });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || (!preview && groupIndex < 0)) return;
    if (e.key === "Enter" && (e.target as HTMLElement).closest("button,a")) return;
    const k = e.key;
    if (k === "ArrowUp") move(-1, 0);
    else if (k === "ArrowDown") move(1, 0);
    else if (k === "ArrowLeft") move(0, -1);
    else if (k === "ArrowRight") move(0, 1);
    else if ((k === "c" || k === "C" || k === "Enter") && focused) void togglePick(focused);
    else if (k === " ") setPreview((v) => !v && !!focused);
    else if ((k === "r" || k === "R") && !preview && !e.repeat) void rerun(pos.row, pos.col);
    else return;
    e.preventDefault();
  }

  useEffect(() => {
    document.getElementById(`cell-${matrixPos.row}-${matrixPos.col}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [matrixPos.row, matrixPos.col, density]);

  const p = products[pos.row];
  const t = columns[pos.col];

  return (
    <div className="relative flex min-w-0 flex-none flex-col bg-bg" style={{ height: "calc(100dvh - var(--shell-top, 48px))" }}>
      <header inert={trayOpen} className="shrink-0 px-5 pt-4 pb-3 md:px-8">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <Link href={editBack?editBack:originCanvas?"/canvas/"+originCanvas:"/batch"} className="inline-flex items-center gap-1 text-fg-3 hover:text-fg">
            <ChevronLeft className="size-4" />
            {editBack?"返回精修":originCanvas?"返回画布":"批量生产"}
          </Link>
          <h1 className="min-w-24 flex-1 truncate text-base font-semibold">{batch.name}</h1>
          {stats.active > 0 && <span className="text-fg-2 tabular-nums">生成中 {stats.active}</span>}
          {stats.failed > 0 && (
            <button
              disabled={busy === "rerun-failed"}
              onClick={() => void rerunAllFailed()}
              className="rounded-full bg-danger-soft px-3 py-2 text-danger hover:brightness-110"
            >
              {busy === "rerun-failed" ? "提交中…" : `重跑失败 (${stats.failed})`}
            </button>
          )}
          <button className="lib-btn rounded-full!" onClick={() => setInfo(true)}>
            <Info />
            批次信息
          </button>
        </div>
        {info && (
          <Modal title="批次信息" width={460} close={() => setInfo(false)}>
            <div className="space-y-4 p-5 text-sm">
              <h2 className="font-semibold">{batch.name}</h2>
              <p className="text-xs leading-6 break-words text-fg-2">{batch.summary}</p>
              {batch.workflow?.params.map((pm) => (
                <p key={pm.label} className="text-xs text-fg-2">
                  {pm.label} · {pm.value}
                </p>
              ))}
              <p className="text-xs text-fg-3">
                {new Date(batch.createdAt).toLocaleString("zh-CN")} · 消耗 {batch.credits} 点
              </p>
              {batch.workflow?.id && (
                <Link className="lib-btn" href={`/batch/new?workflow=${batch.workflow.id}`}>
                  用此工作流再来一批
                </Link>
              )}
            </div>
          </Modal>
        )}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-fg-3 tabular-nums">
            {products.length} 个商品 · {columns.length} {batch.kind === "workflow" ? "个输出" : "种风格"} · {stats.works} 项作品
          </span>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <Popover.Root>
              <Popover.Trigger className={`lib-tab ${filter !== "all" ? "bg-pill-active text-fg" : ""}`} aria-label="筛选作品">
                <ListFilter />
                {filter === "all" ? "筛选" : filterLabels[filter]}
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content align="end" sideOffset={6} className="z-50 w-48 rounded-2xl border border-line bg-panel p-1.5 shadow-xl">
                  {(Object.keys(filters) as ReviewFilter[]).map((id) => (
                    <Popover.Close
                      key={id}
                      onClick={() => changeFilter(id)}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs hover:bg-hover"
                    >
                      {filterLabels[id]}
                      {filter === id && <Check className="size-4" />}
                    </Popover.Close>
                  ))}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            {filter !== "all" && (
              <button aria-label="清除筛选" className="lib-icon" onClick={() => changeFilter("all")}>
                <X />
              </button>
            )}
            <Popover.Root>
              <Popover.Trigger className="lib-tab" aria-label="视图尺寸">
                <SlidersHorizontal />
                {density}
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content sideOffset={6} align="end" className="z-50 w-36 rounded-2xl border border-line bg-panel p-1.5 shadow-xl">
                  {(Object.keys(sizes) as Density[]).map((size) => (
                    <Popover.Close
                      key={size}
                      onClick={() => setDensity(size)}
                      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-hover"
                    >
                      {size}
                      {size === density && <Check className="size-4" />}
                    </Popover.Close>
                  ))}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            <Popover.Root>
              <Popover.Trigger className="lib-icon" aria-label="更多操作">
                <Ellipsis />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  align="end"
                  sideOffset={6}
                  className="z-50 rounded-2xl border border-line bg-panel p-4 text-xs leading-6 shadow-xl"
                >
                  {stats.unpicked.size > 0 && (
                    <Popover.Close
                      onClick={() => void autoPick()}
                      disabled={busy === "auto"}
                      className="mb-2 flex w-full items-center gap-2 rounded-xl bg-pill px-3 py-2 text-fg hover:bg-hover"
                    >
                      <Sparkles className="size-3.5" />
                      每格自动精选第 1 项
                    </Popover.Close>
                  )}
                  <div className="mb-1 flex items-center gap-2 font-medium text-fg">
                    <Keyboard className="size-3.5" />
                    快捷键
                  </div>
                  ↑ ↓ 切换商品 · ← → 切换候选
                  <br />C 精选 · 空格 预览或退出
                  <br />R 在矩阵中重跑当前组
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
        {error && (
          <div className="mt-2.5">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </header>

      {/* 审核矩阵：行数少时紧贴卡片边缘不留空洞，行数多时在视口内流畅滚动 */}
      <div inert={trayOpen} className={`min-h-0 flex-1 px-6 md:px-10 ${stats.picked ? "pb-32 sm:pb-24" : "pb-6"}`}>
        <div
          ref={grid}
          tabIndex={0}
          onKeyDown={onKeyDown}
          aria-label={`审核矩阵，当前：${p?.name ?? ""} × ${t?.name ?? ""}。方向键移动，C 精选，空格预览，R 重跑`}
          className="thin-scroll max-h-full overflow-auto rounded-2xl border border-line bg-panel/40 outline-none focus-visible:border-border-strong"
        >
          {visibleRowIndices.length === 0 ? (
            <div className="grid h-full min-h-[240px] place-items-center text-center text-xs text-fg-3">
              <div className="space-y-2">
                <div>{filter === "failed" ? "暂无失败任务" : filter === "missing" ? "所有商品均有精选" : "暂无未精选的组合"}</div>
                <button
                  type="button"
                  onClick={() => changeFilter("all")}
                  className="font-medium text-fg underline-offset-2 hover:underline"
                >
                  查看全部
                </button>
              </div>
            </div>
          ) : (
            <table className="w-full border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky top-0 left-0 z-20 w-32 min-w-32 md:w-44 md:min-w-44 border-b border-line/60 bg-panel px-3 py-2.5 text-left text-xs font-medium text-fg-3">
                    商品 \ {batch.kind === "workflow" ? "工作流输出" : "风格模板"}
                  </th>
                  {columns.map(
                    (tpl, col) =>
                      visibleColumns.has(col) && (
                        <th
                          key={tpl.id}
                          scope="col"
                          className={`sticky top-0 z-10 border-b border-line bg-panel px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap ${
                            col === pos.col ? "text-fg" : "text-fg-2"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2">
                            {tpl.swatch ? (
                              <TemplateSwatch template={{ swatch: tpl.swatch }} className="size-3.5 rounded-full" />
                            ) : (
                              <span className="grid size-4.5 place-items-center rounded-full bg-pill-active text-[10px] font-semibold text-fg">
                                {col + 1}
                              </span>
                            )}
                            <span>{tpl.name}</span>
                            {batch.kind === "workflow" && (
                              <span className="font-normal text-fg-3">{tpl.duration ? `${tpl.ratio} · ${tpl.duration}s` : tpl.ratio}</span>
                            )}
                          </span>
                        </th>
                      ),
                  )}
                </tr>
              </thead>
              <tbody>
                {visibleRowIndices.map((row) => {
                  const prod = products[row]!;
                  return (
                    <tr key={prod.id}>
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 border-b border-line/60 bg-panel px-3 py-2.5 text-left font-normal ${
                          row === pos.row ? "text-fg" : "text-fg-2"
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <div className="studio-stage size-10 shrink-0 overflow-hidden rounded-xl max-md:hidden">
                            <ProductThumb checker={false} product={prod} className="size-full bg-transparent! p-1" />
                          </div>
                          <div className="min-w-0">
                            <div className="max-w-[96px] truncate text-xs font-medium text-fg">{prod.name}</div>
                            <div className="max-w-24 truncate font-mono text-[11px] text-fg-3" title={prod.sku}>
                              {prod.sku}
                            </div>
                          </div>
                        </div>
                      </th>
                      {columns.map((tpl, col) => {
                        if (!visibleColumns.has(col)) return null;
                        const cell = batch.cells[cellKey(prod.id, tpl.id)];
                        const { thumbW, thumbH } = thumbSize(tpl, density);
                        const here = pos.row === row && pos.col === col;
                        if (!visibleCells.has(row * columns.length + col))
                          return (
                            <td key={tpl.id} className="border-b border-line/50 text-center text-fg-3">
                              —
                            </td>
                          );
                        return (
                          <td
                            key={tpl.id}
                            id={`cell-${row}-${col}`}
                            className={`group relative scroll-mt-12 scroll-ml-32 md:scroll-ml-44 border-b border-line/60 p-2.5 align-top ${here ? "bg-hover/50" : ""}`}
                          >
                            <Cell
                              cell={cell}
                              count={tpl.count}
                              thumbW={thumbW}
                              thumbH={thumbH}
                              focusedSlot={here ? pos.slot : -1}
                              rerunning={busy === `rerun:${row}:${col}` || busy === "rerun-failed"}
                              onSlotClick={(i, slot) => {
                                setPos({ row, col, slot: i });
                                grid.current?.focus({ preventScroll: true });
                                void togglePick(slot, { row, col, slot: i });
                              }}
                              onPreview={(i) => {
                                setPos({ row, col, slot: i });
                                grid.current?.focus({ preventScroll: true });
                                setPreview(true);
                              }}
                              onRerun={() => rerun(row, col)}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {stats.picked > 0 && (
        <>
          {trayOpen && <div aria-hidden className="absolute inset-0 z-20 bg-black/15" onClick={() => setTrayOpen(false)} />}
          <section
            aria-label="本批次精选"
            className={`absolute bottom-5 left-1/2 z-30 max-w-[calc(100%-24px)] -translate-x-1/2 border border-border-strong bg-panel/90 text-xs shadow-[0_12px_44px_#0003] backdrop-blur-xl ${trayOpen ? "w-[860px] rounded-3xl p-4" : "w-max rounded-[28px] p-2"}`}
          >
            {trayOpen && (
              <div>
                <div className="mb-3 flex items-center justify-between pl-1">
                  <h2 className="text-sm font-semibold">精选作品</h2>
                  <span className="text-fg-3">按商品分组</span>
                </div>
                <div className="thin-scroll flex max-h-[min(42dvh,360px)] flex-wrap gap-x-7 gap-y-5 overflow-y-auto px-1 pb-3">
                  {[...stats.byProduct].map(([row, items]) => (
                    <div key={products[row]!.id} className="min-w-0 max-w-full">
                      <h3 className="mb-2 flex max-w-72 items-baseline gap-2 font-medium">
                        <span className="truncate" title={products[row]!.name}>
                          {products[row]!.name}
                        </span>
                        <span className="max-w-32 shrink-0 truncate text-[11px] text-fg-3" title={products[row]!.sku}>
                          {products[row]!.sku}
                        </span>
                      </h3>
                      <div className="flex flex-wrap gap-2">
                        {items.map(({ item, col, slot }) => (
                          <div key={item.id} className="relative">
                            <button
                              type="button"
                              aria-label={`预览精选 ${products[row]!.name} ${columns[col]!.name} 第 ${slot + 1} 项`}
                              title={columns[col]!.name}
                              className="grid size-20 place-items-center overflow-hidden rounded-xl bg-pill hover:ring-2 hover:ring-border-strong"
                              onClick={() => {
                                setTrayPos({ row, col, slot });
                                setPreview(true);
                              }}
                            >
                              <PickedThumb item={item} />
                            </button>
                            <button
                              type="button"
                              aria-label={`取消精选 ${products[row]!.name} ${columns[col]!.name} 第 ${slot + 1} 项`}
                              title="取消精选"
                              className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-black/60 text-[#ffd171] backdrop-blur-sm hover:bg-black/80"
                              onClick={() => void togglePick(item, { row, col, slot })}
                            >
                              <Star className="size-3 fill-current" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-2 ${trayOpen ? "border-t border-line pt-3" : ""}`}>
              <button
                type="button"
                aria-expanded={trayOpen}
                aria-label={trayOpen ? "收起精选" : "展开精选"}
                onClick={() => setTrayOpen(!trayOpen)}
                className="flex h-9 items-center gap-2 rounded-full pl-2 pr-1 font-medium hover:bg-hover"
              >
                {!trayOpen && (
                  <span className="hidden -space-x-2 sm:flex">
                    {thumbnails.map(({ item }) => (
                      <span
                        key={item.id}
                        className="relative grid size-8 place-items-center overflow-hidden rounded-lg bg-pill ring-2 ring-panel"
                      >
                        <PickedThumb item={item} />
                      </span>
                    ))}
                  </span>
                )}
                <Star className="size-3.5 fill-[#e5b34b] text-[#e5b34b]" />
                <span className="tabular-nums" aria-live="polite">
                  已精选 {stats.picked} {hasVideo ? "项" : "张"}
                </span>
                {trayOpen ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
              </button>
              <button
                type="button"
                disabled={covered === products.length && filter !== "missing"}
                title={filter === "missing" ? "查看全部商品" : "查看未精选的商品"}
                className="text-fg-3 tabular-nums enabled:hover:text-fg enabled:hover:underline underline-offset-4"
                onClick={() => changeFilter(filter === "missing" ? "all" : "missing")}
              >
                覆盖 {covered}/{products.length} 个商品
              </button>
              <button
                type="button"
                onClick={() => setExporting(true)}
                className="sm:ml-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-cta-bg px-4 font-semibold text-cta-fg hover:opacity-90"
              >
                <Download className="size-3.5" />按 SKU 打包下载
              </button>
            </div>
          </section>
        </>
      )}

      <ExportDialog
        open={exporting}
        onClose={() => setExporting(false)}
        count={stats.picked}
        videoCount={stats.pickedVideos}
        presets={presets}
        onExport={(c) => {
          setExporting(false);
          const q = new URLSearchParams({ presets: c.presets.join(","), fit: c.fit });
          if (c.layoutId) q.set("layout", c.layoutId);
          window.location.assign(`/api/batches/${batch.id}/download?${q}`);
        }}
      />

      {preview && focused && p && t && (
        <Preview
          key={focused.id}
          slot={focused}
          candidates={candidates}
          position={pos.slot + 1}
          total={candidates.length}
          onSelect={(slot) => setPos({ ...pos, slot })}
          returnTo={`/batch/${batch.id}?${new URLSearchParams({ result: focused.id, filter, size: density, ...(retained.size ? { keep: [...retained].join(",") } : {}), ...(trayPos ? { tray: "1" } : {}) })}`}
          title={`${p.sku} · ${p.name} × ${t.name}`}
          batchName={batch.name}
          onClose={() => {
            setPreview(false);
            if (trayPos) setTrayPos(null);
            else grid.current?.focus({ preventScroll: true });
          }}
          onKeyDown={onKeyDown}
          onToggle={() => togglePick(focused)}
          original={slotsOf(cellAt(pos.row, pos.col)).find((r) => r.id === focused.batchSource)}
          onReplace={async () => {
            const r = await api("/api/batches/" + batch.id + "/versions", { body: { result: focused.id, replace: true } });
            if (!r.ok) {
              toast.error(r.error);
              return;
            }
            await reload();
            toast.success("已改用精修版，原图已保留");
          }}
        />
      )}
    </div>
  );
}

function PickedThumb({ item }: { item: Slot }) {
  return (
    <>
      {item.type === "image" ? (
        <img alt="" src={item.url} className="size-full object-cover" loading="lazy" />
      ) : (
        <>
          {item.posterUrl && <img alt="" src={item.posterUrl} className="size-full object-cover" loading="lazy" />}
          <Play className="absolute size-5 rounded-full bg-black/50 p-1 text-white" fill="currentColor" />
        </>
      )}
    </>
  );
}

function Cell({
  cell,
  count,
  thumbW,
  thumbH,
  focusedSlot,
  rerunning,
  onSlotClick,
  onPreview,
  onRerun,
}: {
  cell: CellView | undefined;
  count: number;
  thumbW: number;
  thumbH: number;
  focusedSlot: number;
  rerunning: boolean;
  onSlotClick: (i: number, slot: Slot) => void;
  onPreview: (i: number) => void;
  onRerun: () => void;
}) {
  const status = cell?.task?.status;
  const slots = slotsOf(cell);
  const size = { width: thumbW, height: thumbH };
  const cost = cell?.task?.cost;
  const showFooter = status === "blocked" || status === "queued" || status === "running" || (status === "failed" && slots.length > 0);

  return (
    <div className="relative flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        {status === "blocked" || status === "queued" || status === "running" ? (
          Array.from({ length: count }, (_, i) => <div key={i} className="skeleton shrink-0 rounded-xl" style={size} />)
        ) : status === "failed" && slots.length === 0 ? (
          <div
            className="flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-danger-line bg-danger-soft px-3 py-2 text-center text-[11px] text-danger"
            style={{ width: Math.max(thumbW * Math.min(count, 2), 148), height: thumbH }}
          >
            <AlertCircle className="size-4" strokeWidth={1.8} />
            <div className="line-clamp-1">{cell?.task?.errorLabel ?? "生成失败"}</div>
            <button
              type="button"
              tabIndex={-1}
              onClick={onRerun}
              disabled={rerunning}
              className="inline-flex h-6 items-center gap-1 rounded-full bg-panel px-2.5 text-[11px] font-medium text-fg shadow-xs transition-colors hover:bg-hover disabled:opacity-50"
            >
              <RefreshCw className={`size-2.5 ${rerunning ? "animate-spin" : ""}`} strokeWidth={2} />
              {rerunning ? "重跑中" : "重跑"}
            </button>
          </div>
        ) : null}

        {slots.map((s, i) => (
          <div key={s.id} data-video-hover={s.type === "video" ? "" : undefined} className="group/tile relative shrink-0" style={size}>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onSlotClick(i, s)}
              title="点击切换精选，空格或右上角查看预览"
              aria-pressed={s.picked}
              aria-label={`${s.picked ? "取消精选" : "加入精选"}第 ${i + 1} ${s.type === "video" ? "个视频" : "张"}${s.batchSource ? "（精修版）" : s.old ? "（重跑前的结果）" : ""}`}
              className={`checker fade-in block size-full overflow-hidden rounded-xl transition-all duration-150 ${
                s.picked
                  ? "ring-[1.5px] ring-[#e5b34b] shadow-[0_6px_18px_-6px_rgba(0,0,0,0.45)]"
                  : "ring-1 ring-border hover:ring-border-strong"
              } ${focusedSlot === i ? "outline-2 outline-offset-2 outline-fg-3/70" : ""}`}
            >
              {s.type === "video" ? (
                <VideoTile url={s.url} posterUrl={s.posterUrl} durationMs={s.durationMs} label="" className="size-full" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
                <img src={s.url} alt="" loading="lazy" className="size-full object-cover" />
              )}
            </button>
            <span
              className={`pointer-events-none absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-full backdrop-blur-md transition-opacity duration-150 ${
                s.picked
                  ? "bg-black/52 text-[#f4c96b] opacity-100 ring-1 ring-white/15 shadow-xs"
                  : "bg-black/32 text-white/80 opacity-0 group-hover/tile:opacity-100"
              }`}
            >
              <Star className={`size-3 ${s.picked ? "fill-current" : ""}`} strokeWidth={1.9} />
            </span>
            {s.old && (
              <span
                className={`pointer-events-none absolute bottom-1 rounded-md bg-black/65 px-1.5 py-0.5 text-[9.5px] text-white ${
                  s.type === "video" ? "right-1" : "left-1"
                }`}
              >
                {s.batchSource ? "精修版" : "重跑前"}
              </span>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onPreview(i)}
              aria-label="预览"
              className="absolute top-1.5 right-1.5 grid size-5.5 place-items-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover/tile:opacity-100 hover:bg-black/80"
            >
              <Eye className="size-3" strokeWidth={2} />
            </button>
          </div>
        ))}

        {/* 完成态下悬浮轻图标重跑（不再占一整行底部高度，保持矩阵高密度） */}
        {status === "succeeded" && cell?.task?.tool!=="edit" && (
          <button
            type="button"
            tabIndex={-1}
            onClick={onRerun}
            disabled={rerunning}
            title={cost ? `重跑此格（约 ${cost} 点，保留精选图）` : "重跑此格"}
            aria-label="重跑此格"
            className="grid size-6 shrink-0 place-items-center self-center rounded-full border border-border-strong bg-panel text-fg-3 opacity-0 transition-all group-hover:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 disabled:opacity-40"
          >
            <RefreshCw className={`size-3 ${rerunning ? "animate-spin" : ""}`} strokeWidth={2} />
          </button>
        )}

        {!cell && (
          <div className="grid shrink-0 place-items-center rounded-xl border border-dashed border-border text-fg-3" style={size}>
            —
          </div>
        )}
      </div>

      {showFooter && (
        <div className="flex items-center gap-1.5 text-[11px] text-fg-3">
          {status === "blocked" && <span>等待上游节点…</span>}
          {status === "queued" && <span>排队中…</span>}
          {status === "running" && <span className="text-accent-text">生成中…</span>}
          {status === "failed" && slots.length > 0 && (
            <>
              <span className="text-danger">最新重跑失败：{cell?.task?.errorLabel}</span>
              <button
                type="button"
                tabIndex={-1}
                onClick={onRerun}
                disabled={rerunning}
                className="ml-auto inline-flex h-5 items-center gap-1 rounded-full border border-border-strong px-2 text-[10.5px] text-fg-2 hover:bg-hover hover:text-fg"
              >
                <RefreshCw className="size-2.5" />
                重试
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Preview({
  slot,
  original,
  candidates,
  position,
  total,
  title,
  batchName,
  returnTo,
  onClose,
  onSelect,
  onKeyDown,
  onToggle,
  onReplace,
}: {
  slot: Slot;
  original?: Slot;
  candidates: Slot[];
  position: number;
  total: number;
  title: string;
  batchName: string;
  returnTo: string;
  onClose: () => void;
  onSelect: (i: number) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onToggle: () => void;
  onReplace: () => Promise<void>;
}) {
  const [compare, showOriginal] = useState(false);
  const [asset, setAsset] = useState<AssetView>();
  const [review, setReview] = useState(false);
  const [loading, setLoading] = useState(false);
  const editHref = "/edit?" + new URLSearchParams({ src: "result:" + slot.id, returnTo, returnTitle: batchName });
  async function openDetails(confirm: boolean) {
    setLoading(true);
    const res = await api<{ items: AssetView[] }>("/api/assets?result=" + slot.id);
    setLoading(false);
    if (!res.ok || !res.data.items[0]) return toast.error(res.ok ? "未找到作品" : res.error);
    setReview(confirm);
    setAsset(res.data.items[0]);
  }
  if (asset)
    return (
      <Lightbox
        asset={{ ...asset, picked: slot.picked }}
        versions={[]}
        position={`${position} / ${total}`}
        review={review}
        setReview={setReview}
        returnTo={returnTo}
        onClose={() => setAsset(undefined)}
        onToggleStar={onToggle}
      />
    );
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md" />
        <Dialog.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).focus({ preventScroll: true });
          }}
          onKeyDown={(e) => {
            if (e.key === " " || e.key === "Escape") {
              e.preventDefault();
              onClose();
            } else onKeyDown(e);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 flex flex-col items-center gap-3 px-5 pt-3 pb-5 text-xs text-white outline-none"
        >
          <div className="flex w-full items-center gap-4">
            <Dialog.Close
              className="grid size-9 shrink-0 place-items-center rounded-full border border-white/10 bg-white/5 hover:bg-white/15"
              aria-label="关闭预览"
            >
              <X className="size-4" />
            </Dialog.Close>
            <Dialog.Title className="min-w-0 flex-1 truncate text-center font-medium text-white/80">预览：{title}</Dialog.Title>
            <span className="shrink-0 text-white/60 tabular-nums">
              {position} / {total}
            </span>
          </div>
          <div
            className="flex min-h-0 max-w-full flex-1 items-center justify-center gap-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            {slot.type === "video" ? (
              <video
                src={slot.url}
                poster={slot.posterUrl ?? undefined}
                controls
                autoPlay
                loop
                playsInline
                aria-label={title}
                className="max-h-full max-w-full rounded-xl"
              />
            ) : (
              <img
                src={compare && original ? original.url : slot.url}
                alt={title}
                className="max-h-full max-w-full rounded-xl object-contain"
              />
            )}
          </div>
          {candidates.length > 1 && (
            <div className="thin-scroll flex max-w-full shrink-0 items-center gap-2 overflow-x-auto p-1">
              {candidates.map((c, i) => (
                <button
                  key={c.id}
                  aria-pressed={slot.id === c.id}
                  aria-label={`第 ${i + 1} 项候选`}
                  onClick={() => onSelect(i)}
                  className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg aria-pressed:ring-2 aria-pressed:ring-white"
                >
                  {c.type === "video" && !c.posterUrl ? (
                    <Play className="size-4" />
                  ) : (
                    <img src={c.posterUrl ?? c.url} alt="" className="size-full object-cover" />
                  )}
                  {c.picked && <Star className="absolute top-1 left-1 size-3 fill-amber-300 text-amber-300" />}
                </button>
              ))}
            </div>
          )}
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-1 rounded-3xl border border-white/10 bg-white/10 p-1.5 text-white/90 shadow-xl backdrop-blur-xl [&>a]:inline-flex [&>a]:h-8 [&>a]:items-center [&>a]:gap-1.5 [&>a]:rounded-full [&>a]:px-3 [&>button]:inline-flex [&>button]:h-8 [&>button]:items-center [&>button]:gap-1.5 [&>button]:rounded-full [&>button]:px-3">
            <button onClick={onToggle} className="bg-white font-medium text-black">
              <Star className={`size-3.5 ${slot.picked ? "fill-amber-400 text-amber-500" : ""}`} />
              {slot.picked ? "已精选" : "加入精选"}（C）
            </button>
            {original && (
              <button className="hover:bg-white/10" onClick={() => showOriginal(!compare)}>
                {compare ? "查看精修版" : "对比原图"}
              </button>
            )}
            {original?.picked && (
              <button className="hover:bg-white/10" onClick={() => void onReplace()}>
                改用精修版
              </button>
            )}
            {slot.type === "image" && (
              <Link href={editHref} className="hover:bg-white/10">
                <Wand2 className="size-3.5" />
                去精修
              </Link>
            )}
            <button className="hover:bg-white/10" disabled={loading} onClick={() => void openDetails(true)}>
              <MessageSquare className="size-3.5" />
              请同事确认
            </button>
            <button
              className="hover:bg-white/10"
              aria-label="作品详情"
              title="作品详情"
              disabled={loading}
              onClick={() => void openDetails(false)}
            >
              <Info className="size-4" />
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
