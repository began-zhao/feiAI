/**
 * 把排版渲染成 SVG 字符串。纯函数：编辑器直接显示这段 SVG，服务端交给 sharp（librsvg）栅格化，
 * 两边用同一份代码、同一份字体，结果一致。
 *
 * 图片用 href 引用：编辑器里是 /api/files 地址，服务端是已经按图层大小裁好的 data URI。
 */
import {
  contentScale,
  fillText,
  fontChain,
  placeLayer,
  type Box,
  type Fill,
  type ImageLayer,
  type Layer,
  type LayoutDoc,
  type ProductData,
  type Shadow,
  type ShapeLayer,
  type TextLayer,
} from "./doc";
import { layoutText, lineBoxes, textPath, type FontLike, type FontStore, type TextLayout } from "./text";

export interface RenderImage {
  href: string;
}

export interface RenderInput {
  /** 输出尺寸，默认是模板尺寸；不同时按图层约束重排 */
  width?: number;
  height?: number;
  product: ProductData;
  fonts: FontStore;
  /** 按图层返回要画的图；返回 null 表示没有这张图 */
  image: (layer: ImageLayer) => RenderImage | null;
  /** defs 里 id 的前缀，同一页面有多张 SVG 时避免冲突 */
  idPrefix?: string;
  /** 编辑器里，缺图时画占位框 */
  placeholders?: boolean;
  /** 编辑器里，这些文字图层即使为空（变量都没有值）也画一个占位框 */
  showEmpty?: Set<string>;
}

export type RenderIssueKind = "truncated" | "shrunk" | "missing-glyphs" | "no-image" | "font-loading" | "empty";
export interface RenderIssue {
  layer: string;
  kind: RenderIssueKind;
  detail?: string;
}

export interface RenderResult {
  svg: string;
  width: number;
  height: number;
  issues: RenderIssue[];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (v: number) => String(Math.round(v * 100) / 100);
const HEX = /^#[0-9a-fA-F]{6}$/;
const color = (c: string | undefined, fallback = "#000000") => (c && HEX.test(c) ? c : fallback);

class Defs {
  private parts: string[] = [];
  private seq = 0;
  constructor(private readonly prefix: string) {}
  id(kind: string) {
    return `${this.prefix}${kind}${this.seq++}`;
  }
  add(s: string) {
    this.parts.push(s);
  }
  toString() {
    return this.parts.length ? `<defs>${this.parts.join("")}</defs>` : "";
  }

  /** 纯色直接返回颜色，渐变返回 url(#id)。 */
  paint(f: Fill): string {
    if (!f.color2) return color(f.color);
    const id = this.id("g");
    this.add(
      `<linearGradient id="${id}" gradientTransform="rotate(${n(f.angle ?? 0)} .5 .5)">` +
        `<stop offset="0" stop-color="${color(f.color)}"/><stop offset="1" stop-color="${color(f.color2)}"${f.opacity2 !== undefined && f.opacity2 < 1 ? ` stop-opacity="${n(Math.max(0, f.opacity2))}"` : ""}/></linearGradient>`,
    );
    return `url(#${id})`;
  }

  /**
   * 阴影滤镜。滤镜区域按图层实际范围算（userSpaceOnUse），不用默认的放大一倍，
   * 模糊计算量和面积成正比，大图上差别明显。
   */
  shadow(s: Shadow | undefined, k: number, l: Layer, b: Box): string {
    if (!s || s.opacity <= 0) return "";
    const id = this.id("s");
    const a = aabb(b, l.rotation);
    const m = s.blur * k * 1.5 + Math.max(Math.abs(s.x), Math.abs(s.y)) * k + (l.type === "text" ? l.size * k * 0.5 : 2);
    this.add(
      `<filter id="${id}" filterUnits="userSpaceOnUse" x="${n(a.x - m)}" y="${n(a.y - m)}" width="${n(a.w + m * 2)}" height="${n(a.h + m * 2)}" color-interpolation-filters="sRGB">` +
        `<feDropShadow dx="${n(s.x * k)}" dy="${n(s.y * k)}" stdDeviation="${n((s.blur * k) / 2)}" flood-color="${color(s.color)}" flood-opacity="${n(Math.min(1, Math.max(0, s.opacity)))}"/></filter>`,
    );
    return ` filter="url(#${id})"`;
  }
}

/** 旋转后的外接矩形。 */
function aabb(b: Box, deg: number): Box {
  if (!deg) return b;
  const r = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const sn = Math.abs(Math.sin(r));
  const w = b.w * c + b.h * sn;
  const h = b.w * sn + b.h * c;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

/**
 * 每个图层包两层 g：外层加阴影（阴影方向不随图层旋转），内层旋转和透明度。
 */
function wrap(body: string, l: Layer, b: Box, shadowAttr: string): string {
  const attrs: string[] = [];
  if (l.rotation) attrs.push(`transform="rotate(${n(l.rotation)} ${n(b.x + b.w / 2)} ${n(b.y + b.h / 2)})"`);
  if (l.opacity < 1) attrs.push(`opacity="${n(Math.max(0, l.opacity))}"`);
  const inner = attrs.length ? `<g ${attrs.join(" ")}>${body}</g>` : body;
  return shadowAttr ? `<g${shadowAttr}>${inner}</g>` : inner;
}

function strokeAttrs(stroke: { color: string; width: number } | undefined, k: number): string {
  if (!stroke || stroke.width <= 0) return "";
  return ` stroke="${color(stroke.color)}" stroke-width="${n(stroke.width * k)}"`;
}

function renderShape(l: ShapeLayer, b: Box, k: number, defs: Defs): string {
  const fill = defs.paint(l.fill);
  const stroke = strokeAttrs(l.stroke, k);
  const body =
    l.shape === "ellipse"
      ? `<ellipse cx="${n(b.x + b.w / 2)}" cy="${n(b.y + b.h / 2)}" rx="${n(b.w / 2)}" ry="${n(b.h / 2)}" fill="${fill}"${stroke}/>`
      : `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}"${radiusAttr(l.radius * k, b)} fill="${fill}"${stroke}/>`;
  return wrap(body, l, b, defs.shadow(l.shadow, k, l, b));
}

function radiusAttr(r: number, b: Box) {
  const rr = Math.min(r, b.w / 2, b.h / 2);
  return rr > 0 ? ` rx="${n(rr)}"` : "";
}

function renderImage(l: ImageLayer, b: Box, k: number, defs: Defs, input: RenderInput, issues: RenderIssue[]): string {
  const img = input.image(l);
  const r = Math.min(l.radius * k, b.w / 2, b.h / 2);
  if (!img) {
    issues.push({ layer: l.id, kind: "no-image" });
    if (!input.placeholders) return "";
    const body =
      `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}"${radiusAttr(r, b)} fill="#8A9099" fill-opacity=".16" ` +
      `stroke="#8A9099" stroke-opacity=".5" stroke-dasharray="8 6" stroke-width="2"/>`;
    return wrap(body, l, b, "");
  }
  const par = l.fit === "contain" ? "xMidYMid meet" : "xMidYMid slice";
  let clip = "";
  if (r > 0) {
    const id = defs.id("c");
    defs.add(`<clipPath id="${id}"><rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" rx="${n(r)}"/></clipPath>`);
    clip = ` clip-path="url(#${id})"`;
  }
  let body = `<image href="${esc(img.href)}" x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" preserveAspectRatio="${par}"${clip}/>`;
  if (l.stroke && l.stroke.width > 0) {
    // 描边画在图片内侧，不改变图层占的范围
    const sw = l.stroke.width * k;
    body += `<rect x="${n(b.x + sw / 2)}" y="${n(b.y + sw / 2)}" width="${n(Math.max(0, b.w - sw))}" height="${n(Math.max(0, b.h - sw))}"${radiusAttr(Math.max(0, r - sw / 2), b)} fill="none"${strokeAttrs(l.stroke, k)}/>`;
  }
  return wrap(body, l, b, defs.shadow(l.shadow, k, l, b));
}

export interface TextMeasure {
  layout: TextLayout;
  fonts: FontLike[];
  /** 文字区域（扣掉内边距） */
  inner: Box;
  /** 文字块实际占的位置 */
  block: Box;
  /** 包住文字的底色框（hug 时） */
  hugBox: Box | null;
  text: string;
}

/** 排一个文字图层。字体没加载完返回 null；文字为空（变量都没有值）返回 "empty"。 */
export function measureText(l: TextLayer, b: Box, k: number, product: ProductData, store: FontStore): TextMeasure | null | "empty" {
  const filled = fillText(l.text, product);
  if (filled.empty) return "empty";
  const fonts = fontChain(l.font, l.weight)
    .map((f) => store.get(f))
    .filter((f): f is FontLike => !!f);
  if (fonts.length === 0 || !store.get(fontChain(l.font, l.weight)[0]!)) return null;

  const padX = l.box ? l.box.padX * k : 0;
  const padY = l.box ? l.box.padY * k : 0;
  const inner = { x: b.x + padX, y: b.y + padY, w: Math.max(1, b.w - padX * 2), h: Math.max(1, b.h - padY * 2) };
  const layout = layoutText(
    filled.text,
    fonts,
    {
      size: l.size * k,
      minSize: l.minSize ? l.minSize * k : undefined,
      lineHeight: l.lineHeight,
      letterSpacing: l.letterSpacing,
      align: l.align,
      valign: l.valign,
      maxLines: l.maxLines,
    },
    inner.w,
    inner.h,
  );
  const ty = inner.y + (inner.h - layout.height) * (l.valign === "top" ? 0 : l.valign === "middle" ? 0.5 : 1);
  const tx = inner.x + (inner.w - layout.width) * (l.align === "left" ? 0 : l.align === "center" ? 0.5 : 1);
  const block = { x: tx, y: ty, w: layout.width, h: layout.height };
  const hugBox = l.box?.hug ? { x: tx - padX, y: ty - padY, w: layout.width + padX * 2, h: layout.height + padY * 2 } : null;
  return { layout, fonts, inner, block, hugBox, text: filled.text };
}

function renderText(l: TextLayer, b: Box, k: number, defs: Defs, input: RenderInput, issues: RenderIssue[]): string {
  const m = measureText(l, b, k, input.product, input.fonts);
  if (m === null) {
    issues.push({ layer: l.id, kind: "font-loading" });
    return "";
  }
  if (m === "empty") {
    issues.push({ layer: l.id, kind: "empty" });
    if (!input.showEmpty?.has(l.id)) return "";
    const body = `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="none" stroke="#8A9099" stroke-opacity=".6" stroke-dasharray="6 5" stroke-width="1.5"/>`;
    return wrap(body, l, b, "");
  }
  const { layout, fonts, inner } = m;
  if (layout.truncated) issues.push({ layer: l.id, kind: "truncated" });
  else if (layout.shrunk) issues.push({ layer: l.id, kind: "shrunk", detail: n(layout.size / k) });
  if (layout.missing.length) issues.push({ layer: l.id, kind: "missing-glyphs", detail: layout.missing.join("") });

  let body = "";
  if (l.box) {
    const box = m.hugBox ?? b;
    body += `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.w)}" height="${n(box.h)}"${radiusAttr(l.box.radius * k, box)} fill="${defs.paint(l.box.fill)}"/>`;
  }
  const d = textPath(layout, fonts, inner.x, m.block.y, inner.w, l.align);
  const fill = color(l.color);
  if (d) {
    const stroke =
      l.stroke && l.stroke.width > 0
        ? ` stroke="${color(l.stroke.color)}" stroke-width="${n(l.stroke.width * k * 2)}" stroke-linejoin="round" paint-order="stroke"`
        : "";
    body += `<path d="${d}" fill="${fill}"${stroke}/>`;
  }
  if (l.decoration) {
    const t = Math.max(1, layout.size * 0.06);
    for (const lb of lineBoxes(layout, inner.x, m.block.y, inner.w, l.align)) {
      if (lb.width <= 0) continue;
      const y = l.decoration === "underline" ? lb.baseline + layout.size * 0.1 : lb.baseline - layout.size * 0.32;
      body += `<rect x="${n(lb.x)}" y="${n(y - t / 2)}" width="${n(lb.width)}" height="${n(t)}" fill="${fill}"/>`;
    }
  }
  return wrap(body, l, b, defs.shadow(l.shadow, k, l, b));
}

export interface RenderedLayers {
  width: number;
  height: number;
  /** 背景（自带 defs） */
  background: string;
  /** 每个图层一段独立的 SVG 片段（自带 defs），编辑器只替换变了的图层 */
  layers: { id: string; svg: string }[];
  issues: RenderIssue[];
}

/** 逐图层渲染。defs 的 id 带图层 id，片段之间互不影响。 */
export function renderLayers(doc: LayoutDoc, input: RenderInput): RenderedLayers {
  const W = Math.round(input.width ?? doc.width);
  const H = Math.round(input.height ?? doc.height);
  const k = contentScale(doc, W, H);
  const prefix = input.idPrefix ?? "x";
  const issues: RenderIssue[] = [];
  const bgDefs = new Defs(`${prefix}-bg-`);
  const bgRect = `<rect width="${W}" height="${H}" fill="${bgDefs.paint(doc.background)}"/>`;
  const layers: { id: string; svg: string }[] = [];
  for (const l of doc.layers) {
    if (l.hidden || l.opacity <= 0) continue;
    const b = placeLayer(l, doc, W, H);
    if (b.w <= 0 || b.h <= 0) continue;
    const defs = new Defs(`${prefix}-${l.id}-`);
    const body =
      l.type === "shape"
        ? renderShape(l, b, k, defs)
        : l.type === "image"
          ? renderImage(l, b, k, defs, input, issues)
          : renderText(l, b, k, defs, input, issues);
    if (body) layers.push({ id: l.id, svg: defs.toString() + body });
  }
  return { width: W, height: H, background: bgDefs.toString() + bgRect, layers, issues };
}

export function renderLayout(doc: LayoutDoc, input: RenderInput): RenderResult {
  const r = renderLayers(doc, input);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${r.width}" height="${r.height}" viewBox="0 0 ${r.width} ${r.height}">` +
    r.background +
    r.layers.map((l) => l.svg).join("") +
    `</svg>`;
  return { svg, width: r.width, height: r.height, issues: r.issues };
}
