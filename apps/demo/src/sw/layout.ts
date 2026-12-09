/**
 * 在 Service Worker 里合成排版，对应服务端的 layoutComposer：同一份 renderLayout 和字体，
 * 图片先按图层大小缩好再内嵌成 data URI。输出 SVG（浏览器的 Worker 里不能把 SVG 栅格化）。
 */
import {
  SAMPLE_PRODUCT_DATA,
  allFontFiles,
  docFonts,
  placeLayer,
  renderLayout,
  resizeDoc,
  woffToSfnt,
  type FontLike,
  type FontStore,
  type ImageLayer,
  type LayoutDoc,
  type ProductData,
} from "@feiai/core/layout";
import type { Layout, Product } from "@feiai/db";
import { unzlibSync } from "fflate";
import * as fontkit from "fontkit";
import { fetchStatic, readFile } from "./files";
import type { DemoState } from "./store";

const fontCache = new Map<string, Promise<FontLike | null>>();

function loadFont(file: string): Promise<FontLike | null> {
  let p = fontCache.get(file);
  if (!p) {
    p = (async () => {
      if (!allFontFiles().includes(file)) return null;
      const res = await fetchStatic(`/demo/fonts/${file}`);
      if (!res) return null;
      const sfnt = await woffToSfnt(new Uint8Array(await res.arrayBuffer()), (d) => unzlibSync(d));
      return fontkit.create(sfnt as unknown as Buffer) as unknown as FontLike;
    })();
    fontCache.set(file, p);
    p.catch(() => fontCache.delete(file));
  }
  return p;
}

async function fontStore(files: string[]): Promise<FontStore> {
  const loaded = new Map<string, FontLike>();
  await Promise.all(
    files.map(async (f) => {
      const font = await loadFont(f).catch(() => null);
      if (font) loaded.set(f, font);
    }),
  );
  return { get: (f) => loaded.get(f) };
}

function blobToDataUri(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${blob.type || "image/png"};base64,${btoa(bin)}`;
  });
}

/** 把源图按图层大小缩放（contain / cover），scale 是相对图层尺寸的清晰度倍数。 */
async function fitted(src: Blob, w: number, h: number, fit: ImageLayer["fit"], scale: number): Promise<string> {
  const W = Math.max(1, Math.ceil(w * scale));
  const H = Math.max(1, Math.ceil(h * scale));
  try {
    const bmp = await createImageBitmap(src);
    const k = fit === "cover" ? Math.max(W / bmp.width, H / bmp.height) : Math.min(W / bmp.width, H / bmp.height);
    const dw = bmp.width * k;
    const dh = bmp.height * k;
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, (W - dw) / 2, (H - dh) / 2, dw, dh);
    bmp.close();
    return blobToDataUri(await canvas.convertToBlob({ type: "image/webp", quality: 0.9 }));
  } catch {
    // 不支持 OffscreenCanvas 的浏览器：原图直接内嵌，由 preserveAspectRatio 负责适配
    return blobToDataUri(src);
  }
}

export interface ComposeProduct extends ProductData {
  cutoutKey: string | null;
}

export function composeProduct(p: Product | undefined): ComposeProduct | null {
  return p
    ? { name: p.name, sku: p.sku, category: p.category, sellingPoints: p.sellingPoints, cutoutKey: p.cutoutImageKey ?? p.originalImageKey }
    : null;
}

const EMPTY_PRODUCT: ProductData = { name: "", sku: "", category: null, sellingPoints: [] };

/** 一个排版的合成器：字体和上传图片只加载一次，之后对每张主图调用 compose。 */
export async function layoutComposer(s: DemoState, doc: LayoutDoc) {
  const fonts = await fontStore(docFonts(doc));
  const uploadKeys = new Map(s.data.uploads.map((u) => [u.id, u.storageKey]));
  const blobs = new Map<string, Promise<Blob | null>>();
  const blobOf = (key: string | null | undefined) => {
    if (!key) return Promise.resolve(null);
    let p = blobs.get(key);
    if (!p) {
      p = readFile(key).catch(() => null);
      blobs.set(key, p);
    }
    return p;
  };

  return {
    async compose(args: { main: Blob | null; product: ComposeProduct | null; width?: number; height?: number; placeholders?: boolean; scale?: number }) {
      const W = Math.round(args.width ?? doc.width);
      const H = Math.round(args.height ?? doc.height);
      const hrefs = new Map<string, string>();
      await Promise.all(
        doc.layers.map(async (l) => {
          if (l.type !== "image" || l.hidden) return;
          const src =
            l.source.kind === "main"
              ? args.main
              : l.source.kind === "cutout"
                ? await blobOf(args.product?.cutoutKey)
                : await blobOf(uploadKeys.get(l.source.id));
          if (!src) return;
          const b = placeLayer(l, doc, W, H);
          hrefs.set(l.id, await fitted(src, b.w, b.h, l.fit, args.scale ?? 1));
        }),
      );
      return renderLayout(doc, {
        width: W,
        height: H,
        product: args.product ?? (args.placeholders ? SAMPLE_PRODUCT_DATA : EMPTY_PRODUCT),
        fonts,
        image: (l) => (hrefs.has(l.id) ? { href: hrefs.get(l.id)! } : null),
        placeholders: args.placeholders,
      }).svg;
    },
  };
}

/** 排版缩略图：导出数据集时渲染好的 WebP 还没过期就直接用，否则在这里渲染成 SVG。 */
export async function layoutPreview(s: DemoState, row: Layout & { doc: LayoutDoc }, maxSide: number): Promise<Response> {
  const pre = s.data.layoutPreviews[row.id];
  if (pre && pre.at === row.updatedAt.getTime()) {
    const res = await fetchStatic(`/demo/files/${pre.key}`);
    if (res) return new Response(res.body, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=31536000, immutable" } });
  }
  const sample = row.sample ?? {};
  const p = sample.productId ? s.data.products.find((x) => x.id === sample.productId) : undefined;
  const resultKey = sample.resultId ? s.data.results.find((r) => r.id === sample.resultId)?.storageKey : undefined;
  const mainKey = resultKey ?? p?.originalImageKey ?? null;
  const main = mainKey ? await readFile(mainKey).catch(() => null) : null;

  const k = Math.min(1, maxSide / Math.max(row.doc.width, row.doc.height));
  const doc = resizeDoc(row.doc, Math.max(1, Math.round(row.doc.width * k)), Math.max(1, Math.round(row.doc.height * k)));
  const svg = await (await layoutComposer(s, doc)).compose({ main, product: composeProduct(p), placeholders: true, scale: 2 });
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=31536000, immutable" } });
}
