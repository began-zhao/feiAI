"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import { AlertCircle, ArrowUpRight, ChevronLeft, Download, Eye, RefreshCw, Sparkles, Star, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { BatchDetailView, CellView, ColumnView, ExportPresetView, ResultView } from "@/lib/types";
import { ExportDialog } from "../export-dialog";
import { ProductThumb } from "../product-thumb";
import { toast } from "../toast";
import { ErrorNote } from "../ui";
import { VideoTile } from "../video-tile";

type Pos = { row: number; col: number; slot: number };
/** 一格里可以操作的图：最新任务的结果 + 更早任务里保留下来的已选图。 */
type Slot = ResultView & { old: boolean };
type ReviewFilter = "all" | "unpicked" | "failed";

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
function thumbSize(col: ColumnView) {
  const [w, h] = col.ratio.split(":").map(Number) as [number, number];
  const height = col.count >= 4 ? 76 : col.count >= 2 ? 96 : 124;
  return { thumbW: Math.round((height * w) / h), thumbH: height };
}

export function BatchReview({ initial, presets }: { initial: BatchDetailView; presets: ExportPresetView[] }) {
  const router = useRouter();
  const [batch, setBatch] = useState(initial);
  const [pos, setPos] = useState<Pos>({ row: 0, col: 0, slot: 0 });
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const grid = useRef<HTMLDivElement>(null);

  const { products, columns } = batch;
  useEffect(()=>{
    const sp=new URLSearchParams(location.search);
    const id=sp.get("result");
    if(!id)return;
    for(const [row,p] of initial.products.entries())for(const [col,c] of initial.columns.entries()){
      const slot=slotsOf(initial.cells[cellKey(p.id,c.id)]).findIndex(a=>a.id===id);
      if(slot<0)continue;
      setPos({row,col,slot});
      setPreview(true);
      const f=sp.get("filter");
      if(f==="unpicked"||f==="failed")setFilter(f);
      return;
    }
  },[initial]);
  const hasVideo = columns.some((c) => c.duration);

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
    let done = 0;
    let failed = 0;
    let active = 0;
    let picked = 0;
    let pickedVideos = 0;
    let pickedCells = 0;
    const failedCoords: { row: number; col: number; productId: string; columnId: string }[] = [];

    for (let r = 0; r < products.length; r++) {
      const prod = products[r]!;
      for (let c = 0; c < columns.length; c++) {
        const col = columns[c]!;
        const cell = batch.cells[cellKey(prod.id, col.id)];
        const s = cell?.task?.status;
        if (s === "succeeded") done++;
        else if (s === "failed") {
          failed++;
          failedCoords.push({ row: r, col: c, productId: prod.id, columnId: col.id });
        } else if (s === "blocked" || s === "queued" || s === "running") active++;
        const sel = slotsOf(cell).filter((x) => x.picked);
        picked += sel.length;
        pickedVideos += sel.filter((x) => x.type === "video").length;
        if (sel.length > 0) pickedCells++;
      }
    }
    const total = products.length * columns.length;
    return { total, done, failed, active, picked, pickedVideos, pickedCells, unpickedCells: total - pickedCells, failedCoords };
  }, [batch.cells, products, columns]);

  // 筛选行：仅在「未选格 / 失败格」筛选时隐藏无匹配格的整行，矩阵结构依然一目了然
  const visibleRowIndices = useMemo(() => {
    if (filter === "all") return products.map((_, i) => i);
    return products
      .map((prod, r) => {
        const matches = columns.some((col) => {
          const cell = batch.cells[cellKey(prod.id, col.id)];
          if (filter === "failed") return cell?.task?.status === "failed";
          return !slotsOf(cell).some((x) => x.picked);
        });
        return matches || (preview&&pos.row===r) ? r : -1;
      })
      .filter((r) => r >= 0);
  }, [filter, products, columns, batch.cells,preview,pos.row]);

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
  async function togglePick(slot: Slot) {
    const picked = !slot.picked;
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
    if (res.data.picked > 0) toast.success(`已为 ${res.data.picked} 个未精选格自动精选第 1 项`);
    else toast("所有已完成格子都已有精选结果");
    await reload();
  }

  // ---- 键盘：方向键移动，X 勾选，空格预览，R 重跑 ----
  const focused = slotsOf(cellAt(pos.row, pos.col))[pos.slot];

  function move(dRow: number, dCol: number) {
    setPos((p) => {
      if (dRow) {
        const row = Math.min(products.length - 1, Math.max(0, p.row + dRow));
        return { row, col: p.col, slot: Math.min(p.slot, Math.max(0, slotsOf(cellAt(row, p.col)).length - 1)) };
      }
      const n = slotsOf(cellAt(p.row, p.col)).length;
      const slot = p.slot + dCol;
      if (slot >= 0 && slot < n) return { ...p, slot };
      const col = p.col + dCol;
      if (col < 0 || col >= columns.length) return p;
      const m = slotsOf(cellAt(p.row, col)).length;
      return { row: p.row, col, slot: dCol > 0 ? 0 : Math.max(0, m - 1) };
    });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === "ArrowUp") move(-1, 0);
    else if (k === "ArrowDown") move(1, 0);
    else if (k === "ArrowLeft") move(0, -1);
    else if (k === "ArrowRight") move(0, 1);
    else if ((k === "c" || k === "C" || k === "Enter") && focused) void togglePick(focused);
    else if (k === " ") setPreview((v) => !v && !!focused);
    else if (k === "Escape") setPreview(false);
    else if (k === "r" || k === "R") void rerun(pos.row, pos.col);
    else return;
    e.preventDefault();
  }

  useEffect(() => {
    document.getElementById(`cell-${pos.row}-${pos.col}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pos.row, pos.col]);

  const p = products[pos.row];
  const t = columns[pos.col];

  return (
    <div
      className="flex min-w-0 flex-1 flex-col bg-bg"
      style={{ height: "calc(100dvh - var(--shell-top, 48px))" }}
    >
      {/* 单行 V3 轻顶栏（对齐 /batch 与 /batch/new） */}
      <header className="shrink-0 px-6 pt-4 pb-3 md:px-10">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Link
              href="/batch"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              <ChevronLeft className="size-3.5" strokeWidth={2} />
              批量生产
            </Link>
            <span className="h-3.5 w-px shrink-0 bg-line" />
            <h1 className="max-w-[360px] shrink-0 truncate text-sm font-semibold text-fg">{batch.name}</h1>
            <span className="hidden min-w-0 flex-1 truncate text-xs text-fg-3 lg:inline">· {batch.summary}</span>
            {batch.workflow?.id && (
              <Link
                href={`/batch/new?workflow=${batch.workflow.id}`}
                className="hidden shrink-0 rounded-full bg-pill px-2.5 py-0.5 text-[11px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg xl:inline-flex"
              >
                用此工作流再来一批
              </Link>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="inline-flex h-7 items-center rounded-full bg-pill px-2.5 font-medium text-fg-2 tabular-nums">
              完成 {stats.done}/{stats.total}
            </span>
            {stats.active > 0 && (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-accent-soft px-2.5 font-medium text-accent-text tabular-nums">
                <span className="size-1.5 rounded-full bg-accent" />
                生成中 {stats.active}
              </span>
            )}
            {stats.failed > 0 && (
              <button
                type="button"
                onClick={() => void rerunAllFailed()}
                disabled={busy === "rerun-failed"}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-danger-line bg-danger-soft px-2.5 font-medium text-danger transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw className={`size-3 ${busy === "rerun-failed" ? "animate-spin" : ""}`} strokeWidth={2} />
                {busy === "rerun-failed" ? "重跑提交中…" : `重跑全部失败 (${stats.failed})`}
              </button>
            )}
          </div>
        </div>

        {/* 快审筛选条 + 键盘快审提示 */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", `全部 (${stats.total})`],
                ["unpicked", `未精选 (${stats.unpickedCells})`],
                ["failed", `失败格 (${stats.failed})`],
              ] as const
            ).map(([id, text]) => {
              const on = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setFilter(id)}
                  className={`h-7 rounded-full px-3 font-medium tabular-nums transition-colors ${
                    on
                      ? "bg-pill-active text-fg"
                      : id === "failed" && stats.failed > 0
                        ? "text-danger hover:bg-danger-soft"
                        : "text-fg-3 hover:bg-hover hover:text-fg"
                  }`}
                >
                  {text}
                </button>
              );
            })}
            {batch.workflow && batch.workflow.params.length > 0 && (
              <div className="ml-2 hidden items-center gap-1.5 xl:flex">
                <span className="h-3.5 w-px bg-line" />
                {batch.workflow.params.slice(0, 3).map((pm) => (
                  <span key={pm.label} className="inline-flex h-6 items-center gap-1 rounded-full bg-pill px-2 text-[11px] text-fg-3">
                    <span>{pm.label}:</span>
                    <span className="max-w-[120px] truncate text-fg-2">{pm.value}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="hidden items-center gap-1.5 text-[11px] text-fg-3 md:flex">
            <kbd className="rounded-md border border-border-strong bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-2">←→↑↓</kbd>
            <span>移动</span>
            <kbd className="ml-1 rounded-md border border-border-strong bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-2">C</kbd>
            <span>精选</span>
            <kbd className="ml-1 rounded-md border border-border-strong bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-2">Space</kbd>
            <span>预览</span>
            <kbd className="ml-1 rounded-md border border-border-strong bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg-2">R</kbd>
            <span>重跑</span>
          </div>
        </div>

        {error && (
          <div className="mt-2.5">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </header>

      {/* 审核矩阵：行数少时紧贴卡片边缘不留空洞，行数多时在视口内流畅滚动 */}
      <div className="min-h-0 flex-1 px-6 md:px-10">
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
              <div>{filter === "failed" ? "太棒了，当前没有失败的格子" : "所有格子都已精选完成"}</div>
              <button type="button" onClick={() => setFilter("all")} className="font-medium text-fg underline-offset-2 hover:underline">
                返回查看全部格子
              </button>
            </div>
          </div>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 min-w-[196px] border-r border-b border-line bg-panel px-4 py-2.5 text-left text-xs font-medium text-fg-3">
                  商品 \ {batch.kind === "workflow" ? "工作流输出" : "风格模板"}
                </th>
                {columns.map((tpl, col) => (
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
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRowIndices.map((row) => {
                const prod = products[row]!;
                return (
                  <tr key={prod.id}>
                    <th
                      scope="row"
                      className={`sticky left-0 z-10 border-r border-b border-line bg-panel px-4 py-2.5 text-left font-normal ${
                        row === pos.row ? "text-fg" : "text-fg-2"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="studio-stage size-10 shrink-0 overflow-hidden rounded-xl">
                          <ProductThumb product={prod} className="size-full bg-transparent! p-1" />
                        </div>
                        <div className="min-w-0">
                          <div className="max-w-[128px] truncate text-xs font-medium text-fg">{prod.name}</div>
                          <div className="font-mono text-[11px] text-fg-3">{prod.sku}</div>
                        </div>
                      </div>
                    </th>
                    {columns.map((tpl, col) => {
                      const cell = batch.cells[cellKey(prod.id, tpl.id)];
                      const { thumbW, thumbH } = thumbSize(tpl);
                      const here = pos.row === row && pos.col === col;
                      const dimmed =
                        filter === "failed"
                          ? cell?.task?.status !== "failed"
                          : filter === "unpicked"
                            ? slotsOf(cell).some((x) => x.picked)
                            : false;
                      return (
                        <td
                          key={tpl.id}
                          id={`cell-${row}-${col}`}
                          className={`group relative border-b border-line p-2.5 align-top transition-opacity ${
                            here ? "bg-hover/60" : ""
                          } ${dimmed ? "opacity-30" : ""}`}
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
                              void togglePick(slot);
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

      {/* V3 统一底栏 */}
      <footer className="z-20 mt-3 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line bg-bg/92 px-6 py-3 backdrop-blur-md md:px-10">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-fg">
            <Star className="size-3.5 fill-[#e5b34b] text-[#e5b34b]" strokeWidth={1.8} />
            已精选 <strong className="font-semibold tabular-nums">{stats.picked}</strong> {hasVideo ? "项" : "张"}
          </span>
          <span className="text-fg-3 tabular-nums">
            · 覆盖 {stats.pickedCells}/{stats.total} 格
          </span>
          {stats.picked > 0 && (
            <>
              <span className="h-3.5 w-px bg-line max-sm:hidden" />
              <Link
                href="/assets?picked=1"
                className="inline-flex items-center gap-0.5 text-fg-3 transition-colors hover:text-fg"
              >
                在资产中心查看精选
                <ArrowUpRight className="size-3" strokeWidth={1.8} />
              </Link>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void autoPick()}
            disabled={busy === "auto" || stats.done === 0}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-pill px-3.5 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles className="size-3 text-accent" strokeWidth={2} />
            每格自动精选第 1 {hasVideo ? "项" : "张"}
          </button>
          <button
            type="button"
            onClick={() => setExporting(true)}
            disabled={stats.picked === 0}
            title={stats.picked === 0 ? "先精选要导出的结果" : undefined}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="size-3.5" strokeWidth={2} />
            按 SKU 打包精选
          </button>
        </div>
      </footer>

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
          slot={focused} filter={filter}
          title={`${p.sku} · ${p.name} × ${t.name}`}
          batchId={batch.id}
          batchName={batch.name}
          onClose={() => {
            setPreview(false);
            grid.current?.focus({ preventScroll: true });
          }}
          onKeyDown={onKeyDown}
          onToggle={() => togglePick(focused)}
          original={slotsOf(cellAt(pos.row,pos.col)).find(r=>r.id===focused.batchSource)}
          onReplace={async()=>{
            const r=await api("/api/batches/"+batch.id+"/versions",{body:{result:focused.id,replace:true}});
            if(!r.ok){toast.error(r.error);return;}
            await reload();
            toast.success("已改用精修版，原图已保留");
          }}
        />
      )}
    </div>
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
  const cellHasPick = slots.some((x) => x.picked);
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
          <div
            key={s.id}
            data-video-hover={s.type === "video" ? "" : undefined}
            className={`group/tile relative shrink-0 transition-opacity duration-150 ${
              cellHasPick && !s.picked ? "opacity-55 hover:opacity-100" : "opacity-100"
            }`}
            style={size}
          >
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onSlotClick(i, s)}
              onDoubleClick={() => onPreview(i)}
              aria-pressed={s.picked}
              aria-label={`${s.picked ? "取消精选" : "加入精选"}第 ${i + 1} ${s.type === "video" ? "个视频" : "张"}${s.batchSource?"（精修版）":s.old ? "（重跑前的结果）" : ""}`}
              className={`checker fade-in block size-full overflow-hidden rounded-xl transition-all duration-150 ${
                s.picked
                  ? "ring-[1.5px] ring-cta-bg/80 shadow-[0_6px_18px_-6px_rgba(0,0,0,0.45)]"
                  : "ring-1 ring-border hover:ring-border-strong"
              } ${focusedSlot === i ? "outline-2 outline-offset-2 outline-fg-3/70" : ""}`}
            >
              {s.type === "video" ? (
                <VideoTile url={s.url} posterUrl={s.posterUrl} durationMs={s.durationMs} label="" className={`size-full ${s.old ? "opacity-80" : ""}`} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
                <img src={s.url} alt="" loading="lazy" className={`size-full object-cover ${s.old ? "opacity-80" : ""}`} />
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
                {s.batchSource?"精修版":"重跑前"}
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
        {status === "succeeded" && (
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
  original,onReplace,filter,slot,
  title,
  batchId,
  batchName,
  onClose,
  onKeyDown,
  onToggle,
}: {
  original?:Slot;onReplace:()=>Promise<void>;filter:ReviewFilter;slot: Slot;
  title: string;
  batchId: string;
  batchName: string;
  onClose: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const [compare,showOriginal]=useState(false);
  const editHref = `/edit?src=${encodeURIComponent(`result:${slot.id}`)}&returnTo=${encodeURIComponent(`/batch/${batchId}?result=${slot.id}&filter=${filter}`)}&returnTitle=${encodeURIComponent(batchName)}`;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={`预览：${title}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === " ") {
          e.preventDefault();
          onClose();
        } else onKeyDown(e);
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/82 p-6 backdrop-blur-sm outline-none"
    >
      <div className="checker relative max-h-[calc(100dvh-140px)] max-w-[min(1100px,100%)] overflow-hidden rounded-2xl border border-white/10">
        {slot.type === "video" ? (
          <video
            key={slot.id}
            src={slot.url}
            poster={slot.posterUrl ?? undefined}
            controls
            autoPlay
            loop
            playsInline
            aria-label={title}
            onKeyDown={(e) => e.key === " " && e.preventDefault()}
            className="block max-h-[calc(100dvh-140px)] max-w-full bg-black"
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
          <img src={compare&&original?original.url:slot.url} alt={title} className="block max-h-[calc(100dvh-140px)] max-w-full object-contain" />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs text-white/90">
        <span className="max-w-[60vw] truncate font-medium">{title}</span>
        <button
          type="button"
          onClick={onToggle}
          className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 font-semibold transition-colors ${
            slot.picked ? "bg-cta-bg text-cta-fg" : "bg-white/15 text-white hover:bg-white/25"
          }`}
        >
          <Star className={`size-3.5 ${slot.picked ? "fill-[#e5b34b] text-[#e5b34b]" : ""}`} strokeWidth={2} />
          {slot.picked ? "已精选（C）" : "加入精选（C）"}
        </button>
        {original&&<button className="lib-btn" onClick={()=>showOriginal(!compare)}>{compare?"查看精修版":"对比原图"}</button>}
        {original?.picked&&<button className="lib-btn primary" onClick={()=>void onReplace()}>改用精修版</button>}
        <Link className="lib-btn" href={"/assets?result="+slot.id}>作品详情</Link>
        <Link className="lib-btn" href={"/assets?review=1&result="+slot.id}>请同事确认</Link>
        {slot.type === "image" && (
          <Link
            href={editHref}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/15 px-3.5 font-medium text-white transition-colors hover:bg-white/25"
          >
            <Wand2 className="size-3.5" strokeWidth={1.8} />
            去精修
          </Link>
        )}
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-8 items-center rounded-full bg-white/15 px-3.5 font-medium hover:bg-white/25"
        >
          关闭（Space）
        </button>
        <span className="text-[11px] text-white/50">← → 切换</span>
      </div>
    </div>
  );
}
