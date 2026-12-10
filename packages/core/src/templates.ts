/**
 * 场景 / 背景 / 镜头模板（服务端）。团队共享：所有成员都能新建；创建者和管理员能修改、归档、换封面；
 * 内置模板没有创建者，只有管理员能改。排序只有管理员能调整。
 * 不做硬删除：已有任务、批次、画布按 id 引用模板。归档只是不再出现在选择器里，按 id 引用照常能用
 * （和归档的商品一样），已有的画布和工作流不会因此跑不了。
 */
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { and, asc, desc, eq, getDb, isNull, templates, users, type Template } from "@feiai/db";
import { inspectImage, type ImageInput } from "./products";
import { getStorage } from "./storage";
import { AppError } from "./task-spec";
import type { CreateTemplateBody, UpdateTemplateBody } from "./validation";

type Actor = { id: string; role: string };

export function canEditTemplate(actor: Actor, row: { createdBy: string | null }): boolean {
  return actor.role === "admin" || (row.createdBy !== null && row.createdBy === actor.id);
}

/** 工作台、批量、画布用：没归档的模板，按工具内的顺序。 */
export async function activeTemplates(): Promise<Template[]> {
  return getDb().select().from(templates).where(isNull(templates.archivedAt)).orderBy(asc(templates.sortOrder), asc(templates.createdAt));
}

export interface TemplateRow extends Template {
  author: string | null;
  canEdit: boolean;
}

/** 模板管理页：包括已归档的。 */
export async function listTemplates(actor: Actor): Promise<TemplateRow[]> {
  const rows = await getDb()
    .select({ t: templates, author: users.name })
    .from(templates)
    .leftJoin(users, eq(users.id, templates.createdBy))
    .orderBy(asc(templates.sortOrder), asc(templates.createdAt));
  return rows.map(({ t, author }) => ({ ...t, author, canEdit: canEditTemplate(actor, t) }));
}

export async function getTemplate(id: string): Promise<Template> {
  const [row] = await getDb().select().from(templates).where(eq(templates.id, id));
  if (!row) throw new AppError("not_found", "模板不存在");
  return row;
}

const DEFAULT_SWATCH: Record<string, [string, string]> = {
  scene: ["#EADFCF", "#B88B5F"],
  white_bg: ["#F3F3F1", "#E4E4E0"],
  video: ["#2F4A63", "#7FA3C2"],
};

export async function createTemplate(actor: Actor, body: CreateTemplateBody): Promise<Template> {
  const db = getDb();
  const [last] = await db
    .select({ sortOrder: templates.sortOrder })
    .from(templates)
    .where(eq(templates.tool, body.tool))
    .orderBy(desc(templates.sortOrder))
    .limit(1);
  const [row] = await db
    .insert(templates)
    .values({
      tool: body.tool,
      name: body.name,
      prompt: body.prompt,
      swatch: (body.swatch ?? DEFAULT_SWATCH[body.tool]!).join("/"),
      sortOrder: (last?.sortOrder ?? 0) + 1,
      createdBy: actor.id,
    })
    .returning();
  return row!;
}

async function editable(actor: Actor, id: string): Promise<Template> {
  const row = await getTemplate(id);
  if (!canEditTemplate(actor, row)) {
    throw new AppError("invalid", row.createdBy ? "只有创建者和管理员可以修改这个模板" : "内置模板只有管理员可以修改");
  }
  return row;
}

export async function updateTemplate(actor: Actor, id: string, patch: UpdateTemplateBody): Promise<Template> {
  const row = await editable(actor, id);
  const { move, archived, swatch, ...rest } = patch;
  if (move) {
    if (actor.role !== "admin") throw new AppError("invalid", "只有管理员可以调整模板顺序");
    await moveTemplate(row, move);
  }
  const [updated] = await getDb()
    .update(templates)
    .set({
      ...rest,
      ...(swatch ? { swatch: swatch.join("/") } : {}),
      ...(archived !== undefined ? { archivedAt: archived ? new Date() : null } : {}),
      updatedAt: new Date(),
    })
    .where(eq(templates.id, id))
    .returning();
  return updated!;
}

/** 和同一工具里相邻的（没归档的）模板交换顺序。sortOrder 相同时先拉开再交换。 */
async function moveTemplate(row: Template, dir: "up" | "down"): Promise<void> {
  await getDb().transaction(async (tx) => {
    const list = await tx
      .select({ id: templates.id, sortOrder: templates.sortOrder })
      .from(templates)
      .where(and(eq(templates.tool, row.tool), isNull(templates.archivedAt)))
      .orderBy(asc(templates.sortOrder), asc(templates.createdAt));
    const i = list.findIndex((t) => t.id === row.id);
    const j = dir === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    // 重新编号 1..n，顺带修好重复的 sortOrder
    for (const [k, t] of list.entries()) {
      if (t.sortOrder !== k + 1) await tx.update(templates).set({ sortOrder: k + 1 }).where(eq(templates.id, t.id));
    }
  });
}

/** 封面图：裁成 3:4 的 WebP（工作台里的模板卡片是竖的），存成新 key。 */
export async function setTemplateCover(actor: Actor, id: string, image: ImageInput): Promise<Template> {
  await editable(actor, id);
  await inspectImage(image.data);
  const data = await sharp(image.data).rotate().resize(480, 640, { fit: "cover", position: "attention" }).webp({ quality: 84 }).toBuffer();
  const key = `templates/${id}/cover-${randomUUID().slice(0, 8)}.webp`;
  await getStorage().put(key, data, "image/webp");
  const [row] = await getDb().update(templates).set({ coverKey: key, updatedAt: new Date() }).where(eq(templates.id, id)).returning();
  return row!;
}

export async function clearTemplateCover(actor: Actor, id: string): Promise<Template> {
  await editable(actor, id);
  const [row] = await getDb().update(templates).set({ coverKey: null, updatedAt: new Date() }).where(eq(templates.id, id)).returning();
  return row!;
}

/** 复制一份（任何人都可以），名字加「副本」，归自己。 */
export async function duplicateTemplate(actor: Actor, id: string): Promise<Template> {
  const src = await getTemplate(id);
  return createTemplate(actor, {
    tool: src.tool as CreateTemplateBody["tool"],
    name: `${src.name} 副本`.slice(0, 30),
    prompt: src.prompt,
    swatch: (src.swatch?.split("/") as [string, string] | undefined) ?? undefined,
  });
}
