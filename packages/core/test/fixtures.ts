/** 单元测试用的数据构造函数：只填测试关心的字段，其余给合理的默认值。 */
import type { Product, Template, ToolKind } from "@feiai/db";
import type { ModelOption } from "../src/providers/registry";
import type { Lookup } from "../src/task-spec";

const at = new Date("2026-01-01T00:00:00Z");

export function product(over: Partial<Product> = {}): Product {
  return {
    id: "p1",
    sku: "SKU-1",
    name: "保温杯",
    category: "杯壶",
    sellingPoints: ["316 不锈钢", "12 小时保温"],
    originalImageKey: "products/p1/original.jpg",
    cutoutImageKey: "products/p1/cutout.png",
    cutoutStatus: "manual",
    cutoutError: null,
    cutoutLockedAt: null,
    archivedAt: null,
    createdBy: null,
    createdAt: at,
    updatedAt: at,
    ...over,
  };
}

export function template(over: Partial<Template> & { tool?: ToolKind } = {}): Template {
  return {
    id: "t1",
    tool: "scene",
    name: "北欧暖木",
    prompt: "北欧风格的木质桌面，柔和的自然光",
    swatch: null,
    coverKey: null,
    sortOrder: 0,
    createdBy: null,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
    ...over,
  };
}

export function model(over: Partial<ModelOption> = {}): ModelOption {
  return {
    providerId: "mock",
    providerName: "Mock",
    id: "mock-image",
    name: "Mock 示意图",
    tools: ["scene", "white_bg", "free"],
    creditsPerImage: 8,
    supportsReference: true,
    ...over,
  };
}

export const videoModel = (over: Partial<ModelOption> = {}) =>
  model({ id: "mock-video", name: "Mock 示意视频", tools: ["video"], creditsPerImage: 2, ...over });

export function lookup(over: { products?: Product[]; templates?: Template[]; models?: ModelOption[] } = {}): Lookup {
  const products = over.products ?? [product()];
  const templates = over.templates ?? [template(), template({ id: "tv", tool: "video", name: "缓慢推近", prompt: "镜头缓慢推近" })];
  return {
    products: new Map(products.map((p) => [p.id, p])),
    templates: new Map(templates.map((t) => [t.id, t])),
    models: over.models ?? [model(), videoModel()],
  };
}
