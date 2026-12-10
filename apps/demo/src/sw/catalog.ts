/**
 * 商品库和模板（演示站版），对应 packages/core/src/products.ts、templates.ts，规则一致：
 * SKU 不区分大小写去重、归档不删除、只更新传了的字段、创建者和管理员能改模板。
 * 演示站不跑自动抠图（浏览器里没有抠图模型），透明图只能手动上传。
 */
import { checkRow, type ExistingProduct } from "@feiai/core/product-import";
import { AppError } from "@feiai/core/task-spec";
import type { CreateProductBody, CreateTemplateBody, ImportItem, ProductQuery, UpdateProductBody, UpdateTemplateBody } from "@feiai/core/validation";
import type { Product, Template } from "@feiai/db";
import { saveImage } from "./files";
import { HttpError } from "./http";
import type { DemoState } from "./store";

const shortId = () => crypto.randomUUID().slice(0, 8);
const byCreatedDesc = (a: Product, b: Product) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);

export function getProduct(s: DemoState, id: string): Product {
  const p = s.data.products.find((x) => x.id === id);
  if (!p) throw new AppError("not_found", "商品不存在");
  return p;
}

const skuTaken = (s: DemoState, sku: string, exceptId?: string) =>
  s.data.products.find((p) => p.sku.toLowerCase() === sku.toLowerCase() && p.id !== exceptId);

// ---------------------------------------------------------------- 查询

export function listProducts(s: DemoState, q: ProductQuery): { items: Product[]; next: string | null } {
  const limit = q.limit ?? 60;
  const text = q.q?.trim().toLowerCase();
  const filter = q.filter ?? "all";
  const [cTime, cId] = q.cursor?.split("|") ?? [];
  const cursor = cTime && cId ? { at: new Date(cTime).getTime(), id: cId } : null;
  const ids = q.ids ? new Set(q.ids) : null;
  const rows = s.data.products
    .filter((p) =>
      ids
        ? ids.has(p.id)
        : (filter === "archived" ? !!p.archivedAt : !p.archivedAt) &&
          (filter !== "no_image" || !p.originalImageKey) &&
          (filter !== "cutout_failed" || p.cutoutStatus === "failed") &&
          (!q.category || p.category === q.category) &&
          (!text ||
            p.sku.toLowerCase().includes(text) ||
            p.name.toLowerCase().includes(text) ||
            p.sellingPoints.some((x) => x.toLowerCase().includes(text))),
    )
    .filter((p) => !cursor || p.createdAt.getTime() < cursor.at || (p.createdAt.getTime() === cursor.at && p.id < cursor.id))
    .sort(byCreatedDesc);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page, next: rows.length > limit && last ? `${last.createdAt.toISOString()}|${last.id}` : null };
}

export function productStats(s: DemoState) {
  const active = s.data.products.filter((p) => !p.archivedAt);
  const cats = new Map<string, number>();
  for (const p of active) if (p.category) cats.set(p.category, (cats.get(p.category) ?? 0) + 1);
  return {
    active: active.length,
    archived: s.data.products.length - active.length,
    noImage: active.filter((p) => !p.originalImageKey).length,
    cutoutFailed: active.filter((p) => p.cutoutStatus === "failed").length,
    cutoutActive: active.filter((p) => p.cutoutStatus === "pending" || p.cutoutStatus === "running").length,
    cutoutMissing: active.filter((p) => p.cutoutStatus === "none" && p.originalImageKey).length,
    categories: [...cats].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
}

export const activeProducts = (s: DemoState) => s.data.products.filter((p) => !p.archivedAt).sort(byCreatedDesc);

export function lookupProducts(s: DemoState, skus: string[]): ExistingProduct[] {
  const want = new Set(skus.map((x) => x.toLowerCase()));
  return s.data.products
    .filter((p) => want.has(p.sku.toLowerCase()))
    .map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      sellingPoints: p.sellingPoints,
      hasImage: !!p.originalImageKey,
      archived: !!p.archivedAt,
    }));
}

// ---------------------------------------------------------------- 写入

const touch = (p: Product, patch: Partial<Product>) => Object.assign(p, patch, { updatedAt: new Date() });

async function storeImage(productId: string, name: "original" | "cutout", file: Blob) {
  return saveImage(file, (ext) => `products/${productId}/${name}-${shortId()}.${ext}`);
}

export async function createProduct(s: DemoState, body: CreateProductBody, image?: Blob): Promise<Product> {
  if (skuTaken(s, body.sku)) throw new AppError("conflict", `SKU ${body.sku} 已存在`);
  const id = crypto.randomUUID();
  const saved = image ? await storeImage(id, "original", image) : null;
  const now = new Date();
  const product: Product = {
    id,
    sku: body.sku,
    name: body.name,
    category: body.category || null,
    sellingPoints: body.sellingPoints,
    originalImageKey: saved?.key ?? null,
    cutoutImageKey: null,
    cutoutStatus: "none",
    cutoutError: null,
    cutoutLockedAt: null,
    archivedAt: null,
    createdBy: s.data.meId,
    createdAt: now,
    updatedAt: now,
  };
  s.data.products.push(product);
  return product;
}

export function updateProduct(s: DemoState, id: string, patch: UpdateProductBody): Product {
  const p = getProduct(s, id);
  if (patch.sku && skuTaken(s, patch.sku, id)) throw new AppError("conflict", `SKU ${patch.sku} 已存在`);
  const { archived, category, ...rest } = patch;
  return touch(p, {
    ...rest,
    ...(category !== undefined ? { category: category || null } : {}),
    ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
  });
}

export async function setProductImage(s: DemoState, id: string, image: Blob): Promise<Product> {
  const p = getProduct(s, id);
  const saved = await storeImage(id, "original", image);
  return touch(p, { originalImageKey: saved.key, cutoutImageKey: null, cutoutStatus: "none", cutoutError: null });
}

/** 有没有透明像素（浏览器里画一遍看 alpha） */
async function hasTransparency(file: Blob): Promise<boolean> {
  const bmp = await createImageBitmap(file);
  const w = Math.min(bmp.width, 512);
  const h = Math.max(1, Math.round((bmp.height / bmp.width) * w));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 250) return true;
  return false;
}

export async function setProductCutout(s: DemoState, id: string, image: Blob): Promise<Product> {
  const p = getProduct(s, id);
  if (!(await hasTransparency(image))) throw new AppError("invalid", "透明图要有透明通道（PNG 或 WebP）");
  const saved = await storeImage(id, "cutout", image);
  return touch(p, { cutoutImageKey: saved.key, cutoutStatus: "manual", cutoutError: null });
}

export function clearProductCutout(s: DemoState, id: string): Product {
  return touch(getProduct(s, id), { cutoutImageKey: null, cutoutStatus: "none", cutoutError: null });
}

export async function importProducts(s: DemoState, items: ImportItem[], files: Map<string, Blob>) {
  const out: { sku: string; status: "created" | "updated" | "error"; error?: string; id?: string }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const lower = item.sku.toLowerCase();
    if (seen.has(lower)) {
      out.push({ sku: item.sku, status: "error", error: "同一批里 SKU 重复" });
      continue;
    }
    seen.add(lower);
    const found = skuTaken(s, item.sku);
    const problems = checkRow(item, !found);
    const image = item.image ? files.get(item.image) : undefined;
    if (item.image && !image) problems.push("图片没有上传");
    if (problems.length) {
      out.push({ sku: item.sku, status: "error", error: problems.join("；") });
      continue;
    }
    try {
      if (found) {
        const saved = image ? await storeImage(found.id, "original", image) : null;
        touch(found, {
          ...(item.name !== undefined ? { name: item.name } : {}),
          ...(item.category !== undefined ? { category: item.category || null } : {}),
          ...(item.sellingPoints !== undefined ? { sellingPoints: item.sellingPoints } : {}),
          ...(saved ? { originalImageKey: saved.key, cutoutImageKey: null, cutoutStatus: "none" as const } : {}),
          archivedAt: null,
        });
        out.push({ sku: found.sku, status: "updated", id: found.id });
      } else {
        const p = await createProduct(s, { sku: item.sku, name: item.name!, category: item.category, sellingPoints: item.sellingPoints ?? [] }, image);
        out.push({ sku: p.sku, status: "created", id: p.id });
      }
    } catch (err) {
      out.push({ sku: item.sku, status: "error", error: err instanceof AppError || err instanceof HttpError ? err.message : "保存失败" });
    }
  }
  return out;
}

// ---------------------------------------------------------------- 模板

type Actor = { id: string; role: string };

export const canEditTemplate = (actor: Actor, t: Template) => actor.role === "admin" || (t.createdBy !== null && t.createdBy === actor.id);
const templateOrder = (a: Template, b: Template) => a.sortOrder - b.sortOrder || a.createdAt.getTime() - b.createdAt.getTime();

export const allTemplates = (s: DemoState) => [...s.data.templates].sort(templateOrder);
export const activeTemplates = (s: DemoState) => allTemplates(s).filter((t) => !t.archivedAt);

export function listTemplates(s: DemoState, actor: Actor) {
  return allTemplates(s).map((t) => ({
    ...t,
    author: t.createdBy ? (s.data.users.find((u) => u.id === t.createdBy)?.name ?? null) : null,
    canEdit: canEditTemplate(actor, t),
  }));
}

function getTemplate(s: DemoState, id: string): Template {
  const t = s.data.templates.find((x) => x.id === id);
  if (!t) throw new AppError("not_found", "模板不存在");
  return t;
}

function editable(s: DemoState, actor: Actor, id: string): Template {
  const t = getTemplate(s, id);
  if (!canEditTemplate(actor, t)) throw new AppError("invalid", t.createdBy ? "只有创建者和管理员可以修改这个模板" : "内置模板只有管理员可以修改");
  return t;
}

const DEFAULT_SWATCH: Record<string, string> = { scene: "#EADFCF/#B88B5F", white_bg: "#F3F3F1/#E4E4E0", video: "#2F4A63/#7FA3C2" };

export function createTemplate(s: DemoState, actor: Actor, body: CreateTemplateBody): Template {
  const last = Math.max(0, ...s.data.templates.filter((t) => t.tool === body.tool).map((t) => t.sortOrder));
  const now = new Date();
  const t: Template = {
    id: crypto.randomUUID(),
    tool: body.tool,
    name: body.name,
    prompt: body.prompt,
    swatch: body.swatch ? body.swatch.join("/") : DEFAULT_SWATCH[body.tool]!,
    coverKey: null,
    sortOrder: last + 1,
    createdBy: actor.id,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  s.data.templates.push(t);
  return t;
}

export function updateTemplate(s: DemoState, actor: Actor, id: string, patch: UpdateTemplateBody): Template {
  const t = editable(s, actor, id);
  const { move, archived, swatch, ...rest } = patch;
  if (move) {
    if (actor.role !== "admin") throw new AppError("invalid", "只有管理员可以调整模板顺序");
    const list = activeTemplates(s).filter((x) => x.tool === t.tool);
    const i = list.findIndex((x) => x.id === t.id);
    const j = move === "up" ? i - 1 : i + 1;
    if (i >= 0 && j >= 0 && j < list.length) {
      [list[i], list[j]] = [list[j]!, list[i]!];
      list.forEach((x, k) => (x.sortOrder = k + 1));
    }
  }
  return Object.assign(t, rest, {
    ...(swatch ? { swatch: swatch.join("/") } : {}),
    ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
    updatedAt: new Date(),
  });
}

export async function setTemplateCover(s: DemoState, actor: Actor, id: string, image: Blob): Promise<Template> {
  const t = editable(s, actor, id);
  const saved = await saveImage(image, (ext) => `templates/${id}/cover-${shortId()}.${ext}`);
  return Object.assign(t, { coverKey: saved.key, updatedAt: new Date() });
}

export function clearTemplateCover(s: DemoState, actor: Actor, id: string): Template {
  return Object.assign(editable(s, actor, id), { coverKey: null, updatedAt: new Date() });
}

export function duplicateTemplate(s: DemoState, actor: Actor, id: string): Template {
  const src = getTemplate(s, id);
  return createTemplate(s, actor, {
    tool: src.tool as CreateTemplateBody["tool"],
    name: `${src.name} 副本`.slice(0, 30),
    prompt: src.prompt,
    swatch: src.swatch ? (src.swatch.split("/") as [string, string]) : undefined,
  });
}
