"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { BatchDetailView, CellView, ColumnView, ExportPresetView, ResultView } from "@/lib/types";
import { ExportDialog } from "../export-dialog";
import { Icon } from "../icon";
import { ProductThumb } from "../product-thumb";
import { VideoTile } from "../video-tile";
import { ErrorNote, btnPrimary, btnSecondary } from "../ui";

type Pos = { row: number; col: number; slot: number };
/** 一格里可以操作的图：最新任务的结果 + 更早任务里保留下来的已选图。 */
type Slot = ResultView & { old: boolean };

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
  const height = col.count >= 4 ? 76 : col.count >= 2 ? 96 : 128;
  return { thumbW: Math.round((height * w) / h), thumbH: height };
}

export function BatchReview({ initial, presets }: { initial: BatchDetailView; presets: ExportPresetView[] }) {
  const router = useRouter();
  const [batch, setBatch] = useState(initial);
  const [pos, setPos] = useState<Pos>({ row: 0, col: 0, slot: 0 });
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const grid = useRef<HTMLDivElement>(null);

  const { products, columns } = batch;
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
    for (const cell of Object.values(batch.cells)) {
      const s = cell.task?.status;
      if (s === "succeeded") done++;
      else if (s === "failed") failed++;
      else if (s === "blocked" || s === "queued" || s === "running") active++;
      const sel = slotsOf(cell).filter((r) => r.picked);
      const n = sel.length;
      picked += n;
      pickedVideos += sel.filter((r) => r.type === "video").length;
      if (n) pickedCells++;
    }
    return { total: products.length * columns.length, done, failed, active, picked, pickedVideos, pickedCells };
  }, [batch.cells, products.length, columns.length]);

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
    setBatch(patch); // 先更新界面，失败再回滚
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
    await reload();
    router.refresh();
  }

  async function autoPick() {
    setBusy("auto");
    setError(null);
    const res = await api<{ picked: number }>(`/api/batches/${batch.id}/auto-pick`, { method: "POST" });
    setBusy(null);
    if (!res.ok) return setError(res.error);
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
      // 左右在格内的图之间移动，到头了进入相邻的格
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
    else if ((k === "x" || k === "X" || k === "Enter") && focused) void togglePick(focused);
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
    <div className="flex min-w-0 flex-1 flex-col md:h-[calc(100dvh-53px)]">
      <div className="px-7 pt-6 max-sm:px-4">
        <Link href="/batch" className="mb-3 inline-flex items-center gap-1 text-xs text-fg-2 hover:text-fg">
          <Icon name="chevronLeft" size={14} />
          批量生产
        </Link>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <h1 className="text-[22px] font-semibold tracking-tight">{batch.name}</h1>
            <p className="mt-1 text-[13px] text-fg-3">
              {batch.summary}
              {batch.workflow?.id && (
                <Link href={`/batch/new?workflow=${batch.workflow.id}`} className="ml-2 text-accent-text underline-offset-2 hover:underline">
                  用这个工作流再来一批
                </Link>
              )}
            </p>
            {batch.workflow && batch.workflow.params.length > 0 && (
              <dl className="mt-2 flex flex-wrap gap-1.5 text-[11.5px]">
                {batch.workflow.params.map((p) => (
                  <div key={p.label} className="inline-flex h-6 items-center gap-1 rounded-md bg-control px-2">
                    <dt className="text-fg-3">{p.label}</dt>
                    <dd className="max-w-[220px] truncate text-fg-2">{p.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <div className="flex gap-2 text-xs">
            <span className="inline-flex h-7 items-center rounded-md bg-success-soft px-2 text-success-text">完成 {stats.done}/{stats.total}</span>
            {stats.active > 0 && (
              <span className="inline-flex h-7 items-center rounded-md bg-accent-soft px-2 text-accent-text">进行中 {stats.active}</span>
            )}
            {stats.failed > 0 && (
              <span className="inline-flex h-7 items-center rounded-md bg-danger-soft px-2 text-danger">失败 {stats.failed}</span>
            )}
          </div>
        </div>
        {error && (
          <div className="mt-3">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </div>

      {/* 审核矩阵：行是商品，列是模板 */}
      <div
        ref={grid}
        tabIndex={0}
        onKeyDown={onKeyDown}
        aria-label={`审核矩阵，当前：${p?.name ?? ""} × ${t?.name ?? ""}。方向键移动，X 勾选，空格预览，R 重跑`}
        className="mx-7 mt-5 min-h-0 flex-1 overflow-auto max-md:max-h-[70dvh] rounded-2xl border border-line outline-none focus-visible:border-accent max-sm:mx-4"
      >
        <table className="border-separate border-spacing-0 text-[12.5px]">
          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-20 min-w-[180px] border-r border-b border-line bg-panel px-3 py-2.5 text-left text-xs font-medium text-fg-2">
                商品 \ {batch.kind === "workflow" ? "输出" : "模板"}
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
                      <TemplateSwatch template={{ swatch: tpl.swatch }} className="size-3.5 rounded" />
                    ) : (
                      <span className="grid size-4 place-items-center rounded bg-accent-soft text-[10px] font-semibold text-accent-text">{col + 1}</span>
                    )}
                    {tpl.name}
                    {batch.kind === "workflow" && <span className="font-normal text-fg-3">{tpl.duration ? `${tpl.ratio} · ${tpl.duration} 秒视频` : tpl.ratio}</span>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {products.map((prod, row) => (
              <tr key={prod.id}>
                <th
                  scope="row"
                  className={`sticky left-0 z-10 border-r border-b border-line bg-panel px-3 py-2 text-left font-normal ${
                    row === pos.row ? "text-fg" : "text-fg-2"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <ProductThumb product={prod} className="size-10 rounded-lg" />
                    <div className="min-w-0">
                      <div className="max-w-[120px] truncate text-[12.5px]">{prod.name}</div>
                      <div className="text-[11px] text-fg-3">{prod.sku}</div>
                    </div>
                  </div>
                </th>
                {columns.map((tpl, col) => {
                  const cell = batch.cells[cellKey(prod.id, tpl.id)];
                  const { thumbW, thumbH } = thumbSize(tpl);
                  const here = pos.row === row && pos.col === col;
                  return (
                    <td key={tpl.id} id={`cell-${row}-${col}`} className={`group relative border-b border-line p-2.5 align-top ${here ? "bg-hover/50" : ""}`}>
                      <Cell
                        cell={cell}
                        count={tpl.count}
                        thumbW={thumbW}
                        thumbH={thumbH}
                        focusedSlot={here ? pos.slot : -1}
                        rerunning={busy === `rerun:${row}:${col}`}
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
            ))}
          </tbody>
        </table>
      </div>

      {/* 底栏 */}
      <div className="z-20 mt-4 flex flex-wrap items-center gap-3 border-t border-line bg-bg/90 px-7 py-3 backdrop-blur max-sm:px-4">
        <div className="text-[13px]">
          已选 <span className="font-semibold tabular-nums">{stats.picked}</span> {hasVideo ? "个" : "张"}
          <span className="text-fg-3">
            {" "}
            · 覆盖 {stats.pickedCells}/{stats.total} 格
          </span>
        </div>
        <span className="text-[11.5px] text-fg-3 max-md:hidden">← → ↑ ↓ 移动 · X 勾选 · 空格 预览 · R 重跑</span>
        <div className="flex-1" />
        <button type="button" onClick={autoPick} disabled={busy === "auto" || stats.done === 0} className={`${btnSecondary} h-8 text-[12.5px]`}>
          每格自动选第一{hasVideo ? "个" : "张"}
        </button>
        <button
          type="button"
          onClick={() => setExporting(true)}
          disabled={stats.picked === 0}
          title={stats.picked === 0 ? "先勾选要导出的结果" : undefined}
          className={`${btnPrimary} h-8 text-[12.5px]`}
        >
          <Icon name="download" size={14} />
          按 SKU 打包下载
        </button>
      </div>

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
          slot={focused}
          title={`${p.sku} · ${p.name} × ${t.name}`}
          onClose={() => {
            setPreview(false);
            grid.current?.focus({ preventScroll: true });
          }}
          onKeyDown={onKeyDown}
          onToggle={() => togglePick(focused)}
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
  const size = { width: thumbW, height: thumbH };
  const cost = cell?.task?.cost;

  const rerunBtn = (
    <button
      type="button"
      tabIndex={-1}
      onClick={onRerun}
      disabled={rerunning}
      title={cost ? `重跑这一格（约 ${cost} 点）` : "重跑这一格"}
      className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-panel px-1.5 text-[11px] text-fg-btn hover:bg-hover disabled:opacity-50"
    >
      <Icon name="refresh" size={12} />
      {rerunning ? "提交中" : "重跑"}
    </button>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-1.5">
        {status === "blocked" || status === "queued" || status === "running"
          ? Array.from({ length: count }, (_, i) => <div key={i} className="skeleton shrink-0 rounded-lg" style={size} />)
          : status === "failed" && slots.length === 0
            ? (
                <div
                  className="grid shrink-0 place-items-center rounded-lg border border-danger-line bg-danger-soft p-2 text-center text-[11.5px] text-danger"
                  style={{ width: Math.max(thumbW * Math.min(count, 2), 140), height: thumbH }}
                >
                  <div>
                    <Icon name="alert" size={16} className="mx-auto mb-1" />
                    {cell?.task?.errorLabel ?? "生成失败"}
                  </div>
                </div>
              )
            : null}
        {slots.map((s, i) => (
          <div key={s.id} data-video-hover={s.type === "video" ? "" : undefined} className="relative shrink-0" style={size}>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onSlotClick(i, s)}
              onDoubleClick={() => onPreview(i)}
              aria-pressed={s.picked}
              aria-label={`${s.picked ? "取消勾选" : "勾选"}第 ${i + 1} ${s.type === "video" ? "个视频" : "张"}${s.old ? "（重跑前的结果）" : ""}`}
              className={`checker fade-in block size-full overflow-hidden rounded-lg transition-shadow duration-100 ${
                s.picked ? "ring-2 ring-accent" : ""
              } ${focusedSlot === i ? "outline-2 outline-offset-2 outline-fg" : ""}`}
            >
              {s.type === "video" ? (
                <VideoTile url={s.url} posterUrl={s.posterUrl} durationMs={s.durationMs} label="" className={`size-full ${s.old ? "opacity-80" : ""}`} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
                <img src={s.url} alt="" loading="lazy" className={`size-full object-cover ${s.old ? "opacity-80" : ""}`} />
              )}
            </button>
            {s.picked && (
              <span className="pointer-events-none absolute top-1 left-1 grid size-[18px] place-items-center rounded-[5px] bg-accent text-accent-fg">
                <Icon name="check" size={12} strokeWidth={2.8} />
              </span>
            )}
            {s.old && (
              <span className={`pointer-events-none absolute bottom-1 rounded bg-black/60 px-1 text-[10px] text-white ${s.type === "video" ? "right-1" : "left-1"}`}>重跑前</span>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={() => onPreview(i)}
              aria-label="预览"
              className="absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/75"
            >
              <Icon name="eye" size={13} />
            </button>
          </div>
        ))}
        {!cell && <div className="grid shrink-0 place-items-center rounded-lg border border-dashed border-border text-fg-3" style={size}>—</div>}
      </div>
      <div className="flex h-6 items-center gap-1.5 text-[11px] text-fg-3">
        {status === "blocked" && <span>等待上一步</span>}
        {status === "queued" && <span>排队中</span>}
        {status === "running" && <span className="text-accent-text">生成中…</span>}
        {status === "failed" && slots.length > 0 && <span className="text-danger">最新一次失败：{cell?.task?.errorLabel}</span>}
        <span className="flex-1" />
        {(status === "succeeded" || status === "failed") && (
          <span className={status === "failed" ? "" : "opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"}>{rerunBtn}</span>
        )}
      </div>
    </div>
  );
}

function Preview({
  slot,
  title,
  onClose,
  onKeyDown,
  onToggle,
}: {
  slot: Slot;
  title: string;
  onClose: () => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onToggle: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);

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
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/80 p-6 outline-none"
    >
      <div className="checker relative max-h-[calc(100dvh-140px)] max-w-[min(1100px,100%)] overflow-hidden rounded-xl">
        {slot.type === "video" ? (
          // 空格留给关闭预览，视频用自带控件播放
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
          <img src={slot.url} alt={title} className="block max-h-[calc(100dvh-140px)] max-w-full object-contain" />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 text-[13px] text-white/90">
        <span className="max-w-[60vw] truncate">{title}</span>
        <button
          type="button"
          onClick={onToggle}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-semibold ${
            slot.picked ? "bg-accent text-accent-fg" : "bg-white/15 text-white hover:bg-white/25"
          }`}
        >
          <Icon name="check" size={14} strokeWidth={2.4} />
          {slot.picked ? "已选（X）" : "选中（X）"}
        </button>
        <button type="button" onClick={onClose} className="inline-flex h-8 items-center rounded-lg bg-white/15 px-3 text-[12.5px] hover:bg-white/25">
          关闭（空格）
        </button>
        <span className="text-xs text-white/50">← → 切换</span>
      </div>
    </div>
  );
}
