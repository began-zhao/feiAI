/**
 * 排版模板（服务端）：读写、预览图、按 SKU 合成导出。
 * 模板团队共享：所有成员都能查看、套用、复制，创建者和管理员能修改、删除。
 */
import { desc, eq, getDb, inArray, layouts, products, results, uploads, users, type Layout, type LayoutSample } from "@feiai/db";
import {
  SAMPLE_PRODUCT_DATA,
  defaultLayoutDoc,
  docFonts,
  placeLayer,
  renderLayout,
  resizeDoc,
  type ImageLayer,
  type LayoutDoc,
  type ProductData,
  type RenderIssue,
} from "./layout";
import { serverFontStore } from "./layout-fonts";
import { fileUrl, getStorage } from "./storage";
import { AppError } from "./tasks";

type Actor = { id: string; role: string };

export interface LayoutSummary {
  id: string;
  name: string;
  width: number;
  height: number;
  layerCount: number;
  author: string;
  canEdit: boolean;
  updatedAt: Date;
}

export function canEditLayout(actor: Actor, row: { userId: string }): boolean {
  return row.userId === actor.id || actor.role === "admin";
}

export async function listLayouts(actor: Actor): Promise<LayoutSummary[]> {
  const rows = await getDb()
    .select({ l: layouts, author: users.name })
    .from(layouts)
    .innerJoin(users, eq(users.id, layouts.userId))
    .orderBy(desc(layouts.updatedAt))
    .limit(200);
  return rows.map(({ l, author }) => {
    const doc = l.doc as unknown as LayoutDoc;
    return {
      id: l.id,
      name: l.name,
      width: doc.width,
      height: doc.height,
      layerCount: doc.layers?.length ?? 0,
      author,
      canEdit: canEditLayout(actor, l),
      updatedAt: l.updatedAt,
    };
  });
}

export async function getLayout(id: string): Promise<Layout & { doc: LayoutDoc }> {
  const [row] = await getDb().select().from(layouts).where(eq(layouts.id, id));
  if (!row) throw new AppError("not_found", "排版不存在或已被删除");
  return row as Layout & { doc: LayoutDoc };
}

export async function createLayout(userId: string, args: { name: string; width: number; height: number }): Promise<Layout> {
  const doc = defaultLayoutDoc(args.width, args.height);
  const [row] = await getDb()
    .insert(layouts)
    .values({ userId, name: args.name, doc: doc as unknown as Layout["doc"] })
    .returning();
  return row!;
}

/** 上传图片按 id 找存储位置，同时把编辑器用的 url 改成服务端算出来的，不信任前端传的值。 */
async function normalizeUploads(doc: LayoutDoc): Promise<LayoutDoc> {
  const ids = [...new Set(doc.layers.flatMap((l) => (l.type === "image" && l.source.kind === "upload" ? [l.source.id] : [])))];
  if (ids.length === 0) return doc;
  const rows = await getDb().select({ id: uploads.id, key: uploads.storageKey }).from(uploads).where(inArray(uploads.id, ids));
  const keys = new Map(rows.map((r) => [r.id, r.key]));
  const missing = ids.find((id) => !keys.has(id));
  if (missing) throw new AppError("invalid", "有图片已经不存在，请重新上传");
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.type === "image" && l.source.kind === "upload" ? { ...l, source: { ...l.source, url: fileUrl(keys.get(l.source.id))! } } : l,
    ),
  };
}

export async function updateLayout(
  actor: Actor,
  id: string,
  patch: { name?: string; doc?: LayoutDoc; sample?: LayoutSample },
): Promise<Layout> {
  const row = await getLayout(id);
  if (!canEditLayout(actor, row)) throw new AppError("invalid", "只有创建者和管理员可以修改这个排版，可以复制一份再改");
  const doc = patch.doc ? await normalizeUploads(patch.doc) : undefined;
  const [updated] = await getDb()
    .update(layouts)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(doc ? { doc: doc as unknown as Layout["doc"] } : {}),
      ...(patch.sample ? { sample: patch.sample } : {}),
      updatedAt: new Date(),
    })
    .where(eq(layouts.id, id))
    .returning();
  return updated!;
}

export async function duplicateLayout(userId: string, id: string): Promise<Layout> {
  const src = await getLayout(id);
  const [row] = await getDb()
    .insert(layouts)
    .values({ userId, name: `${src.name} 副本`.slice(0, 40), doc: src.doc as unknown as Layout["doc"], sample: src.sample })
    .returning();
  return row!;
}

export async function deleteLayout(actor: Actor, id: string): Promise<void> {
  const row = await getLayout(id);
  if (!canEditLayout(actor, row)) throw new AppError("invalid", "只有创建者和管理员可以删除这个排版");
  await getDb().delete(layouts).where(eq(layouts.id, id));
}

// ---------------------------------------------------------------- 合成

export interface ComposeProduct extends ProductData {
  /** 透明图（没有时用原图） */
  cutoutKey: string | null;
}

export async function productsForLayout(ids: string[]): Promise<Map<string, ComposeProduct>> {
  if (ids.length === 0) return new Map();
  const rows = await getDb().select().from(products).where(inArray(products.id, [...new Set(ids)]));
  return new Map(
    rows.map((p) => [
      p.id,
      { name: p.name, sku: p.sku, category: p.category, sellingPoints: p.sellingPoints, cutoutKey: p.cutoutImageKey ?? p.originalImageKey },
    ]),
  );
}

const EMPTY_PRODUCT: ProductData = { name: "", sku: "", category: null, sellingPoints: [] };

/**
 * 一个排版的合成器：字体和上传图片只加载一次，之后对每张主图调用 compose。
 * 输出未压缩的 PNG（RGBA），调用方再按需要编码。
 */
export async function layoutComposer(doc: LayoutDoc) {
  const fonts = await serverFontStore(docFonts(doc));
  const storage = getStorage();
  const { default: sharp } = await import("sharp");

  const uploadIds = [...new Set(doc.layers.flatMap((l) => (l.type === "image" && l.source.kind === "upload" ? [l.source.id] : [])))];
  const uploadRows = uploadIds.length
    ? await getDb().select({ id: uploads.id, key: uploads.storageKey }).from(uploads).where(inArray(uploads.id, uploadIds))
    : [];
  const uploadData = new Map<string, Buffer>();
  for (const r of uploadRows) {
    const f = await storage.get(r.key);
    if (f) uploadData.set(r.id, f.data);
  }
  const cutouts = new Map<string, Promise<Buffer | null>>();
  const cutoutOf = (key: string | null) => {
    if (!key) return Promise.resolve(null);
    let p = cutouts.get(key);
    if (!p) {
      p = storage.get(key).then((f) => f?.data ?? null);
      cutouts.set(key, p);
    }
    return p;
  };

  /** 把源图裁成图层大小，转成 data URI。不透明的图用 JPEG，SVG 里体积小很多。 */
  async function fitted(src: Buffer, w: number, h: number, fit: ImageLayer["fit"]): Promise<string> {
    const img = sharp(src, { density: 144 }).rotate().resize(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)), {
      fit,
      position: "centre",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
    const { data, info } = await img.png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
    const opaque = fit === "cover" && !(await sharp(src).metadata()).hasAlpha;
    if (opaque && info.channels >= 3) {
      const jpg = await sharp(data).jpeg({ quality: 95 }).toBuffer();
      return `data:image/jpeg;base64,${jpg.toString("base64")}`;
    }
    return `data:image/png;base64,${data.toString("base64")}`;
  }

  return {
    async compose(args: {
      main: Buffer | null;
      product: ComposeProduct | null;
      width?: number;
      height?: number;
      placeholders?: boolean;
    }): Promise<{ png: Buffer; issues: RenderIssue[] }> {
      const W = Math.round(args.width ?? doc.width);
      const H = Math.round(args.height ?? doc.height);
      const cutout = await cutoutOf(args.product?.cutoutKey ?? null);
      const hrefs = new Map<string, string>();
      await Promise.all(
        doc.layers.map(async (l) => {
          if (l.type !== "image" || l.hidden) return;
          const src = l.source.kind === "main" ? args.main : l.source.kind === "cutout" ? cutout : (uploadData.get(l.source.id) ?? null);
          if (!src) return;
          const b = placeLayer(l, doc, W, H);
          hrefs.set(l.id, await fitted(src, b.w, b.h, l.fit));
        }),
      );
      const { svg, issues } = renderLayout(doc, {
        width: W,
        height: H,
        // 预览没选商品时用内置示例；导出时没有关联商品，变量都按空处理（相关图层隐藏）
        product: args.product ?? (args.placeholders ? SAMPLE_PRODUCT_DATA : EMPTY_PRODUCT),
        fonts,
        image: (l) => (hrefs.has(l.id) ? { href: hrefs.get(l.id)! } : null),
        placeholders: args.placeholders,
      });
      const png = await sharp(Buffer.from(svg), { limitInputPixels: false, unlimited: true }).png({ compressionLevel: 3 }).toBuffer();
      return { png, issues };
    },
  };
}

export type LayoutComposer = Awaited<ReturnType<typeof layoutComposer>>;

/** 编辑器和缩略图用的示例：选了示例图就用它，否则用示例商品的原图当主图。 */
export async function layoutSampleData(sample: LayoutSample): Promise<{ product: ComposeProduct | null; mainKey: string | null }> {
  const [productRows, resultRow] = await Promise.all([
    sample.productId ? getDb().select().from(products).where(eq(products.id, sample.productId)) : Promise.resolve([]),
    sample.resultId
      ? getDb().select({ key: results.storageKey }).from(results).where(eq(results.id, sample.resultId)).then((r) => r[0])
      : Promise.resolve(undefined),
  ]);
  const p = productRows[0];
  const product = p
    ? { name: p.name, sku: p.sku, category: p.category, sellingPoints: p.sellingPoints, cutoutKey: p.cutoutImageKey ?? p.originalImageKey }
    : null;
  return { product, mainKey: resultRow?.key ?? p?.originalImageKey ?? null };
}

/** 模板缩略图：用编辑器里选的示例，缺图的地方画占位框。直接按缩略图尺寸渲染，比渲染大图再缩小快。 */
export async function layoutPreview(row: Layout & { doc: LayoutDoc }, maxSide: number): Promise<Buffer> {
  const { product, mainKey } = await layoutSampleData(row.sample ?? {});
  const main = mainKey ? ((await getStorage().get(mainKey))?.data ?? null) : null;
  const k = Math.min(1, maxSide / Math.max(row.doc.width, row.doc.height));
  const doc = resizeDoc(row.doc, Math.max(1, Math.round(row.doc.width * k)), Math.max(1, Math.round(row.doc.height * k)));
  const out = await (await layoutComposer(doc)).compose({ main, product, placeholders: true });
  const { default: sharp } = await import("sharp");
  return sharp(out.png).webp({ quality: 82 }).toBuffer();
}
