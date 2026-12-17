"use client";

import type { Layer, LayoutDoc, RenderedLayers } from "@feiai/core/layout";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../icon";

type Pt = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };

const rad = (deg: number) => (deg * Math.PI) / 180;
const rot = (p: Pt, deg: number): Pt => {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};

/** 旋转后的外接矩形。 */
export function aabb(l: Rect & { rotation: number }): Rect {
  if (!l.rotation) return { x: l.x, y: l.y, w: l.w, h: l.h };
  const c = Math.abs(Math.cos(rad(l.rotation)));
  const s = Math.abs(Math.sin(rad(l.rotation)));
  const w = l.w * c + l.h * s;
  const h = l.w * s + l.h * c;
  return { x: l.x + l.w / 2 - w / 2, y: l.y + l.h / 2 - h / 2, w, h };
}

function union(rs: Rect[]): Rect | null {
  if (rs.length === 0) return null;
  const x = Math.min(...rs.map((r) => r.x));
  const y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
}

function contains(l: Layer, p: Pt): boolean {
  const c = { x: l.x + l.w / 2, y: l.y + l.h / 2 };
  const q = rot({ x: p.x - c.x, y: p.y - c.y }, -l.rotation);
  return Math.abs(q.x) <= l.w / 2 && Math.abs(q.y) <= l.h / 2;
}

/** 点到的最上面一个图层（跳过隐藏和锁定的）。 */
function hitTest(doc: LayoutDoc, p: Pt): Layer | undefined {
  for (let i = doc.layers.length - 1; i >= 0; i--) {
    const l = doc.layers[i]!;
    if (!l.hidden && !l.locked && contains(l, p)) return l;
  }
  return undefined;
}

/** 吸附：在候选线里找离 edges 最近的一条，返回修正量和命中的线。 */
function snap(edges: number[], lines: number[], threshold: number): { delta: number; at: number | null } {
  let best = { delta: 0, at: null as number | null, dist: threshold };
  for (const e of edges) {
    for (const g of lines) {
      const d = Math.abs(g - e);
      if (d < best.dist) best = { delta: g - e, at: g, dist: d };
    }
  }
  return { delta: best.delta, at: best.at };
}

function snapLines(doc: LayoutDoc, exclude: Set<string>) {
  const xs = [0, doc.width / 2, doc.width];
  const ys = [0, doc.height / 2, doc.height];
  for (const l of doc.layers) {
    if (l.hidden || exclude.has(l.id)) continue;
    const b = aabb(l);
    xs.push(b.x, b.x + b.w / 2, b.x + b.w);
    ys.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return { xs, ys };
}

const HANDLES: { id: string; hx: -1 | 0 | 1; hy: -1 | 0 | 1 }[] = [
  { id: "nw", hx: -1, hy: -1 },
  { id: "n", hx: 0, hy: -1 },
  { id: "ne", hx: 1, hy: -1 },
  { id: "e", hx: 1, hy: 0 },
  { id: "se", hx: 1, hy: 1 },
  { id: "s", hx: 0, hy: 1 },
  { id: "sw", hx: -1, hy: 1 },
  { id: "w", hx: -1, hy: 0 },
];

function cursorFor(hx: number, hy: number, rotation: number) {
  const a = ((Math.atan2(hy, hx) * 180) / Math.PI + rotation + 360) % 180;
  const cursors = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"];
  return cursors[Math.round(a / 45) % 4]!;
}

/** 图层的 SVG 片段只在内容变化时替换，拖动时只改外层的 translate。 */
const LayerSvg = memo(function LayerSvg({ svg, dx, dy }: { svg: string; dx: number; dy: number }) {
  return <g transform={dx || dy ? `translate(${dx} ${dy})` : undefined} dangerouslySetInnerHTML={{ __html: svg }} />;
});

export type Gesture = { begin: () => void; patch: (fn: (d: LayoutDoc) => LayoutDoc) => void; end: () => void };

interface Drag {
  ids: Set<string>;
  dx: number;
  dy: number;
}

export function Stage({
  doc,
  rendered,
  selection,
  interactive,
  onSelect,
  onCommit,
  gesture,
  onEditText,
  label,
}: {
  doc: LayoutDoc;
  rendered: RenderedLayers;
  selection: string[];
  /** false：只看（预览其他尺寸、没有编辑权限） */
  interactive: boolean;
  onSelect: (ids: string[]) => void;
  onCommit: (fn: (d: LayoutDoc) => LayoutDoc) => void;
  gesture: Gesture;
  onEditText: (id: string) => void;
  label: React.ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState({ w: 800, h: 600 });
  const [zoomMode, setZoomMode] = useState<number | "fit">("fit");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  const W = rendered.width;
  const H = rendered.height;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSpace({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSpace({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const pad = space.w < 520 ? 24 : 56;
  const fit = Math.max(0.05, Math.min((space.w - pad * 2) / W, (space.h - pad * 2) / H, 2));
  const z = zoomMode === "fit" ? fit : zoomMode;

  const toDoc = useCallback(
    (e: { clientX: number; clientY: number }): Pt => {
      const r = board.current!.getBoundingClientRect();
      return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z };
    },
    [z],
  );

  const byId = new Map(doc.layers.map((l) => [l.id, l]));
  const selected = selection.map((id) => byId.get(id)).filter((l): l is Layer => !!l);

  // ---------------------------------------------------------------- 移动 / 框选

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!interactive || e.button !== 0) return;
    const p0 = toDoc(e);
    const hit = hitTest(doc, p0);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);

    if (!hit) {
      // 空白处：框选
      const base = e.shiftKey ? selection : [];
      const move = (ev: PointerEvent) => {
        const p = toDoc(ev);
        const r = { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y) };
        setMarquee(r);
        const inside = doc.layers
          .filter((l) => !l.hidden && !l.locked)
          .filter((l) => {
            const b = aabb(l);
            return b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y;
          })
          .map((l) => l.id);
        onSelect([...new Set([...base, ...inside])]);
      };
      const up = () => {
        setMarquee(null);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
      };
      onSelect(base);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
      return;
    }

    if (e.shiftKey) {
      onSelect(selection.includes(hit.id) ? selection.filter((id) => id !== hit.id) : [...selection, hit.id]);
      if (selection.includes(hit.id)) return;
    } else if (!selection.includes(hit.id)) {
      onSelect([hit.id]);
    }
    const ids = new Set(
      (selection.includes(hit.id) || e.shiftKey ? [...new Set([...selection, hit.id])] : [hit.id]).filter((id) => !byId.get(id)?.locked),
    );
    const moving = doc.layers.filter((l) => ids.has(l.id));
    const box = union(moving.map(aabb))!;
    const lines = snapLines(doc, ids);
    const threshold = 6 / z;
    let moved = false;
    let last: Drag = { ids, dx: 0, dy: 0 };

    const move = (ev: PointerEvent) => {
      const p = toDoc(ev);
      let dx = p.x - p0.x;
      let dy = p.y - p0.y;
      if (!moved && Math.hypot(dx * z, dy * z) < 3) return;
      moved = true;
      if (ev.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      let gx: number | null = null;
      let gy: number | null = null;
      if (!ev.altKey) {
        const sx = snap([box.x + dx, box.x + dx + box.w / 2, box.x + dx + box.w], lines.xs, threshold);
        const sy = snap([box.y + dy, box.y + dy + box.h / 2, box.y + dy + box.h], lines.ys, threshold);
        dx += sx.delta;
        dy += sy.delta;
        gx = sx.at;
        gy = sy.at;
      }
      last = { ids, dx, dy };
      setDrag(last);
      setGuides({ x: gx, y: gy });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setDrag(null);
      setGuides({ x: null, y: null });
      if (!moved || (last.dx === 0 && last.dy === 0)) return;
      const { dx, dy } = last;
      onCommit((d) => ({
        ...d,
        layers: d.layers.map((l) => (ids.has(l.id) ? { ...l, x: Math.round((l.x + dx) * 2) / 2, y: Math.round((l.y + dy) * 2) / 2 } : l)),
      }));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  function onHover(e: React.PointerEvent<HTMLDivElement>) {
    if (!interactive || drag || marquee || e.buttons) return;
    setHover(hitTest(doc, toDoc(e))?.id ?? null);
  }

  function onDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!interactive) return;
    const hit = hitTest(doc, toDoc(e));
    if (hit?.type === "text") onEditText(hit.id);
  }

  // ---------------------------------------------------------------- 缩放 / 旋转

  function startResize(e: React.PointerEvent, l: Layer, hx: number, hy: number) {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const p0 = toDoc(e);
    const start = { ...l };
    const c0 = { x: l.x + l.w / 2, y: l.y + l.h / 2 };
    const lines = snapLines(doc, new Set([l.id]));
    const threshold = 6 / z;
    gesture.begin();

    const move = (ev: PointerEvent) => {
      const p = toDoc(ev);
      const d = rot({ x: p.x - p0.x, y: p.y - p0.y }, -start.rotation);
      const fromCenter = ev.altKey;
      const k = fromCenter ? 2 : 1;
      let w = hx ? Math.max(4, start.w + hx * d.x * k) : start.w;
      let h = hy ? Math.max(4, start.h + hy * d.y * k) : start.h;
      if (ev.shiftKey && hx && hy) {
        const s = Math.max(w / start.w, h / start.h);
        w = start.w * s;
        h = start.h * s;
      }
      let gx: number | null = null;
      let gy: number | null = null;
      // 没有旋转时，拖动的边吸附到参考线
      if (!start.rotation && !ev.shiftKey && !fromCenter) {
        if (hx) {
          const edge = hx > 0 ? start.x + w : start.x + start.w - w;
          const sx = snap([edge], lines.xs, threshold);
          if (sx.at !== null) {
            w += hx * sx.delta;
            gx = sx.at;
          }
        }
        if (hy) {
          const edge = hy > 0 ? start.y + h : start.y + start.h - h;
          const sy = snap([edge], lines.ys, threshold);
          if (sy.at !== null) {
            h += hy * sy.delta;
            gy = sy.at;
          }
        }
      }
      let c: Pt;
      if (fromCenter) {
        c = c0;
      } else {
        // 对边（对角）保持不动
        const fixed = rot({ x: (-hx * start.w) / 2, y: (-hy * start.h) / 2 }, start.rotation);
        const F = { x: c0.x + fixed.x, y: c0.y + fixed.y };
        const back = rot({ x: (-hx * w) / 2, y: (-hy * h) / 2 }, start.rotation);
        c = { x: F.x - back.x, y: F.y - back.y };
      }
      const r = (v: number) => Math.round(v * 2) / 2;
      gesture.patch((dd) => ({
        ...dd,
        layers: dd.layers.map((x) => (x.id === l.id ? { ...x, x: r(c.x - w / 2), y: r(c.y - h / 2), w: r(w), h: r(h) } : x)),
      }));
      setGuides({ x: gx, y: gy });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      setGuides({ x: null, y: null });
      gesture.end();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  function startRotate(e: React.PointerEvent, l: Layer) {
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const c = { x: l.x + l.w / 2, y: l.y + l.h / 2 };
    const angle = (p: Pt) => (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI;
    const a0 = angle(toDoc(e));
    const r0 = l.rotation;
    gesture.begin();
    const move = (ev: PointerEvent) => {
      let r = r0 + angle(toDoc(ev)) - a0;
      if (ev.shiftKey) r = Math.round(r / 15) * 15;
      else if (Math.abs(r - Math.round(r / 90) * 90) < 4) r = Math.round(r / 90) * 90;
      r = ((((Math.round(r * 10) / 10 + 180) % 360) + 360) % 360) - 180;
      gesture.patch((d) => ({ ...d, layers: d.layers.map((x) => (x.id === l.id ? { ...x, rotation: r } : x)) }));
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      gesture.end();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  // 图层变了（撤销、删除）之后，悬停框可能指向已经不存在的位置
  useEffect(() => setHover(null), [doc]);

  const offsetOf = (id: string) => (drag?.ids.has(id) ? { dx: drag.dx, dy: drag.dy } : { dx: 0, dy: 0 });
  const boxStyle = (l: Layer): React.CSSProperties => {
    const o = offsetOf(l.id);
    return {
      left: (l.x + o.dx) * z,
      top: (l.y + o.dy) * z,
      width: l.w * z,
      height: l.h * z,
      transform: l.rotation ? `rotate(${l.rotation}deg)` : undefined,
    };
  };
  const single = selected.length === 1 && !selected[0]!.locked ? selected[0]! : null;
  const hovered = hover && !selection.includes(hover) ? byId.get(hover) : undefined;
  const group =
    selected.length > 1
      ? union(selected.map((l) => {
          const o = offsetOf(l.id);
          return aabb({ ...l, x: l.x + o.dx, y: l.y + o.dy });
        }))
      : null;

  const zoomTo = (v: number | "fit") => setZoomMode(v === "fit" ? "fit" : Math.min(4, Math.max(0.1, v)));
  const steps = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4];

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-auto bg-canvas [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:20px_20px]"
        onWheel={(e) => {
          if (!(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          zoomTo(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
        }}
      >
        <div
          className="grid place-items-center"
          style={{ width: Math.max(space.w, W * z + pad * 2), height: Math.max(space.h, H * z + pad * 2) }}
        >
          <div
            ref={board}
            data-testid="artboard"
            onPointerDown={onPointerDown}
            onPointerMove={onHover}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={onDoubleClick}
            className={`relative shadow-float ${interactive ? "touch-none" : ""}`}
            style={{ width: W * z, height: H * z }}
          >
            <svg
              viewBox={`0 0 ${W} ${H}`}
              width="100%"
              height="100%"
              className="absolute inset-0 block"
              role="img"
              aria-label="排版预览"
            >
              <g dangerouslySetInnerHTML={{ __html: rendered.background }} />
              {rendered.layers.map((l) => {
                const o = offsetOf(l.id);
                return <LayerSvg key={l.id} svg={l.svg} dx={o.dx} dy={o.dy} />;
              })}
            </svg>

            {interactive && (
              <div className="pointer-events-none absolute inset-0" style={{ overflow: "visible" }}>
                {hovered && !hovered.hidden && (
                  <div className="absolute border border-accent/70" style={boxStyle(hovered)} />
                )}
                {selected.map((l) => (
                  <div
                    key={l.id}
                    data-testid="selection"
                    className={`absolute border-[1.5px] ${l.locked ? "border-dashed border-fg-3" : "border-accent"}`}
                    style={boxStyle(l)}
                  >
                    {single === l && !drag && (
                      <>
                        {HANDLES.map((hd) => (
                          <span
                            key={hd.id}
                            data-handle={hd.id}
                            onPointerDown={(e) => startResize(e, l, hd.hx, hd.hy)}
                            className="pointer-events-auto absolute size-[9px] rounded-[2px] border-[1.5px] border-accent bg-white"
                            style={{
                              left: `calc(${(hd.hx + 1) * 50}% - 4.5px)`,
                              top: `calc(${(hd.hy + 1) * 50}% - 4.5px)`,
                              cursor: cursorFor(hd.hx, hd.hy, l.rotation),
                            }}
                          />
                        ))}
                        <span
                          data-handle="rotate"
                          title="旋转（按住 Shift 每次 15°）"
                          onPointerDown={(e) => startRotate(e, l)}
                          className="pointer-events-auto absolute left-1/2 top-[-26px] size-[11px] -translate-x-1/2 cursor-grab rounded-full border-[1.5px] border-accent bg-white"
                        />
                        <span className="absolute left-1/2 top-[-15px] h-[11px] w-px -translate-x-1/2 bg-accent" />
                      </>
                    )}
                  </div>
                ))}
                {group && <div className="absolute border border-dashed border-accent" style={{ left: group.x * z, top: group.y * z, width: group.w * z, height: group.h * z }} />}
                {single && !drag && (
                  <span
                    className="absolute -translate-x-1/2 whitespace-nowrap rounded bg-accent px-1.5 py-px text-[10.5px] font-medium tabular-nums text-accent-fg"
                    style={{ left: (aabb(single).x + aabb(single).w / 2) * z, top: (aabb(single).y + aabb(single).h) * z + 8 }}
                  >
                    {Math.round(single.w)} × {Math.round(single.h)}
                    {single.rotation ? ` · ${Math.round(single.rotation)}°` : ""}
                  </span>
                )}
                {guides.x !== null && <div className="absolute top-0 h-full w-px bg-[#FF3B8E]" style={{ left: guides.x * z }} />}
                {guides.y !== null && <div className="absolute left-0 h-px w-full bg-[#FF3B8E]" style={{ top: guides.y * z }} />}
                {marquee && (
                  <div
                    className="absolute border border-accent bg-accent/10"
                    style={{ left: marquee.x * z, top: marquee.y * z, width: marquee.w * z, height: marquee.h * z }}
                  />
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-4 bottom-4 flex items-end justify-between gap-3">
        <div className="glass-sm pointer-events-auto min-w-0 rounded-full px-3.5 py-1.5 text-[11.5px] text-fg-2">
          {label}
        </div>
        <div className="glass-sm pointer-events-auto flex items-center gap-0.5 rounded-full p-1">
          <button
            type="button"
            aria-label="缩小"
            onClick={() => zoomTo([...steps].reverse().find((s) => s < z - 0.001) ?? 0.1)}
            className="grid size-7 place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            <span className="text-base leading-none">−</span>
          </button>
          <button
            type="button"
            onClick={() => zoomTo(zoomMode === "fit" ? 1 : "fit")}
            title={zoomMode === "fit" ? "切换到 100%" : "适应窗口"}
            className="h-7 min-w-[48px] rounded-full px-1 text-[11.5px] tabular-nums text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            {Math.round(z * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大"
            onClick={() => zoomTo(steps.find((s) => s > z + 0.001) ?? 4)}
            className="grid size-7 place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            <Icon name="plus" size={13} />
          </button>
          <button
            type="button"
            aria-label="适应窗口"
            title="适应窗口"
            onClick={() => zoomTo("fit")}
            className={`grid size-7 place-items-center rounded-full transition-colors hover:bg-hover hover:text-fg ${zoomMode === "fit" ? "bg-pill-active text-fg" : "text-fg-2"}`}
          >
            <Icon name="fit" size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
