"use client";

import { expandedSize, type Expand } from "@feiai/core/edit-ops";
import { Maximize, Minus, MoveHorizontal, Plus } from "lucide-react";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";

export interface StageImage {
  url: string;
  width: number;
  height: number;
}

export interface MaskHandle {
  undo(): void;
  clear(): void;
  /** 灰度 PNG：白色是涂抹的区域，尺寸按原图比例（长边不超过 2048，服务端再缩放到原图尺寸） */
  toBlob(): Promise<Blob | null>;
}

export type BrushTool = "brush" | "eraser";

/** 蒙版画布的长边上限：原图很大时不用按原尺寸画（8192² 的画布太占内存），服务端会缩放到原图尺寸 */
const MASK_MAX = 2048;
const MASK_COLOR = "#ff5a36";

interface Stroke {
  tool: BrushTool;
  size: number;
  pts: [number, number][];
}

/**
 * 编辑器中间的画面：显示当前的图；涂抹模式下叠一层蒙版画布；扩图模式下显示扩展后的画布范围。
 * brushSize 是笔刷直径占原图长边的比例。
 */
export function Stage({
  image,
  compareImage,
  peekImage,
  compareLabel,
  showHint,
  mode,
  expand,
  tool = "brush",
  brushSize = 0.05,
  onStrokes,
  maskRef,
  busy,
}: {
  image: StageImage;
  /** 分屏对比模式下的原图（有值时启用跟手拉杆分屏对比） */
  compareImage?: StageImage | null;
  peekImage?: StageImage | null;
  compareLabel: string;
  showHint: boolean;
  mode: "view" | "mask" | "outpaint";
  expand?: Expand;
  tool?: BrushTool;
  brushSize?: number;
  onStrokes?: (count: number) => void;
  maskRef?: Ref<MaskHandle>;
  busy?: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const drawing = useRef<Stroke | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [split, setSplit] = useState(50);
  const [draggingSplit, setDraggingSplit] = useState(false);
  // 结果没有记录尺寸时，从图片读出来
  const [measured, setMeasured] = useState<{ url: string; w: number; h: number } | null>(null);
  const natural = image.width && image.height ? { w: image.width, h: image.height } : measured?.url === image.url ? measured : null;
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setBox({ w: entry!.contentRect.width, h: entry!.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = natural?.w ?? 0;
  const H = natural?.h ?? 0;
  const ex = mode === "outpaint" && expand && W ? expandedSize(W, H, expand) : { width: W, height: H, left: 0, top: 0 };
  const fit = W && box.w ? Math.max(0, Math.min((box.w - 24) / ex.width, (box.h - 24) / ex.height, 4)) : 0;
  const [view, setView] = useState({ scale: 0, x: 0, y: 0 });
  const pan = useRef<{ left: number; top: number } | null>(null);
  const scale = view.scale || fit;
  const limitX = Math.max(0, (ex.width * scale + box.w) / 2 - 48);
  const limitY = Math.max(0, (ex.height * scale + box.h) / 2 - 48);
  const x = Math.max(-limitX, Math.min(limitX, view.x));
  const y = Math.max(-limitY, Math.min(limitY, view.y));

  function reset() {
    setView({ scale: 0, x: 0, y: 0 });
    setSplit(50);
    setCursor(null);
  }

  function zoom(next: number, px = 0, py = 0) {
    if (!scale || drawing.current) return;
    const size = Math.min(8, Math.max(Math.min(fit, 0.05), next));
    setView({ scale: size, x: px + (x - px) * size / scale, y: py + (y - py) * size / scale });
    setCursor(null);
  }

  useLayoutEffect(() => {
    const el = boxRef.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(scale * Math.exp(-Math.sign(event.deltaY) * Math.min(Math.abs(event.deltaY) * (event.deltaMode ? 0.04 : 0.0016), 0.35)),
        event.clientX - r.left - r.width / 2, event.clientY - r.top - r.height / 2);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [scale, fit, x, y]);
  // 以可见范围计算拉杆位置，放大后仍能拖动分界线。
  const frameW = ex.width * scale;
  const frameH = ex.height * scale;
  const left = Math.max(0, (frameW - box.w) / 2 - x);
  const top = Math.max(0, (frameH - box.h) / 2 - y);
  const right = Math.max(0, (frameW - box.w) / 2 + x);
  const bottom = Math.max(0, (frameH - box.h) / 2 + y);
  const splitX = left + (frameW - left - right) * split / 100;
  function moveSplit(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    setSplit(Math.max(4, Math.min(96, (e.clientX - r.left - left) * 100 / (r.width - left - right))));
  }

  const ms = Math.min(1, MASK_MAX / Math.max(W || 1, H || 1));
  const mw = Math.max(1, Math.round(W * ms));
  const mh = Math.max(1, Math.round(H * ms));
  const brushPx = Math.max(2, brushSize * Math.max(mw, mh));

  function paint(ctx: CanvasRenderingContext2D, s: Stroke, from = 0) {
    ctx.save();
    ctx.globalCompositeOperation = s.tool === "eraser" ? "destination-out" : "source-over";
    ctx.strokeStyle = MASK_COLOR;
    ctx.fillStyle = MASK_COLOR;
    ctx.lineWidth = s.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const pts = s.pts;
    if (pts.length === 1 || from === 0) {
      const [x, y] = pts[0]!;
      ctx.beginPath();
      ctx.arc(x, y, s.size / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    const start = Math.max(0, from - 1);
    ctx.moveTo(...pts[start]!);
    for (let i = start + 1; i < pts.length; i++) ctx.lineTo(...pts[i]!);
    ctx.stroke();
    ctx.restore();
  }

  function redraw() {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    for (const s of strokes.current) paint(ctx, s);
  }

  useImperativeHandle(maskRef, () => ({
    undo() {
      strokes.current.pop();
      redraw();
      onStrokes?.(strokes.current.length);
    },
    clear() {
      strokes.current = [];
      redraw();
      onStrokes?.(0);
    },
    async toBlob() {
      const c = canvasRef.current;
      if (!c || strokes.current.length === 0) return null;
      const tmp = document.createElement("canvas");
      tmp.width = c.width;
      tmp.height = c.height;
      const t = tmp.getContext("2d")!;
      t.drawImage(c, 0, 0);
      t.globalCompositeOperation = "source-in";
      t.fillStyle = "#ffffff";
      t.fillRect(0, 0, tmp.width, tmp.height);
      const out = document.createElement("canvas");
      out.width = c.width;
      out.height = c.height;
      const o = out.getContext("2d")!;
      o.fillStyle = "#000000";
      o.fillRect(0, 0, out.width, out.height);
      o.drawImage(tmp, 0, 0);
      return new Promise((resolve) => out.toBlob(resolve, "image/png"));
    },
  }));

  // 蒙版画布尺寸变了（换图）时重画
  useEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mw, mh, mode]);

  function toMask(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * mw, ((e.clientY - r.top) / r.height) * mh];
  }

  const imgStyle = { left: ex.left * scale, top: ex.top * scale, width: W * scale, height: H * scale };

  return (
    <div ref={boxRef} className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden select-none"
      onPointerDownCapture={(e) => {
        if (e.button !== 1 || !scale) return;
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        pan.current = { left: e.clientX - x, top: e.clientY - y };
        setCursor(null);
      }}
      onPointerMove={(e) => {
        if (pan.current) setView({ scale, x: e.clientX - pan.current.left, y: e.clientY - pan.current.top });
      }}
      onLostPointerCapture={() => { pan.current = null; }}
      onDoubleClick={(e) => {
        if ((e.target as Element).closest("button")) return;
        // 双击画布还原视图时，排除两次点击留下的孤立笔点。
        const dots = strokes.current.slice(-2);
        if (e.target === canvasRef.current && dots.length === 2 && dots.every(s => s.pts.length === 1)) {
          strokes.current.splice(-2);
          redraw();
          onStrokes?.(strokes.current.length);
        }
        reset();
      }}>
      {!natural && (
        // 结果没有记录尺寸时，先读出图片的实际尺寸
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image.url} alt="" className="hidden" onLoad={(e) => setMeasured({ url: image.url, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      )}
      {scale > 0 && (
        <div
          className="relative shrink-0 overflow-hidden shadow-float"
          style={{ width: frameW, height: frameH, transform: `translate(${x}px,${y}px)`, borderRadius: view.scale ? 0 : 12 }}
        >
          {mode === "outpaint" && (
            <div className="absolute inset-0 rounded-2xl border-2 border-dashed border-cta-bg/75 bg-cta-bg/5" aria-hidden="true" />
          )}
          <div className="checker absolute overflow-hidden" style={imgStyle}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={peekImage?.url ?? image.url} alt="要编辑的图片" draggable={false} className="size-full max-w-none object-contain" />
          </div>
          {compareImage && (
            <div
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                setDraggingSplit(true);
                moveSplit(e);
              }}
              onPointerMove={(e) => {
                if (!draggingSplit) return;
                moveSplit(e);
              }}
              onPointerUp={() => setDraggingSplit(false)}
              onPointerCancel={() => setDraggingSplit(false)}
              aria-label="左右拖动对比精修前后效果"
              className="group/cmp absolute inset-0 z-10 cursor-ew-resize touch-none"
            >
              <div className="checker absolute inset-0 overflow-hidden" style={{ clipPath: `inset(0 ${frameW - splitX}px 0 0)` }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={compareImage.url} alt="精修前原图" draggable={false} className="size-full object-contain" />
              </div>
              <span style={{ top: top + 12, left: left + 12 }} className="pointer-events-none absolute rounded-full bg-black/62 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
                {compareLabel}
              </span>
              <span style={{ top: top + 12, right: right + 12 }} className="pointer-events-none absolute rounded-full bg-[#f5f6f8] px-2.5 py-0.5 text-[11px] font-semibold text-[#0b0c0e] shadow-xs">
                精修后
              </span>
              <div
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.65)]"
                style={{ left: splitX, top, bottom }}
              >
                <span
                  className={`absolute top-1/2 left-1/2 grid size-8 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-black/15 bg-white text-black shadow-xl transition-transform ${
                    draggingSplit ? "scale-110" : "group-hover/cmp:scale-105"
                  }`}
                >
                  <MoveHorizontal className="size-3.5" strokeWidth={2.2} />
                </span>
              </div>
            </div>
          )}
          {mode === "mask" && (
            <canvas
              ref={canvasRef}
              width={mw}
              height={mh}
              aria-label="涂抹要修改的区域"
              className="absolute touch-none opacity-55"
              style={{ ...imgStyle, cursor: "none" }}
              onPointerDown={(e) => {
                if (busy || e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                const s: Stroke = { tool, size: brushPx, pts: [toMask(e)] };
                drawing.current = s;
                strokes.current.push(s);
                const ctx = canvasRef.current?.getContext("2d");
                if (ctx) paint(ctx, s);
              }}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setCursor({ x: e.clientX - r.left, y: e.clientY - r.top });
                const s = drawing.current;
                if (!s) return;
                s.pts.push(toMask(e));
                const ctx = canvasRef.current?.getContext("2d");
                if (ctx) paint(ctx, s, s.pts.length - 1);
              }}
              onPointerUp={() => {
                if (!drawing.current) return;
                drawing.current = null;
                onStrokes?.(strokes.current.length);
              }}
              onLostPointerCapture={() => {
                if (!drawing.current) return;
                drawing.current = null;
                onStrokes?.(strokes.current.length);
              }}
              onPointerLeave={() => setCursor(null)}
            />
          )}
          {mode === "mask" && cursor && (
            <div
              className="pointer-events-none absolute rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.5)]"
              style={{
                width: (brushPx / mw) * W * scale,
                height: (brushPx / mw) * W * scale,
                left: imgStyle.left + cursor.x - ((brushPx / mw) * W * scale) / 2,
                top: imgStyle.top + cursor.y - ((brushPx / mw) * W * scale) / 2,
                background: tool === "eraser" ? "transparent" : `${MASK_COLOR}40`,
              }}
            />
          )}
          {busy && <div className="absolute inset-0 animate-pulse bg-black/20" aria-hidden="true" />}
        </div>
      )}
      {showHint && mode === "mask" && (
        <span className="edit-mask-hint pointer-events-none absolute bottom-4 rounded-full bg-black/65 px-3 py-1.5 text-xs text-white backdrop-blur-sm">涂抹需要修改的区域</span>
      )}
      {scale > 0 && (
        <div role="group" aria-label="图片缩放" className="edit-zoom glass-sm absolute right-2 bottom-2 flex items-center gap-0.5 rounded-xl p-1 text-[11px] text-fg-2">
          <button aria-label="缩小视图" title="缩小视图" onClick={() => zoom(scale / 1.25)}><Minus size={14} /></button>
          <button aria-label="查看实际大小" title="实际大小 100% · 中键拖动平移" className="min-w-11 tabular-nums" onClick={() => zoom(1)}>{Math.round(scale * 100)}%</button>
          <button aria-label="放大视图" title="放大视图" onClick={() => zoom(scale * 1.25)}><Plus size={14} /></button>
          <button aria-label="适应屏幕" title="适应屏幕 · 双击还原" onClick={reset}><Maximize size={13} /></button>
        </div>
      )}
    </div>
  );
}
