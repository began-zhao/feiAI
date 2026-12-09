/**
 * 排版模板的数据模型：纯数据和纯函数，浏览器（编辑器）和服务端（导出合成）共用。
 *
 * 一个排版是一张固定尺寸的画板，从下到上叠放图层：
 * - image：图片。来源是「主图」（导出时套用排版的那张生成图）、商品透明图，或者上传的固定图片（Logo、装饰）。
 * - text：文字。可以写 {商品名} {卖点1} 这样的变量，导出时按每个 SKU 替换。
 * - shape：矩形或椭圆色块，可以是渐变。
 *
 * 换尺寸（比如 1:1 的模板导出 3:4）时，按每个图层的约束重新摆放，借鉴 Figma 的 constraints：
 * 横向和纵向分别贴靠开始、居中、末端，或者按比例铺满；内容整体按较短边的比例缩放。
 */

export type PinX = "left" | "center" | "right" | "stretch";
export type PinY = "top" | "middle" | "bottom" | "stretch";

/**
 * 颜色一律是 #RRGGBB；有 color2 时是线性渐变，angle 为角度（0 = 从左到右，90 = 从上到下），
 * opacity2 是渐变终点的不透明度（做「渐隐到透明」的遮罩）。
 */
export interface Fill {
  color: string;
  color2?: string;
  angle?: number;
  opacity2?: number;
}
export interface Stroke {
  color: string;
  width: number;
}
export interface Shadow {
  color: string;
  opacity: number;
  blur: number;
  x: number;
  y: number;
}

interface LayerBase {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 顺时针角度 */
  rotation: number;
  opacity: number;
  pinX: PinX;
  pinY: PinY;
  hidden?: boolean;
  locked?: boolean;
}

export interface TextBox {
  fill: Fill;
  radius: number;
  padX: number;
  padY: number;
  /** true：底色只包住文字（标签、价格签）；false：铺满整个图层 */
  hug: boolean;
}

export interface TextLayer extends LayerBase {
  type: "text";
  /** 可以包含 {商品名} 这样的变量 */
  text: string;
  font: string;
  weight: number;
  size: number;
  /** 放不下时自动缩小字号的下限；不设置则不缩小，直接截断 */
  minSize?: number;
  color: string;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  lineHeight: number;
  /** 字间距，单位 em */
  letterSpacing: number;
  maxLines?: number;
  decoration?: "underline" | "line-through";
  stroke?: Stroke;
  shadow?: Shadow;
  box?: TextBox;
}

export type ImageSource =
  | { kind: "main" }
  | { kind: "cutout" }
  /** url 只用于编辑器显示，服务端按 id 取文件 */
  | { kind: "upload"; id: string; url?: string };

export interface ImageLayer extends LayerBase {
  type: "image";
  source: ImageSource;
  fit: "cover" | "contain";
  radius: number;
  stroke?: Stroke;
  shadow?: Shadow;
}

export interface ShapeLayer extends LayerBase {
  type: "shape";
  shape: "rect" | "ellipse";
  fill: Fill;
  radius: number;
  stroke?: Stroke;
  shadow?: Shadow;
}

export type Layer = TextLayer | ImageLayer | ShapeLayer;
export type LayerType = Layer["type"];

export interface LayoutDoc {
  v: 1;
  width: number;
  height: number;
  background: Fill;
  layers: Layer[];
  /** 品牌色板 */
  palette: string[];
}

export const MAX_LAYERS = 60;
export const MIN_SIDE = 200;
export const MAX_SIDE = 4000;

// ---------------------------------------------------------------- 字体

export interface FontFamily {
  id: string;
  name: string;
  weights: number[];
  style: "normal" | "italic";
  /** fontsource 包名和版本，用于下载字体文件 */
  pkg: string;
  version: string;
  license: string;
}

/**
 * 可用字体，都是 SIL OFL 开源字体，可以商用。字体文件只含简体中文常用字（约 8000 字）和拉丁字母，
 * 生僻字会退回思源黑体，思源黑体也没有的字会在编辑器里提示。
 */
export const LAYOUT_FONTS: FontFamily[] = [
  { id: "noto-sans-sc", name: "思源黑体", weights: [400, 700, 900], style: "normal", pkg: "noto-sans-sc", version: "5.3.2", license: "OFL-1.1" },
  { id: "noto-serif-sc", name: "思源宋体", weights: [400, 700, 900], style: "normal", pkg: "noto-serif-sc", version: "5.3.2", license: "OFL-1.1" },
  { id: "smiley-sans", name: "得意黑", weights: [400], style: "italic", pkg: "smiley-sans", version: "5.2.2", license: "OFL-1.1" },
  { id: "zcool-qingke-huangyou", name: "站酷庆科黄油体", weights: [400], style: "normal", pkg: "zcool-qingke-huangyou", version: "5.3.1", license: "OFL-1.1" },
];
export const DEFAULT_FONT = "noto-sans-sc";
export const WEIGHT_NAMES: Record<number, string> = { 400: "常规", 700: "粗体", 900: "特粗" };

export function fontFamily(id: string): FontFamily {
  return LAYOUT_FONTS.find((f) => f.id === id) ?? LAYOUT_FONTS[0]!;
}

export function nearestWeight(f: FontFamily, weight: number): number {
  return f.weights.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best), f.weights[0]!);
}

export function fontFile(id: string, weight: number): string {
  const f = fontFamily(id);
  return `${f.id}-chinese-simplified-${nearestWeight(f, weight)}-${f.style}.woff`;
}

/** 一个文字图层依次尝试的字体：所选字体 → 同字重的思源黑体 → 思源黑体常规。 */
export function fontChain(id: string, weight: number): string[] {
  const chain = [fontFile(id, weight), fontFile(DEFAULT_FONT, weight), fontFile(DEFAULT_FONT, 400)];
  return [...new Set(chain)];
}

/** 所有合法的字体文件名，服务端用来校验请求。 */
export function allFontFiles(): string[] {
  return LAYOUT_FONTS.flatMap((f) => f.weights.map((w) => fontFile(f.id, w)));
}

export function familyOfFile(file: string): FontFamily | undefined {
  return LAYOUT_FONTS.find((f) => file.startsWith(`${f.id}-chinese-simplified-`));
}

/** 一个排版用到的全部字体文件。 */
export function docFonts(doc: LayoutDoc): string[] {
  const set = new Set<string>();
  for (const l of doc.layers) if (l.type === "text" && !l.hidden) for (const f of fontChain(l.font, l.weight)) set.add(f);
  return [...set];
}

// ---------------------------------------------------------------- 商品变量

export interface ProductData {
  name: string;
  sku: string;
  category: string | null;
  sellingPoints: string[];
}

export const SAMPLE_PRODUCT_DATA: ProductData = {
  name: "316 不锈钢保温杯",
  sku: "SKU-1023",
  category: "杯壶",
  sellingPoints: ["12 小时长效保温", "一键弹盖单手开", "食品级 316 不锈钢"],
};

export const LAYOUT_VARS: { key: string; label: string; get: (p: ProductData) => string }[] = [
  { key: "商品名", label: "商品名", get: (p) => p.name },
  { key: "SKU", label: "SKU", get: (p) => p.sku },
  { key: "类目", label: "类目", get: (p) => p.category ?? "" },
  { key: "卖点1", label: "卖点 1", get: (p) => p.sellingPoints[0] ?? "" },
  { key: "卖点2", label: "卖点 2", get: (p) => p.sellingPoints[1] ?? "" },
  { key: "卖点3", label: "卖点 3", get: (p) => p.sellingPoints[2] ?? "" },
  { key: "卖点", label: "全部卖点", get: (p) => p.sellingPoints.filter(Boolean).join(" · ") },
];

const VAR_RE = /\{([^{}\s]{1,8})\}/g;

/** 文字里用到的变量（只算认识的）。 */
export function textVars(text: string): string[] {
  const known = new Set(LAYOUT_VARS.map((v) => v.key));
  return [...new Set([...text.matchAll(VAR_RE)].map((m) => m[1]!).filter((k) => known.has(k)))];
}

/**
 * 替换变量。用了变量、但变量全是空的（比如这个商品没有第 3 条卖点），整个图层隐藏，
 * 避免模板里留下一个空标签。不认识的 {xx} 原样保留。
 */
export function fillText(text: string, p: ProductData): { text: string; empty: boolean } {
  let used = 0;
  let filled = 0;
  const out = text.replace(VAR_RE, (m, key: string) => {
    const v = LAYOUT_VARS.find((x) => x.key === key);
    if (!v) return m;
    used++;
    const val = v.get(p).trim();
    if (val) filled++;
    return val;
  });
  return { text: out, empty: (used > 0 && filled === 0) || out.trim() === "" };
}

// ---------------------------------------------------------------- 换尺寸

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 内容缩放比例：按较短的一边，保证换尺寸后元素不会撑出画面。 */
export function contentScale(doc: Pick<LayoutDoc, "width" | "height">, W: number, H: number): number {
  return Math.min(W / doc.width, H / doc.height);
}

function placeAxis(pos: number, size: number, base: number, target: number, s: number, pin: "start" | "center" | "end" | "stretch") {
  if (pin === "stretch") {
    const k = target / base;
    return { pos: pos * k, size: size * k };
  }
  const t = pin === "start" ? 0 : pin === "center" ? 0.5 : 1;
  const anchor = pos + size * t - base * t; // 锚点到画板对应位置的距离
  const out = size * s;
  return { pos: target * t + anchor * s - out * t, size: out };
}

/** 图层在 W×H 画板上的位置。W、H 等于模板尺寸时原样返回。 */
export function placeLayer(l: Pick<Layer, "x" | "y" | "w" | "h" | "pinX" | "pinY">, doc: Pick<LayoutDoc, "width" | "height">, W: number, H: number): Box {
  if (W === doc.width && H === doc.height) return { x: l.x, y: l.y, w: l.w, h: l.h };
  const s = contentScale(doc, W, H);
  const px = { left: "start", center: "center", right: "end", stretch: "stretch" } as const;
  const py = { top: "start", middle: "center", bottom: "end", stretch: "stretch" } as const;
  const ax = placeAxis(l.x, l.w, doc.width, W, s, px[l.pinX]);
  const ay = placeAxis(l.y, l.h, doc.height, H, s, py[l.pinY]);
  return { x: ax.pos, y: ay.pos, w: ax.size, h: ay.size };
}

/** 把图层里和尺寸相关的数值（字号、圆角、描边、阴影、内边距）乘以 k。 */
export function scaleLayerProps(src: Layer, k: number): Layer {
  if (k === 1) return src;
  const s = (v: number) => Math.round(v * k * 100) / 100;
  const l = structuredClone(src);
  if (l.shadow) Object.assign(l.shadow, { blur: s(l.shadow.blur), x: s(l.shadow.x), y: s(l.shadow.y) });
  if (l.stroke) l.stroke.width = s(l.stroke.width);
  if (l.type === "text") {
    l.size = s(l.size);
    if (l.minSize) l.minSize = s(l.minSize);
    if (l.box) Object.assign(l.box, { radius: s(l.box.radius), padX: s(l.box.padX), padY: s(l.box.padY) });
  } else {
    l.radius = s(l.radius);
  }
  return l;
}

/** 改画板尺寸：图层按约束重新摆放，字号等按比例缩放（和导出其他尺寸时的效果一致）。 */
export function resizeDoc(doc: LayoutDoc, W: number, H: number): LayoutDoc {
  if (W === doc.width && H === doc.height) return doc;
  const k = contentScale(doc, W, H);
  const r = (v: number) => Math.round(v * 2) / 2;
  return {
    ...doc,
    width: W,
    height: H,
    layers: doc.layers.map((l) => {
      const b = placeLayer(l, doc, W, H);
      return { ...scaleLayerProps(l, k), x: r(b.x), y: r(b.y), w: Math.max(1, r(b.w)), h: Math.max(1, r(b.h)) };
    }),
  };
}

// ---------------------------------------------------------------- 新建

let seq = 0;
export function newLayerId(): string {
  seq = (seq + 1) % 1e6;
  return `l${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const base = (name: string, x: number, y: number, w: number, h: number) => ({
  id: newLayerId(),
  name,
  x,
  y,
  w,
  h,
  rotation: 0,
  opacity: 1,
  pinX: "left" as PinX,
  pinY: "top" as PinY,
});

export function newTextLayer(over: Partial<TextLayer> = {}): TextLayer {
  return {
    ...base("文字", 60, 60, 480, 80),
    type: "text",
    text: "{商品名}",
    font: DEFAULT_FONT,
    weight: 700,
    size: 56,
    color: "#1B1B1F",
    align: "left",
    valign: "top",
    lineHeight: 1.25,
    letterSpacing: 0,
    ...over,
  };
}

export function newImageLayer(over: Partial<ImageLayer> = {}): ImageLayer {
  return { ...base("图片", 0, 0, 400, 400), type: "image", source: { kind: "main" }, fit: "cover", radius: 0, ...over };
}

export function newShapeLayer(over: Partial<ShapeLayer> = {}): ShapeLayer {
  return { ...base("色块", 0, 0, 300, 120), type: "shape", shape: "rect", fill: { color: "#E5484D" }, radius: 0, ...over };
}

/** 新排版的默认内容：主图铺满，左上角商品名 + 卖点，底部价格条。 */
export function defaultLayoutDoc(width = 800, height = 800): LayoutDoc {
  const k = Math.min(width, height) / 800;
  const r = (n: number) => Math.round(n * k);
  return {
    v: 1,
    width,
    height,
    background: { color: "#F4F1EC" },
    palette: ["#1B1B1F", "#FFFFFF", "#E5484D", "#FF7A1A", "#F4F1EC"],
    layers: [
      newImageLayer({ name: "主图", x: 0, y: 0, w: width, h: height, pinX: "stretch", pinY: "stretch", locked: true }),
      newTextLayer({ name: "标题", x: r(48), y: r(44), w: width - r(96), h: r(76), size: r(56), weight: 900, maxLines: 1, minSize: r(36) }),
      newTextLayer({
        name: "卖点",
        text: "{卖点1}",
        x: r(50),
        y: r(124),
        w: width - r(100),
        h: r(40),
        size: r(26),
        weight: 400,
        color: "#4A4A52",
        maxLines: 1,
      }),
      newTextLayer({
        name: "标签",
        text: "限时特惠",
        x: r(48),
        y: height - r(120),
        w: r(320),
        h: r(72),
        size: r(32),
        weight: 700,
        color: "#FFFFFF",
        valign: "middle",
        pinY: "bottom",
        maxLines: 1,
        box: { fill: { color: "#FF7A1A", color2: "#E5484D", angle: 0 }, radius: r(36), padX: r(28), padY: r(12), hug: true },
      }),
    ],
  };
}

/** 模板缩略图和编辑器里用来演示的图层摘要。 */
export function layerSummary(l: Layer): string {
  if (l.type === "text") return l.text.replace(/\s+/g, " ").slice(0, 40) || "空文字";
  if (l.type === "image") return l.source.kind === "main" ? "主图" : l.source.kind === "cutout" ? "商品透明图" : "上传图片";
  return l.shape === "ellipse" ? "椭圆" : "矩形";
}
