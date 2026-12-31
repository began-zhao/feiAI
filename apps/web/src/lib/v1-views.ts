import "server-only";
import { describeErrorCode, type ModelOption, type TaskWithResults } from "@feiai/core";
import type { Product, Result, Template, User } from "@feiai/db";

/**
 * 开放接口的返回结构。字段一旦发布就不要改名、不要删，只能加（见 packages/core/src/api/openapi.ts）。
 * 文件地址都是绝对地址，指向 /api/v1/files/…，下载时同样带上 Bearer token。
 */

export const v1FileUrl = (origin: string, key: string | null | undefined) => (key ? `${origin}/api/v1/files/${key}` : null);

export function toV1Me(u: User) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, credits: u.creditBalance };
}

export function toV1Result(r: Result, origin: string) {
  return {
    id: r.id,
    index: r.index,
    type: r.type,
    url: v1FileUrl(origin, r.storageKey),
    mime: r.mime,
    width: r.width,
    height: r.height,
    posterUrl: r.type === "video" ? v1FileUrl(origin, r.posterKey) : null,
    durationMs: r.type === "video" || r.type==="audio" ? r.durationMs : null,
    text: r.type === "text" ? r.text : null,
  };
}

const TERMINAL = new Set(["succeeded", "failed", "canceled"]);
export const isTerminal = (status: string) => TERMINAL.has(status);

export function toV1Task(t: TaskWithResults, origin: string) {
  const edit = t.input.edit;
  return {
    id: t.id,
    status: t.status,
    tool: t.tool,
    provider: t.provider,
    model: t.model,
    cost: t.cost,
    count: t.input.count,
    aspectRatio: t.tool === "edit" ? null : t.input.aspectRatio,
    sourceResultId:t.sourceResultId,mediaEdit:t.input.mediaEdit,composition:t.input.composition ? {sources:t.input.composition.sources} : undefined,
    duration: t.input.mediaEdit ? (t.input.mediaEdit.to-t.input.mediaEdit.from) : t.tool === "video" ? (t.input.duration ?? 5) : null,
    prompt: t.input.userPrompt ?? null,
    productId: t.input.productId ?? null,
    templateId: t.input.templateId ?? null,
    batchId: t.batchId,
    edit: edit
      ? { op: edit.op, sourceResultId: t.sourceResultId, scale: edit.scale ?? null, expand: edit.expand ?? null }
      : null,
    error:
      t.status === "failed"
        ? { code: t.errorCode ?? "unknown", message: t.error ?? "生成失败", label: describeErrorCode(t.errorCode) }
        : null,
    createdAt: t.createdAt.toISOString(),
    startedAt: t.startedAt?.toISOString() ?? null,
    finishedAt: t.finishedAt?.toISOString() ?? null,
    results: [...t.results].sort((a, b) => a.index - b.index).filter((r) => r.storageKey || r.text).map((r) => toV1Result(r, origin)),
  };
}

export function toV1Model(m: ModelOption) {
  return {
    providerId: m.providerId,
    providerName: m.providerName,
    modelId: m.id,
    name: m.name,
    tools: m.tools,
    creditsPerImage: m.creditsPerImage,
    supportsReference: m.supportsReference,
    editOps: m.tools.includes("edit") ? (m.editOps ?? []) : [],
  };
}

export function toV1Template(t: Template, origin: string) {
  return { id: t.id, tool: t.tool, name: t.name, prompt: t.prompt, coverUrl: v1FileUrl(origin, t.coverKey) };
}

export function toV1Product(p: Product, origin: string) {
  return {
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    sellingPoints: p.sellingPoints,
    imageUrl: v1FileUrl(origin, p.originalImageKey),
    cutoutUrl: v1FileUrl(origin, p.cutoutImageKey),
    cutoutStatus: p.cutoutStatus,
    archived: p.archivedAt !== null,
    updatedAt: p.updatedAt.toISOString(),
  };
}
