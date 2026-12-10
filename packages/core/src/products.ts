/**
 * 商品库（服务端）：列表筛选、新建编辑、归档、换图、批量导入，以及自动抠图任务的排队和领取。
 *
 * 商品团队共享，所有成员都能新建、编辑、归档（归档可以恢复，不做硬删除：任务、批次、排版都可能引用它）。
 * 图片的存储 key 每次都带随机后缀：文件接口按 key 长期缓存，换图后必须是新地址。
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import {
  and,
  desc,
  eq,
  getDb,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  products,
  sql,
  type CutoutStatus,
  type Product,
  type SQL,
} from "@feiai/db";
import { checkRow, type ExistingProduct } from "./product-import";
import { getStorage } from "./storage";
import { AppError } from "./task-spec";
import type { CreateProductBody, ImportItem, ProductQuery, UpdateProductBody } from "./validation";

export const MAX_PRODUCT_IMAGE_BYTES = 10 * 1024 * 1024;

/** 自动抠图：CUTOUT_MODEL=off 关闭，其余值见 @feiai/cutout 的模型列表（默认 u2net）。 */
export function cutoutEnabled(): boolean {
  return (process.env.CUTOUT_MODEL ?? "").trim().toLowerCase() !== "off";
}

export interface ImageInput {
  data: Buffer;
}

/** 校验图片真实格式（不信任文件名和前端给的 MIME），返回规范的扩展名和 MIME。 */
export async function inspectImage(data: Buffer): Promise<{ ext: string; mime: string; width: number; height: number; hasAlpha: boolean }> {
  if (data.length === 0) throw new AppError("invalid", "图片是空的");
  if (data.length > MAX_PRODUCT_IMAGE_BYTES) throw new AppError("invalid", "图片不能超过 10MB");
  let meta: sharp.Metadata;
  try {
    meta = await sharp(data).metadata();
  } catch {
    throw new AppError("invalid", "图片读不出来，可能已损坏");
  }
  const kind = { png: ["png", "image/png"], jpeg: ["jpg", "image/jpeg"], webp: ["webp", "image/webp"] }[meta.format as string];
  if (!kind || !meta.width || !meta.height) throw new AppError("invalid", "图片只支持 PNG、JPG、WebP");
  if (meta.width * meta.height > 64_000_000) throw new AppError("invalid", "图片尺寸太大（超过 6400 万像素）");
  return { ext: kind[0]!, mime: kind[1]!, width: meta.width, height: meta.height, hasAlpha: !!meta.hasAlpha };
}

async function storeImage(productId: string, name: "original" | "cutout", image: ImageInput): Promise<string> {
  const info = await inspectImage(image.data);
  const key = `products/${productId}/${name}-${randomUUID().slice(0, 8)}.${info.ext}`;
  await getStorage().put(key, image.data, info.mime);
  return key;
}

/** 换了原图之后透明图的状态：开了自动抠图就排队，否则清空。 */
const afterNewOriginal = (): Pick<Product, "cutoutImageKey" | "cutoutStatus" | "cutoutError" | "cutoutLockedAt"> => ({
  cutoutImageKey: null,
  cutoutStatus: cutoutEnabled() ? "pending" : "none",
  cutoutError: null,
  cutoutLockedAt: null,
});

// ---------------------------------------------------------------- 查询

export interface ProductPage {
  items: Product[];
  next: string | null;
}

function productFilter(query: ProductQuery): SQL | undefined {
  if (query.ids) return inArray(products.id, query.ids.length ? query.ids : ["00000000-0000-0000-0000-000000000000"]);
  const q = query.q?.trim().replace(/[%_\\]/g, (c) => `\\${c}`);
  const filter = query.filter ?? "all";
  return and(
    filter === "archived" ? isNotNull(products.archivedAt) : isNull(products.archivedAt),
    filter === "no_image" ? isNull(products.originalImageKey) : undefined,
    filter === "cutout_failed" ? eq(products.cutoutStatus, "failed") : undefined,
    query.category ? eq(products.category, query.category) : undefined,
    q ? or(ilike(products.sku, `%${q}%`), ilike(products.name, `%${q}%`), sql`${products.sellingPoints}::text ilike ${`%${q}%`}`) : undefined,
  );
}

/** 游标是「创建时间|id」，和作品库一样用数据库的微秒精度。 */
function decodeCursor(cursor: string | undefined): SQL | undefined {
  const [time, id] = (cursor ?? "").split("|");
  if (!time || !id || !/^[0-9a-f-]{36}$/i.test(id) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(time)) return undefined;
  return sql`(${products.createdAt}, ${products.id}) < (${time}::timestamptz, ${id}::uuid)`;
}

export async function listProducts(query: ProductQuery): Promise<ProductPage> {
  const limit = query.limit ?? 60;
  const rows = await getDb()
    .select({
      p: products,
      cursorAt: sql<string>`to_char(${products.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(products)
    .where(and(productFilter(query), decodeCursor(query.cursor)))
    .orderBy(desc(products.createdAt), desc(products.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page.map((r) => r.p), next: rows.length > limit && last ? `${last.cursorAt}|${last.p.id}` : null };
}

export interface ProductStats {
  active: number;
  archived: number;
  noImage: number;
  cutoutFailed: number;
  cutoutActive: number;
  /** 有原图、但从没抠过图的（比如升级前就有的商品、抠图关闭时上传的） */
  cutoutMissing: number;
  categories: { name: string; count: number }[];
}

export async function productStats(): Promise<ProductStats> {
  const db = getDb();
  const [counts, categories] = await Promise.all([
    db
      .select({
        active: sql<number>`count(*) filter (where ${products.archivedAt} is null)::int`,
        archived: sql<number>`count(*) filter (where ${products.archivedAt} is not null)::int`,
        noImage: sql<number>`count(*) filter (where ${products.archivedAt} is null and ${products.originalImageKey} is null)::int`,
        cutoutFailed: sql<number>`count(*) filter (where ${products.archivedAt} is null and ${products.cutoutStatus} = 'failed')::int`,
        cutoutActive: sql<number>`count(*) filter (where ${products.archivedAt} is null and ${products.cutoutStatus} in ('pending', 'running'))::int`,
        cutoutMissing: sql<number>`count(*) filter (where ${products.archivedAt} is null and ${products.cutoutStatus} = 'none' and ${products.originalImageKey} is not null)::int`,
      })
      .from(products),
    db
      .select({ name: products.category, count: sql<number>`count(*)::int` })
      .from(products)
      .where(and(isNull(products.archivedAt), isNotNull(products.category)))
      .groupBy(products.category)
      .orderBy(desc(sql`count(*)`), products.category),
  ]);
  return { ...counts[0]!, categories: categories.map((c) => ({ name: c.name!, count: c.count })) };
}

/** 选择器用：没归档的商品，新的在前。 */
export async function activeProducts(): Promise<Product[]> {
  return getDb().select().from(products).where(isNull(products.archivedAt)).orderBy(desc(products.createdAt));
}

export async function productsByIds(ids: string[]): Promise<Product[]> {
  if (ids.length === 0) return [];
  return getDb().select().from(products).where(inArray(products.id, ids));
}

export async function getProduct(id: string): Promise<Product> {
  const [row] = await getDb().select().from(products).where(eq(products.id, id));
  if (!row) throw new AppError("not_found", "商品不存在");
  return row;
}

/** 不区分大小写查 SKU，返回导入预览需要的信息。 */
export async function lookupProducts(skus: string[]): Promise<ExistingProduct[]> {
  const lower = [...new Set(skus.map((s) => s.toLowerCase()))];
  if (lower.length === 0) return [];
  const rows: Product[] = [];
  for (let i = 0; i < lower.length; i += 1000) {
    const part = lower.slice(i, i + 1000);
    rows.push(...(await getDb().select().from(products).where(inArray(sql`lower(${products.sku})`, part))));
  }
  return rows.map(toExisting);
}

const toExisting = (p: Product): ExistingProduct => ({
  id: p.id,
  sku: p.sku,
  name: p.name,
  category: p.category,
  sellingPoints: p.sellingPoints,
  hasImage: !!p.originalImageKey,
  archived: !!p.archivedAt,
});

async function skuTaken(sku: string, exceptId?: string): Promise<Product | undefined> {
  const [row] = await getDb()
    .select()
    .from(products)
    .where(and(sql`lower(${products.sku}) = ${sku.toLowerCase()}`, exceptId ? sql`${products.id} <> ${exceptId}` : undefined));
  return row;
}

// ---------------------------------------------------------------- 写入

export async function createProduct(userId: string, body: CreateProductBody, image?: ImageInput): Promise<Product> {
  if (await skuTaken(body.sku)) throw new AppError("conflict", `SKU ${body.sku} 已存在`);
  if (image) await inspectImage(image.data);
  const id = randomUUID();
  const key = image ? await storeImage(id, "original", image) : null;
  const [row] = await getDb()
    .insert(products)
    .values({
      id,
      sku: body.sku,
      name: body.name,
      category: body.category || null,
      sellingPoints: body.sellingPoints,
      createdBy: userId,
      originalImageKey: key,
      ...(key ? afterNewOriginal() : {}),
    })
    .returning();
  return row!;
}

export async function updateProduct(id: string, patch: UpdateProductBody): Promise<Product> {
  await getProduct(id);
  if (patch.sku && (await skuTaken(patch.sku, id))) throw new AppError("conflict", `SKU ${patch.sku} 已存在`);
  const { archived, category, ...rest } = patch;
  const [row] = await getDb()
    .update(products)
    .set({
      ...rest,
      ...(category !== undefined ? { category: category || null } : {}),
      ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(products.id, id))
    .returning();
  return row!;
}

/** 换原图：旧的透明图作废，开了自动抠图就重新排队（包括之前手动上传的透明图）。 */
export async function setProductImage(id: string, image: ImageInput): Promise<Product> {
  await getProduct(id);
  const key = await storeImage(id, "original", image);
  const [row] = await getDb()
    .update(products)
    .set({ originalImageKey: key, ...afterNewOriginal(), updatedAt: new Date() })
    .where(eq(products.id, id))
    .returning();
  return row!;
}

/** 手动上传透明图（PNG / WebP，要有透明通道），之后不会被自动抠图覆盖。 */
export async function setProductCutout(id: string, image: ImageInput): Promise<Product> {
  await getProduct(id);
  const info = await inspectImage(image.data);
  if (!info.hasAlpha) throw new AppError("invalid", "透明图要有透明通道（PNG 或 WebP）");
  const key = await storeImage(id, "cutout", image);
  const [row] = await getDb()
    .update(products)
    .set({ cutoutImageKey: key, cutoutStatus: "manual", cutoutError: null, cutoutLockedAt: null, updatedAt: new Date() })
    .where(eq(products.id, id))
    .returning();
  return row!;
}

/** 不用透明图，生成和排版都用原图。 */
export async function clearProductCutout(id: string): Promise<Product> {
  await getProduct(id);
  const [row] = await getDb()
    .update(products)
    .set({ cutoutImageKey: null, cutoutStatus: "none", cutoutError: null, cutoutLockedAt: null, updatedAt: new Date() })
    .where(eq(products.id, id))
    .returning();
  return row!;
}

/**
 * 重新抠图。ids 不传时补齐透明图：抠图失败的，和有原图但从没抠过的。没有原图、已归档、正在处理的商品跳过。
 * 返回排上队的数量。
 */
export async function requestCutout(ids?: string[]): Promise<number> {
  if (!cutoutEnabled()) throw new AppError("invalid", "没有开启自动抠图（CUTOUT_MODEL=off）");
  if (ids && ids.length === 0) return 0;
  const rows = await getDb()
    .update(products)
    .set({ cutoutStatus: "pending", cutoutError: null, cutoutLockedAt: null, updatedAt: new Date() })
    .where(
      and(
        ids ? inArray(products.id, ids) : inArray(products.cutoutStatus, ["failed", "none"]),
        isNotNull(products.originalImageKey),
        isNull(products.archivedAt),
        sql`${products.cutoutStatus} not in ('pending', 'running')`,
      ),
    )
    .returning({ id: products.id });
  return rows.length;
}

// ---------------------------------------------------------------- 批量导入

export interface ImportResult {
  sku: string;
  status: "created" | "updated" | "error";
  error?: string;
  id?: string;
}

/**
 * 导入一批商品（前端分批调用，每批最多 50 个）。逐个处理，一个出错不影响其他的。
 * 已存在的 SKU（不区分大小写）只更新传了的字段，已归档的会恢复；不存在的新建。
 */
export async function importProducts(userId: string, items: ImportItem[], files: Map<string, ImageInput>): Promise<ImportResult[]> {
  const existing = new Map((await lookupProducts(items.map((i) => i.sku))).map((p) => [p.sku.toLowerCase(), p]));
  const seen = new Set<string>();
  const out: ImportResult[] = [];
  for (const item of items) {
    const lower = item.sku.toLowerCase();
    if (seen.has(lower)) {
      out.push({ sku: item.sku, status: "error", error: "同一批里 SKU 重复" });
      continue;
    }
    seen.add(lower);
    const found = existing.get(lower);
    const problems = checkRow(item, !found);
    const image = item.image ? files.get(item.image) : undefined;
    if (item.image && !image) problems.push("图片没有上传");
    if (problems.length) {
      out.push({ sku: item.sku, status: "error", error: problems.join("；") });
      continue;
    }
    try {
      if (image) await inspectImage(image.data);
      if (found) {
        const key = image ? await storeImage(found.id, "original", image) : null;
        await getDb()
          .update(products)
          .set({
            ...(item.name !== undefined ? { name: item.name } : {}),
            ...(item.category !== undefined ? { category: item.category || null } : {}),
            ...(item.sellingPoints !== undefined ? { sellingPoints: item.sellingPoints } : {}),
            ...(key ? { originalImageKey: key, ...afterNewOriginal() } : {}),
            archivedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(products.id, found.id));
        out.push({ sku: found.sku, status: "updated", id: found.id });
      } else {
        const row = await createProduct(
          userId,
          { sku: item.sku, name: item.name!, category: item.category, sellingPoints: item.sellingPoints ?? [] },
          image,
        );
        out.push({ sku: row.sku, status: "created", id: row.id });
      }
    } catch (err) {
      out.push({ sku: item.sku, status: "error", error: err instanceof AppError ? err.message : "保存失败" });
      if (!(err instanceof AppError)) console.error(`导入 ${item.sku} 出错`, err);
    }
  }
  return out;
}

// ---------------------------------------------------------------- 抠图任务（worker 调用）

/** 领取后超过这个时间还没完成，视为 worker 崩溃，可以被重新领取。 */
export const CUTOUT_LOCK_MS = 10 * 60_000;

/** 领取一个待抠图的商品（多个 worker 并发安全）。 */
export async function claimCutout(): Promise<Product | null> {
  const rows = await getDb().execute<{ id: string }>(sql`
    update ${products} set cutout_status = 'running', cutout_locked_at = now()
    where id = (
      select id from ${products}
      where archived_at is null and original_image_key is not null
        and (cutout_status = 'pending'
          or (cutout_status = 'running' and cutout_locked_at < now() - ${`${CUTOUT_LOCK_MS} milliseconds`}::interval))
      order by updated_at
      limit 1
      for update skip locked
    )
    returning id`);
  const id = rows[0]?.id;
  return id ? getProduct(id) : null;
}

/**
 * 写回抠图结果。只有原图没换、状态仍是 running 时才写（处理期间用户换了图或手动上传了透明图，结果作废）。
 * result 为 { key } 表示成功（key 可以是原图本身：原图已经是透明底），{ error } 表示失败。
 */
export async function finishCutout(product: Pick<Product, "id" | "originalImageKey">, result: { key: string } | { error: string }): Promise<boolean> {
  const ok = "key" in result;
  const status: CutoutStatus = ok ? "done" : "failed";
  const rows = await getDb()
    .update(products)
    .set({
      cutoutStatus: status,
      cutoutImageKey: ok ? result.key : null,
      cutoutError: ok ? null : result.error.slice(0, 500),
      cutoutLockedAt: null,
    })
    .where(and(eq(products.id, product.id), eq(products.cutoutStatus, "running"), eq(products.originalImageKey, product.originalImageKey ?? "")))
    .returning({ id: products.id });
  return rows.length > 0;
}

/** worker 领取后发现模型载入不了：放回排队，等模型就绪后再处理。 */
export async function requeueCutout(product: Pick<Product, "id">): Promise<void> {
  await getDb()
    .update(products)
    .set({ cutoutStatus: "pending", cutoutLockedAt: null })
    .where(and(eq(products.id, product.id), eq(products.cutoutStatus, "running")));
}
