import "server-only";
import { describeErrorCode, fileUrl, type TaskWithResults } from "@feiai/core";
import type { Product, Template } from "@feiai/db";
import type { ProductView, TaskView, TemplateView } from "./types";

export function toTaskView(t: TaskWithResults): TaskView {
  return {
    id: t.id,
    tool: t.tool,
    provider: t.provider,
    model: t.model,
    status: t.status,
    cost: t.cost,
    count: t.input.count,
    aspectRatio: t.input.aspectRatio,
    userPrompt: t.input.userPrompt ?? null,
    productId: t.input.productId ?? null,
    templateId: t.input.templateId ?? null,
    error: t.status === "failed" ? t.error : null,
    errorLabel: t.status === "failed" ? describeErrorCode(t.errorCode) : null,
    createdAt: t.createdAt.toISOString(),
    results: t.results
      .filter((r) => r.storageKey)
      .map((r) => ({ id: r.id, url: fileUrl(r.storageKey)!, width: r.width, height: r.height })),
  };
}

export function toProductView(p: Product): ProductView {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    sellingPoints: p.sellingPoints,
    imageUrl: fileUrl(p.cutoutImageKey ?? p.originalImageKey),
  };
}

export function toTemplateView(t: Template): TemplateView {
  const [a = "#888888", b = "#555555"] = (t.swatch ?? "").split("/");
  return { id: t.id, tool: t.tool, name: t.name, swatch: [a, b] };
}
