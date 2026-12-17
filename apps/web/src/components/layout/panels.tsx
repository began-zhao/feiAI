"use client";

import {
  LAYOUT_FONTS,
  LAYOUT_VARS,
  WEIGHT_NAMES,
  fillText,
  fontFamily,
  layerSummary,
  nearestWeight,
  newImageLayer,
  textVars,
  type Fill,
  type ImageLayer,
  type Layer,
  type LayoutDoc,
  type PinX,
  type PinY,
  type ProductData,
  type RenderIssue,
  type Shadow,
  type ShapeLayer,
  type Stroke,
  type TextLayer,
} from "@feiai/core/layout";
import { useRef, useState } from "react";
import { Icon, type IconName } from "../icon";
import { CollapsibleSection, ColorField, EffectRow, FontSelect, Grid2, IconButton, NumberField, Section, Seg, Switch } from "./controls";
import { ELEMENT_PRESETS } from "./presets";

export type Update = (fn: (d: LayoutDoc) => LayoutDoc, key?: string) => void;

export function patchLayer<L extends Layer>(update: Update, id: string, patch: Partial<L>, key?: string) {
  update((d) => ({ ...d, layers: d.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) }), key && `${id}.${key}`);
}

export function layerIcon(l: Layer): IconName {
  if (l.type === "text") return "type";
  if (l.type === "image") return l.source.kind === "cutout" ? "box" : "image";
  return l.shape === "ellipse" ? "circle" : "square";
}

/** 上传一张图片（PNG/JPG/WebP），返回上传记录。 */
export async function uploadImage(file: File): Promise<{ id: string; url: string; width: number | null; height: number | null }> {
  const form = new FormData();
  form.set("file", file);
  const res = await fetch("/api/uploads", { method: "POST", body: form });
  const json = (await res.json().catch(() => ({}))) as { error?: string; id: string; url: string; width: number | null; height: number | null };
  if (!res.ok) throw new Error(json.error ?? `上传失败（${res.status}）`);
  return json;
}

// ---------------------------------------------------------------- 图层列表

export function LayersPanel({
  doc,
  selection,
  boardFocused,
  onSelect,
  update,
  readOnly,
}: {
  doc: LayoutDoc;
  selection: string[];
  boardFocused?: boolean;
  onSelect: (ids: string[]) => void;
  update: Update;
  readOnly: boolean;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; above: boolean } | null>(null);
  const dragId = useRef<string | null>(null);
  const rows = [...doc.layers].reverse();
  const isBoardActive = boardFocused ?? selection.length === 0;

  const move = (id: string, target: string, above: boolean) => {
    if (id === target) return;
    update((d) => {
      const layers = d.layers.filter((l) => l.id !== id);
      const moving = d.layers.find((l) => l.id === id)!;
      const ti = layers.findIndex((l) => l.id === target);
      // 列表是倒序显示的：放在某行「上面」= 在数组里排在它后面
      layers.splice(above ? ti + 1 : ti, 0, moving);
      return { ...d, layers };
    });
  };

  return (
    <div className="flex flex-col p-2">
      {/* 画板根节点（对齐 Figma Frame 直觉，随时一键回到画板与示例商品设置） */}
      <button
        type="button"
        aria-pressed={isBoardActive}
        onClick={() => onSelect([])}
        className={`mb-1.5 flex h-[34px] items-center gap-2 rounded-xl px-2 text-left text-[12.5px] transition-colors ${
          isBoardActive ? "bg-pill-active font-medium text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
        }`}
      >
        <Icon name="artboard" size={14} className={isBoardActive ? "text-fg" : "text-fg-3"} />
        <span className="min-w-0 flex-1 truncate">画板</span>
        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-fg-3">
          {doc.width}×{doc.height}
        </span>
      </button>
      <div className="mb-1.5 h-px bg-line" />

      {rows.length === 0 ? (
        <p className="px-2 py-8 text-center text-xs leading-relaxed text-fg-3">还没有图层。到「元素」里添加文字、标签或图片。</p>
      ) : (
        <ul aria-label="图层" className="flex flex-col gap-0.5">
      {rows.map((l) => {
        const active = selection.includes(l.id);
        const vars = l.type === "text" ? textVars(l.text) : [];
        return (
          <li
            key={l.id}
            draggable={!readOnly && renaming !== l.id}
            onDragStart={(e) => {
              dragId.current = l.id;
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => {
              if (!dragId.current) return;
              e.preventDefault();
              const r = e.currentTarget.getBoundingClientRect();
              setDropAt({ id: l.id, above: e.clientY < r.top + r.height / 2 });
            }}
            onDragLeave={() => setDropAt((d) => (d?.id === l.id ? null : d))}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId.current && dropAt) move(dragId.current, dropAt.id, dropAt.above);
              dragId.current = null;
              setDropAt(null);
            }}
            onDragEnd={() => {
              dragId.current = null;
              setDropAt(null);
            }}
            className={`group relative flex h-[34px] items-center gap-2 rounded-xl pl-2 pr-1 text-[12.5px] transition-colors ${
              active ? "bg-pill-active font-medium text-fg" : "text-fg-btn hover:bg-hover"
            } ${l.hidden ? "opacity-50" : ""}`}
          >
            {dropAt?.id === l.id && (
              <span className={`pointer-events-none absolute inset-x-1 h-0.5 rounded bg-cta-bg ${dropAt.above ? "-top-px" : "-bottom-px"}`} />
            )}
            <button
              type="button"
              onClick={(e) => onSelect(e.shiftKey ? (active ? selection.filter((x) => x !== l.id) : [...selection, l.id]) : [l.id])}
              onDoubleClick={() => !readOnly && setRenaming(l.id)}
              aria-pressed={active}
              title={layerSummary(l)}
              className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
            >
              <Icon name={layerIcon(l)} size={14} className={active ? "text-fg" : "text-fg-3"} />
              {renaming === l.id ? (
                <input
                  autoFocus
                  defaultValue={l.name}
                  maxLength={30}
                  aria-label="图层名称"
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v && v !== l.name) patchLayer(update, l.id, { name: v });
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="h-6 min-w-0 flex-1 rounded-lg border border-border-strong bg-card px-1.5 text-xs outline-none"
                />
              ) : (
                <span className="min-w-0 flex-1 truncate">{l.name || layerSummary(l)}</span>
              )}
            </button>
            {vars.length > 0 && renaming !== l.id && (
              <span
                title={`绑定商品数据：${vars.join("、")}`}
                className="inline-flex max-w-[84px] shrink-0 items-center gap-0.5 truncate text-[11px] text-accent-text"
              >
                <Icon name="link" size={11} />
                <span className="truncate">{vars[0]}</span>
              </span>
            )}
            {l.type === "image" && l.source.kind !== "upload" && renaming !== l.id && (
              <span className="shrink-0 text-[11px] text-fg-3">随 SKU</span>
            )}
            <span className={`flex shrink-0 ${l.hidden || l.locked ? "" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}>
              <IconButton
                icon={l.locked ? "lock" : "unlock"}
                label={l.locked ? "解锁" : "锁定"}
                size={24}
                disabled={readOnly}
                onClick={() => patchLayer(update, l.id, { locked: !l.locked || undefined })}
              />
              <IconButton
                icon={l.hidden ? "eyeOff" : "eye"}
                label={l.hidden ? "显示" : "隐藏"}
                size={24}
                disabled={readOnly}
                onClick={() => patchLayer(update, l.id, { hidden: !l.hidden || undefined })}
              />
            </span>
          </li>
        );
      })}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 元素

export function ElementsPanel({
  onAdd,
  onUpload,
  uploading,
}: {
  onAdd: (presetId: string) => void;
  onUpload: (file: File) => void;
  uploading: boolean;
}) {
  const file = useRef<HTMLInputElement>(null);
  const groups = ["文字", "标签", "图片", "形状"] as const;
  return (
    <div className="flex flex-col gap-4 p-3">
      {groups.map((g) => (
        <section key={g}>
          <h3 className="mb-2 px-1 text-xs font-medium text-fg-2">{g}</h3>
          <div className="grid grid-cols-2 gap-1.5">
            {ELEMENT_PRESETS.filter((p) => p.group === g).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onAdd(p.id)}
                className="flex h-10 min-w-0 items-center gap-2 rounded-xl border border-border bg-card px-2.5 text-left text-xs text-fg-btn transition-colors hover:border-border-strong hover:bg-hover hover:text-fg"
              >
                <Icon name={p.icon} size={14} className="text-fg-3" />
                <span className="truncate">{p.label}</span>
              </button>
            ))}
            {g === "图片" && (
              <>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => file.current?.click()}
                  className="flex h-10 min-w-0 items-center gap-2 rounded-xl border border-dashed border-border px-2.5 text-left text-xs text-fg-btn transition-colors hover:border-border-strong hover:bg-hover hover:text-fg disabled:opacity-50"
                >
                  <Icon name="upload" size={14} className="text-fg-3" />
                  <span className="truncate">{uploading ? "上传中…" : "上传 Logo / 图片"}</span>
                </button>
                <input
                  ref={file}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) onUpload(f);
                  }}
                />
              </>
            )}
          </div>
        </section>
      ))}
      <p className="px-1 text-[11.5px] leading-relaxed text-fg-3">
        文字里写 <code className="rounded bg-chip px-1">{"{商品名}"}</code> 这样的变量，导出时按每个 SKU 自动替换；变量没有值时，这个图层自动隐藏。
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- 属性

const ISSUE_TEXT: Record<RenderIssue["kind"], (d?: string) => string> = {
  truncated: () => "文字放不下，已截断。可以把文本框拉大、调小字号，或者打开「自动缩小」。",
  shrunk: (d) => `文字较长，已自动缩小到 ${d} px。`,
  "missing-glyphs": (d) => `字体里没有这些字：${d}，导出时会空出来，建议换个写法。`,
  "no-image": () => "示例里没有这张图，先在右侧「预览数据」选一个示例商品和主图。",
  "font-loading": () => "字体加载中…",
  empty: () => "示例商品的这个变量是空的；导出时这个图层会自动隐藏。",
};

export function IssueNotes({ issues }: { issues: RenderIssue[] }) {
  const shown = issues.filter((i) => i.kind !== "font-loading");
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5 border-b border-line px-4 py-3">
      {shown.map((i) => (
        <p
          key={i.kind}
          className={`flex gap-1.5 text-[11.5px] leading-relaxed ${i.kind === "shrunk" || i.kind === "empty" ? "text-fg-2" : "text-accent-text"}`}
        >
          <Icon name="alert" size={13} className="mt-0.5" />
          {ISSUE_TEXT[i.kind](i.detail)}
        </p>
      ))}
    </div>
  );
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const GRADIENT_DIRS: { angle: number; label: string; glyph: string }[] = [
  { angle: 90, label: "从上到下", glyph: "↓" },
  { angle: 0, label: "从左到右", glyph: "→" },
  { angle: 135, label: "左上到右下", glyph: "↘" },
  { angle: 270, label: "从下到上", glyph: "↑" },
];

export function FillField({
  label,
  fill,
  onChange,
  palette,
  onAddToPalette,
}: {
  label: string;
  fill: Fill;
  onChange: (f: Fill, key: string) => void;
  palette: string[];
  onAddToPalette: (c: string) => void;
}) {
  const gradient = !!fill.color2;
  const angle = fill.angle ?? 90;
  const opacity2 = fill.opacity2 ?? 1;
  const previewCss = gradient
    ? `linear-gradient(${angle + 90}deg, ${fill.color}, ${hexToRgba(fill.color2!, opacity2)})`
    : fill.color;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <ColorField
            label={gradient ? `${label}起点` : label}
            value={fill.color}
            onChange={(c) => onChange({ ...fill, color: c }, "fill.color")}
            palette={palette}
            onAddToPalette={onAddToPalette}
          />
        </div>
        <div role="radiogroup" aria-label={`${label}模式`} className="flex h-8 shrink-0 items-center gap-0.5 rounded-xl border border-border bg-pill p-0.5 text-[11px]">
          <button
            type="button"
            role="radio"
            aria-checked={!gradient}
            onClick={() => onChange({ color: fill.color }, "fill.gradient")}
            className={`h-full rounded-lg px-2 font-medium transition-colors ${!gradient ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"}`}
          >
            纯色
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={gradient}
            onClick={() => onChange({ ...fill, color2: fill.color2 ?? fill.color, angle: fill.angle ?? 90 }, "fill.gradient")}
            className={`h-full rounded-lg px-2 font-medium transition-colors ${gradient ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"}`}
          >
            渐变
          </button>
        </div>
      </div>

      {gradient && (
        <div className="flex flex-col gap-2 rounded-xl border border-border/80 bg-bg/40 p-2">
          <div className="checker h-2.5 w-full overflow-hidden rounded-full border border-border/80">
            <div className="size-full" style={{ background: previewCss }} />
          </div>
          <ColorField
            label="渐变终点"
            value={fill.color2!}
            onChange={(c) => onChange({ ...fill, color2: c }, "fill.color2")}
            palette={palette}
            onAddToPalette={onAddToPalette}
          />
          <div className="flex items-center gap-1">
            {GRADIENT_DIRS.map((d) => {
              const active = ((angle % 360) + 360) % 360 === d.angle;
              return (
                <button
                  key={d.angle}
                  type="button"
                  title={`${d.label}（${d.angle}°）`}
                  aria-label={d.label}
                  onClick={() => onChange({ ...fill, angle: d.angle }, "fill.angle")}
                  className={`grid h-7 flex-1 place-items-center rounded-lg border text-xs transition-colors ${
                    active ? "border-cta-bg bg-pill-active text-fg" : "border-border bg-card text-fg-3 hover:border-border-strong hover:text-fg"
                  }`}
                >
                  {d.glyph}
                </button>
              );
            })}
          </div>
          <Grid2>
            <NumberField label="角度" suffix="°" value={angle} min={-360} max={360} onChange={(v) => onChange({ ...fill, angle: v ?? 0 }, "fill.angle")} />
            <NumberField
              label="终点不透明"
              suffix="%"
              value={Math.round(opacity2 * 100)}
              min={0}
              max={100}
              onChange={(v) => onChange({ ...fill, opacity2: v === undefined || v >= 100 ? undefined : v / 100 }, "fill.opacity2")}
            />
          </Grid2>
        </div>
      )}
    </div>
  );
}

function StrokeFields({ stroke, onChange, palette, onAddToPalette }: { stroke: Stroke; onChange: (s: Stroke, key: string) => void; palette: string[]; onAddToPalette: (c: string) => void }) {
  return (
    <div className="grid grid-cols-[1fr_96px] gap-2">
      <ColorField label="描边颜色" value={stroke.color} onChange={(c) => onChange({ ...stroke, color: c }, "stroke.color")} palette={palette} onAddToPalette={onAddToPalette} />
      <NumberField label="粗细" value={stroke.width} min={0} max={200} onChange={(v) => onChange({ ...stroke, width: v ?? 0 }, "stroke.width")} />
    </div>
  );
}

function ShadowFields({ shadow, onChange, palette, onAddToPalette }: { shadow: Shadow; onChange: (s: Shadow, key: string) => void; palette: string[]; onAddToPalette: (c: string) => void }) {
  return (
    <>
      <div className="grid grid-cols-[1fr_96px] gap-2">
        <ColorField label="阴影颜色" value={shadow.color} onChange={(c) => onChange({ ...shadow, color: c }, "shadow.color")} palette={palette} onAddToPalette={onAddToPalette} />
        <NumberField label="浓度" suffix="%" value={Math.round(shadow.opacity * 100)} min={0} max={100} onChange={(v) => onChange({ ...shadow, opacity: (v ?? 0) / 100 }, "shadow.opacity")} />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <NumberField label="模糊" value={shadow.blur} min={0} max={400} onChange={(v) => onChange({ ...shadow, blur: v ?? 0 }, "shadow.blur")} />
        <NumberField label="X" value={shadow.x} min={-1000} max={1000} onChange={(v) => onChange({ ...shadow, x: v ?? 0 }, "shadow.x")} />
        <NumberField label="Y" value={shadow.y} min={-1000} max={1000} onChange={(v) => onChange({ ...shadow, y: v ?? 0 }, "shadow.y")} />
      </div>
    </>
  );
}

const PIN_GRID: { x: PinX; y: PinY; label: string }[] = [
  { x: "left", y: "top", label: "左上" },
  { x: "center", y: "top", label: "上" },
  { x: "right", y: "top", label: "右上" },
  { x: "left", y: "middle", label: "左" },
  { x: "center", y: "middle", label: "中间" },
  { x: "right", y: "middle", label: "右" },
  { x: "left", y: "bottom", label: "左下" },
  { x: "center", y: "bottom", label: "下" },
  { x: "right", y: "bottom", label: "右下" },
];

function PinFields({ l, update }: { l: Layer; update: Update }) {
  const sx = l.pinX === "stretch";
  const sy = l.pinY === "stretch";
  const xShort = { left: "靠左", center: "居中", right: "靠右", stretch: "横向铺满" }[l.pinX];
  const yShort = { top: "靠上", middle: "居中", bottom: "靠下", stretch: "纵向铺满" }[l.pinY];
  return (
    <CollapsibleSection title="换尺寸约束" summary={`${xShort} · ${yShort}`}>
      <div className="flex items-start gap-3">
        <div role="radiogroup" aria-label="锚点" className="grid shrink-0 grid-cols-3 gap-1.5 rounded-xl border border-border bg-card p-2">
          {PIN_GRID.map((p) => {
            const on = (sx || l.pinX === p.x) && (sy || l.pinY === p.y);
            return (
              <button
                key={p.label}
                type="button"
                role="radio"
                aria-checked={l.pinX === p.x && l.pinY === p.y}
                aria-label={`锚定${p.label}`}
                title={`锚定${p.label}`}
                onClick={() => patchLayer(update, l.id, { pinX: sx ? "stretch" : p.x, pinY: sy ? "stretch" : p.y })}
                className={`size-4 rounded-[4px] transition-colors ${on ? "bg-cta-bg shadow-xs" : "bg-pill hover:bg-hover"}`}
              />
            );
          })}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-[11.5px] text-fg-2">
            <span>横向铺满</span>
            <Switch checked={sx} label="横向铺满" onChange={(v) => patchLayer(update, l.id, { pinX: v ? "stretch" : "left" })} />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-2 text-[11.5px] text-fg-2">
            <span>纵向铺满</span>
            <Switch checked={sy} label="纵向铺满" onChange={(v) => patchLayer(update, l.id, { pinY: v ? "stretch" : "top" })} />
          </label>
          <p className="text-[11px] leading-relaxed text-fg-3">导出 3:4 / 9:16 等其他尺寸时按此规则自动重排。</p>
        </div>
      </div>
    </CollapsibleSection>
  );
}

function align(update: Update, ids: string[], doc: LayoutDoc, mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") {
  const ls = doc.layers.filter((l) => ids.includes(l.id));
  if (ls.length === 0) return;
  // 一个图层对齐到画板，多个图层对齐到它们的外接框
  const frame =
    ls.length === 1
      ? { x: 0, y: 0, w: doc.width, h: doc.height }
      : (() => {
          const x = Math.min(...ls.map((l) => l.x));
          const y = Math.min(...ls.map((l) => l.y));
          return { x, y, w: Math.max(...ls.map((l) => l.x + l.w)) - x, h: Math.max(...ls.map((l) => l.y + l.h)) - y };
        })();
  update((d) => ({
    ...d,
    layers: d.layers.map((l) => {
      if (!ids.includes(l.id) || l.locked) return l;
      const r = (v: number) => Math.round(v * 2) / 2;
      switch (mode) {
        case "left":
          return { ...l, x: r(frame.x) };
        case "hcenter":
          return { ...l, x: r(frame.x + (frame.w - l.w) / 2) };
        case "right":
          return { ...l, x: r(frame.x + frame.w - l.w) };
        case "top":
          return { ...l, y: r(frame.y) };
        case "vcenter":
          return { ...l, y: r(frame.y + (frame.h - l.h) / 2) };
        case "bottom":
          return { ...l, y: r(frame.y + frame.h - l.h) };
      }
    }),
  }));
}

/** 等距分布：两端的图层不动，中间的按位置排序后让间距相等（至少三个图层）。 */
function distribute(update: Update, ids: string[], doc: LayoutDoc, axis: "x" | "y") {
  const size = axis === "x" ? "w" : "h";
  const ls = doc.layers.filter((l) => ids.includes(l.id)).sort((a, b) => a[axis] - b[axis]);
  if (ls.length < 3) return;
  const start = Math.min(...ls.map((l) => l[axis]));
  const end = Math.max(...ls.map((l) => l[axis] + l[size]));
  const gap = (end - start - ls.reduce((s, l) => s + l[size], 0)) / (ls.length - 1);
  const pos = new Map<string, number>();
  let at = start;
  for (const l of ls) {
    pos.set(l.id, Math.round(at * 2) / 2);
    at += l[size] + gap;
  }
  update((d) => ({
    ...d,
    layers: d.layers.map((l) => (pos.has(l.id) && !l.locked ? { ...l, [axis]: pos.get(l.id)! } : l)),
  }));
}

function AlignBar({ ids, doc, update }: { ids: string[]; doc: LayoutDoc; update: Update }) {
  const items: { mode: Parameters<typeof align>[3]; icon: IconName; label: string }[] = [
    { mode: "left", icon: "alignLeft", label: "左对齐" },
    { mode: "hcenter", icon: "alignCenter", label: "水平居中" },
    { mode: "right", icon: "alignRight", label: "右对齐" },
    { mode: "top", icon: "alignTop", label: "顶部对齐" },
    { mode: "vcenter", icon: "alignMiddle", label: "垂直居中" },
    { mode: "bottom", icon: "alignBottom", label: "底部对齐" },
  ];
  return (
    <div className="flex items-center justify-between rounded-xl border border-border bg-pill p-0.5">
      {items.map((it) => (
        <IconButton key={it.mode} icon={it.icon} label={ids.length > 1 ? it.label : `${it.label}（相对画板）`} onClick={() => align(update, ids, doc, it.mode)} />
      ))}
      {ids.length > 2 && (
        <>
          <IconButton icon="distributeH" label="水平等距分布" onClick={() => distribute(update, ids, doc, "x")} />
          <IconButton icon="distributeV" label="垂直等距分布" onClick={() => distribute(update, ids, doc, "y")} />
        </>
      )}
    </div>
  );
}

export function LayerProps({
  layer: l,
  doc,
  update,
  product,
  issues,
  onUpload,
  uploading,
  onDelete,
}: {
  layer: Layer;
  doc: LayoutDoc;
  update: Update;
  product: ProductData;
  issues: RenderIssue[];
  onUpload: (file: File, replace: string) => void;
  uploading: boolean;
  onDelete?: () => void;
}) {
  const palette = doc.palette;
  const addToPalette = (c: string) => update((d) => ({ ...d, palette: [...d.palette, c].slice(0, 16) }));
  const set = (patch: Partial<Layer>, key?: string) => patchLayer(update, l.id, patch, key);

  return (
    <>
      {/* 紧凑单行图层身份 + 快捷锁定/隐藏/删除 + 对齐条 */}
      <div className="flex flex-col gap-2.5 border-b border-line px-4 py-3">
        <div className="flex items-center gap-1.5">
          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-pill text-fg-2">
            <Icon name={layerIcon(l)} size={13} />
          </span>
          <input
            aria-label="图层名称"
            value={l.name}
            maxLength={30}
            onChange={(e) => set({ name: e.target.value }, "name")}
            className="h-7 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 text-xs font-semibold text-fg outline-none transition-colors hover:border-border focus:border-border-strong focus:bg-card"
          />
          <IconButton
            icon={l.locked ? "lock" : "unlock"}
            label={l.locked ? "解锁图层" : "锁定图层"}
            active={l.locked}
            size={26}
            onClick={() => set({ locked: !l.locked || undefined })}
          />
          <IconButton
            icon={l.hidden ? "eyeOff" : "eye"}
            label={l.hidden ? "显示图层" : "隐藏图层"}
            active={l.hidden}
            size={26}
            onClick={() => set({ hidden: !l.hidden || undefined })}
          />
          {onDelete && (
            <button
              type="button"
              aria-label="删除图层"
              title="删除图层（Delete）"
              onClick={onDelete}
              className="grid size-[26px] shrink-0 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-danger-soft hover:text-danger"
            >
              <Icon name="trash" size={14} />
            </button>
          )}
        </div>
        <AlignBar ids={[l.id]} doc={doc} update={update} />
      </div>

      <IssueNotes issues={issues} />
      {l.type === "text" && <TextProps l={l} update={update} product={product} palette={palette} addToPalette={addToPalette} />}
      {l.type === "image" && <ImageProps l={l} update={update} palette={palette} addToPalette={addToPalette} onUpload={onUpload} uploading={uploading} />}
      {l.type === "shape" && <ShapeProps l={l} update={update} palette={palette} addToPalette={addToPalette} />}

      <CollapsibleSection
        title="位置与尺寸"
        summary={`${Math.round(l.x)}, ${Math.round(l.y)} · ${Math.round(l.w)}×${Math.round(l.h)}`}
      >
        <Grid2>
          <NumberField label="X" value={l.x} onChange={(v) => set({ x: v ?? 0 }, "x")} />
          <NumberField label="Y" value={l.y} onChange={(v) => set({ y: v ?? 0 }, "y")} />
          <NumberField label="W" value={l.w} min={1} onChange={(v) => set({ w: v ?? 1 }, "w")} />
          <NumberField label="H" value={l.h} min={1} onChange={(v) => set({ h: v ?? 1 }, "h")} />
          <NumberField label="旋转" suffix="°" value={l.rotation} min={-180} max={180} digits={1} onChange={(v) => set({ rotation: v ?? 0 }, "rotation")} />
          <NumberField label="不透明" suffix="%" value={Math.round(l.opacity * 100)} min={0} max={100} onChange={(v) => set({ opacity: (v ?? 100) / 100 }, "opacity")} />
        </Grid2>
      </CollapsibleSection>
      <PinFields l={l} update={update} />
    </>
  );
}

function TextProps({
  l,
  update,
  product,
  palette,
  addToPalette,
}: {
  l: TextLayer;
  update: Update;
  product: ProductData;
  palette: string[];
  addToPalette: (c: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const set = (patch: Partial<TextLayer>, key?: string) => patchLayer(update, l.id, patch, key);
  const fam = fontFamily(l.font);
  const filled = fillText(l.text, product);
  const vars = textVars(l.text);

  const insert = (key: string) => {
    const el = ref.current;
    const token = `{${key}}`;
    const start = el?.selectionStart ?? l.text.length;
    const end = el?.selectionEnd ?? l.text.length;
    const text = l.text.slice(0, start) + token + l.text.slice(end);
    set({ text });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <>
      <Section title="内容与动态字段">
        <textarea
          ref={ref}
          id="layer-text-input"
          aria-label="文字内容"
          value={l.text}
          rows={2}
          maxLength={500}
          onChange={(e) => set({ text: e.target.value }, "text")}
          className="min-h-[58px] w-full resize-y rounded-xl border border-border bg-card px-2.5 py-2 text-[12.5px] leading-relaxed text-fg outline-none transition-colors focus:border-border-strong"
        />
        <div className="flex flex-wrap gap-1">
          {LAYOUT_VARS.map((v) => (
            <button
              key={v.key}
              type="button"
              onClick={() => insert(v.key)}
              title={`插入 {${v.key}}`}
              className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] transition-colors ${
                vars.includes(v.key) ? "bg-accent-soft font-medium text-accent-text" : "bg-pill text-fg-2 hover:bg-hover hover:text-fg"
              }`}
            >
              <Icon name="plus" size={9} strokeWidth={2.4} />
              {v.label}
            </button>
          ))}
        </div>
        {vars.length > 0 && (
          <p className="rounded-xl border border-accent-line/60 bg-accent-soft/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-fg-2">
            <span className="mr-1 inline-flex items-center gap-1 font-medium text-accent-text">
              <Icon name="link" size={11} />
              随 SKU 替换
            </span>
            {filled.empty ? <span className="text-fg-3">（当前示例为空，导出将自动隐藏）</span> : filled.text}
          </p>
        )}
      </Section>

      <Section title="排版与字体">
        <FontSelect
          fonts={LAYOUT_FONTS}
          value={l.font}
          onChange={(fontId) => {
            const f = fontFamily(fontId);
            set({ font: f.id, weight: nearestWeight(f, l.weight) });
          }}
        />
        {fam.weights.length > 1 && (
          <Seg
            label="字重"
            value={nearestWeight(fam, l.weight)}
            options={fam.weights.map((w) => ({ value: w, label: WEIGHT_NAMES[w] ?? String(w) }))}
            onChange={(w) => set({ weight: w })}
          />
        )}
        <Grid2>
          <NumberField label="字号" value={l.size} min={4} max={2000} onChange={(v) => set({ size: v ?? 12 }, "size")} />
          <NumberField label="行高" value={l.lineHeight} min={0.6} max={4} step={0.05} digits={2} onChange={(v) => set({ lineHeight: v ?? 1.25 }, "lineHeight")} />
          <NumberField
            label="字距"
            suffix="%"
            value={Math.round(l.letterSpacing * 100)}
            min={-50}
            max={200}
            onChange={(v) => set({ letterSpacing: (v ?? 0) / 100 }, "letterSpacing")}
          />
          <NumberField label="最多行" value={l.maxLines} placeholder="不限" min={1} max={50} onChange={(v) => set({ maxLines: v })} />
        </Grid2>
        <ColorField label="文字颜色" value={l.color} onChange={(c) => set({ color: c }, "color")} palette={palette} onAddToPalette={addToPalette} />
        <Grid2>
          <Seg
            label="水平对齐"
            value={l.align}
            onChange={(v) => set({ align: v })}
            options={[
              { value: "left", label: "左对齐", icon: "alignLeft" },
              { value: "center", label: "居中", icon: "alignCenter" },
              { value: "right", label: "右对齐", icon: "alignRight" },
            ]}
          />
          <Seg
            label="垂直对齐"
            value={l.valign}
            onChange={(v) => set({ valign: v })}
            options={[
              { value: "top", label: "顶部", icon: "alignTop" },
              { value: "middle", label: "垂直居中", icon: "alignMiddle" },
              { value: "bottom", label: "底部", icon: "alignBottom" },
            ]}
          />
        </Grid2>
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div role="radiogroup" aria-label="装饰线" className="flex h-7 items-center gap-0.5 rounded-xl border border-border bg-pill p-0.5 text-[11px]">
            {(
              [
                ["none", "无", ""],
                ["underline", "U", "underline"],
                ["line-through", "S", "line-through"],
              ] as const
            ).map(([val, glyph, deco]) => {
              const active = (l.decoration ?? "none") === val;
              return (
                <button
                  key={val}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={val === "none" ? "无装饰线" : val === "underline" ? "下划线" : "删除线"}
                  onClick={() => set({ decoration: val === "none" ? undefined : val })}
                  className={`grid h-full min-w-7 place-items-center rounded-lg px-2 font-medium transition-colors ${deco} ${
                    active ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  {glyph}
                </button>
              );
            })}
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-fg-2" title="文字放不下时逐步缩小字号至最小字号">
            <span>自动缩字</span>
            <Switch checked={l.minSize !== undefined} label="放不下时自动缩小" onChange={(v) => set({ minSize: v ? Math.max(4, Math.round(l.size * 0.6)) : undefined })} />
          </label>
        </div>
        {l.minSize !== undefined && (
          <NumberField label="最小字号" suffix="px" value={l.minSize} min={4} max={l.size} onChange={(v) => set({ minSize: v ?? Math.round(l.size * 0.6) }, "minSize")} />
        )}
      </Section>

      <Section title="外观效果">
        <div className="flex flex-col gap-1.5">
          <EffectRow
            title="文字底色"
            on={!!l.box}
            onToggle={(v) =>
              set({
                box: v ? { fill: { color: "#E5484D" }, radius: Math.round(l.size * 0.5), padX: Math.round(l.size * 0.6), padY: Math.round(l.size * 0.25), hug: true } : undefined,
              })
            }
          >
            {l.box && (
              <>
                <Seg
                  label="底色范围"
                  value={l.box.hug ? "hug" : "fill"}
                  onChange={(v) => set({ box: { ...l.box!, hug: v === "hug" } })}
                  options={[
                    { value: "hug", label: "包住文字" },
                    { value: "fill", label: "铺满图层" },
                  ]}
                />
                <FillField label="底色" fill={l.box.fill} onChange={(f, k) => set({ box: { ...l.box!, fill: f } }, k)} palette={palette} onAddToPalette={addToPalette} />
                <div className="grid grid-cols-3 gap-1.5">
                  <NumberField label="圆角" value={l.box.radius} min={0} onChange={(v) => set({ box: { ...l.box!, radius: v ?? 0 } }, "box.radius")} />
                  <NumberField label="左右" value={l.box.padX} min={0} onChange={(v) => set({ box: { ...l.box!, padX: v ?? 0 } }, "box.padX")} />
                  <NumberField label="上下" value={l.box.padY} min={0} onChange={(v) => set({ box: { ...l.box!, padY: v ?? 0 } }, "box.padY")} />
                </div>
              </>
            )}
          </EffectRow>

          <EffectRow
            title="文字描边"
            on={!!l.stroke}
            onToggle={(v) => set({ stroke: v ? { color: "#FFFFFF", width: Math.max(1, Math.round(l.size * 0.06)) } : undefined })}
          >
            {l.stroke && <StrokeFields stroke={l.stroke} onChange={(s, k) => set({ stroke: s }, k)} palette={palette} onAddToPalette={addToPalette} />}
          </EffectRow>

          <EffectRow
            title="投影阴影"
            on={!!l.shadow}
            onToggle={(v) => set({ shadow: v ? { color: "#000000", opacity: 0.3, blur: Math.round(l.size * 0.2), x: 0, y: Math.round(l.size * 0.08) } : undefined })}
          >
            {l.shadow && <ShadowFields shadow={l.shadow} onChange={(s, k) => set({ shadow: s }, k)} palette={palette} onAddToPalette={addToPalette} />}
          </EffectRow>
        </div>
      </Section>
    </>
  );
}

function ImageProps({
  l,
  update,
  palette,
  addToPalette,
  onUpload,
  uploading,
}: {
  l: ImageLayer;
  update: Update;
  palette: string[];
  addToPalette: (c: string) => void;
  onUpload: (file: File, replace: string) => void;
  uploading: boolean;
}) {
  const set = (patch: Partial<ImageLayer>, key?: string) => patchLayer(update, l.id, patch, key);
  const file = useRef<HTMLInputElement>(null);
  const [wantsUpload, setWantsUpload] = useState(false);
  const kind = l.source.kind === "upload" ? "upload" : wantsUpload ? "upload" : l.source.kind;
  const uploadUrl = l.source.kind === "upload" ? l.source.url : undefined;

  return (
    <>
      <Section title="图片来源与裁剪">
        <Seg
          label="图片来源"
          value={kind}
          onChange={(v) => {
            if (v === "upload") {
              setWantsUpload(true);
              return;
            }
            setWantsUpload(false);
            set({ source: { kind: v } });
          }}
          options={[
            { value: "main", label: "主图" },
            { value: "cutout", label: "透明图" },
            { value: "upload", label: "固定图" },
          ]}
        />
        <p className="text-[11px] leading-relaxed text-fg-3">
          {kind === "main"
            ? "导出时自动替换为每张选中的生成主图。"
            : kind === "cutout"
              ? "自动读取商品库里当前 SKU 的透明底图（无抠图时回退原图）。"
              : "所有 SKU 共用同一张静态图，适合品牌 Logo 或角标贴纸。"}
        </p>
        {kind === "upload" && (
          uploadUrl ? (
            <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card p-2">
              <div className="checker size-11 shrink-0 overflow-hidden rounded-lg border border-border/80">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={uploadUrl} alt="" className="size-full object-contain" />
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={() => file.current?.click()}
                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-pill text-xs font-medium text-fg-2 transition-colors hover:border-border-strong hover:text-fg disabled:opacity-50"
              >
                <Icon name="upload" size={13} />
                {uploading ? "上传中…" : "更换图片"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={uploading}
              onClick={() => file.current?.click()}
              className="flex h-16 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border-strong bg-card/60 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
            >
              <Icon name="upload" size={15} />
              <span>{uploading ? "上传中…" : "点击上传 Logo / 固定素材"}</span>
            </button>
          )
        )}
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) {
              setWantsUpload(false);
              onUpload(f, l.id);
            }
          }}
        />
        <Seg
          label="填充方式"
          value={l.fit}
          onChange={(v) => set({ fit: v })}
          options={[
            { value: "cover", label: "铺满裁切" },
            { value: "contain", label: "完整显示" },
          ]}
        />
        <NumberField label="圆角" suffix="px" value={l.radius} min={0} onChange={(v) => set({ radius: v ?? 0 }, "radius")} />
      </Section>
      <Section title="外观效果">
        <div className="flex flex-col gap-1.5">
          <EffectRow title="描边" on={!!l.stroke} onToggle={(v) => set({ stroke: v ? { color: "#FFFFFF", width: 6 } : undefined })}>
            {l.stroke && <StrokeFields stroke={l.stroke} onChange={(s, k) => set({ stroke: s }, k)} palette={palette} onAddToPalette={addToPalette} />}
          </EffectRow>
          <EffectRow title="投影阴影" on={!!l.shadow} onToggle={(v) => set({ shadow: v ? { color: "#000000", opacity: 0.25, blur: 24, x: 0, y: 12 } : undefined })}>
            {l.shadow && <ShadowFields shadow={l.shadow} onChange={(s, k) => set({ shadow: s }, k)} palette={palette} onAddToPalette={addToPalette} />}
          </EffectRow>
        </div>
      </Section>
    </>
  );
}

function ShapeProps({ l, update, palette, addToPalette }: { l: ShapeLayer; update: Update; palette: string[]; addToPalette: (c: string) => void }) {
  const set = (patch: Partial<ShapeLayer>, key?: string) => patchLayer(update, l.id, patch, key);
  return (
    <>
      <Section title="形状与填充">
        <Seg
          label="形状"
          value={l.shape}
          onChange={(v) => set({ shape: v })}
          options={[
            { value: "rect", label: "矩形", icon: "square" },
            { value: "ellipse", label: "椭圆", icon: "circle" },
          ]}
        />
        <FillField label="填充" fill={l.fill} onChange={(f, k) => set({ fill: f }, k)} palette={palette} onAddToPalette={addToPalette} />
        {l.shape === "rect" && <NumberField label="圆角" suffix="px" value={l.radius} min={0} onChange={(v) => set({ radius: v ?? 0 }, "radius")} />}
      </Section>
      <Section title="外观效果">
        <div className="flex flex-col gap-1.5">
          <EffectRow title="描边" on={!!l.stroke} onToggle={(v) => set({ stroke: v ? { color: "#1B1B1F", width: 4 } : undefined })}>
            {l.stroke && <StrokeFields stroke={l.stroke} onChange={(s, k) => set({ stroke: s }, k)} palette={palette} onAddToPalette={addToPalette} />}
          </EffectRow>
          <EffectRow title="投影阴影" on={!!l.shadow} onToggle={(v) => set({ shadow: v ? { color: "#000000", opacity: 0.25, blur: 20, x: 0, y: 8 } : undefined })}>
            {l.shadow && <ShadowFields shadow={l.shadow} onChange={(s, k) => set({ shadow: s }, k)} palette={palette} onAddToPalette={addToPalette} />}
          </EffectRow>
        </div>
      </Section>
    </>
  );
}

export function MultiProps({ ids, doc, update }: { ids: string[]; doc: LayoutDoc; update: Update }) {
  return (
    <Section title={`已选 ${ids.length} 个图层`}>
      <AlignBar ids={ids} doc={doc} update={update} />
      <p className="text-[11px] leading-relaxed text-fg-3">拖动一起移动；Delete 删除，⌘/Ctrl + D 复制。</p>
    </Section>
  );
}

/** 新建上传图片图层：按图片比例，最长边占画板的四成。 */
export function uploadedImageLayer(doc: LayoutDoc, up: { id: string; url: string; width: number | null; height: number | null }): ImageLayer {
  const ratio = up.width && up.height ? up.width / up.height : 1;
  const max = Math.min(doc.width, doc.height) * 0.4;
  const w = Math.round(ratio >= 1 ? max : max * ratio);
  const h = Math.round(ratio >= 1 ? max / ratio : max);
  return newImageLayer({
    name: "图片",
    source: { kind: "upload", id: up.id, url: up.url },
    fit: "contain",
    x: Math.round(doc.width - w - doc.width * 0.05),
    y: Math.round(doc.height * 0.05),
    w,
    h,
    pinX: "right",
  });
}
