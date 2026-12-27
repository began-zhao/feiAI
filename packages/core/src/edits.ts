/**
 * 图片编辑：提交编辑任务、查编辑记录。
 *
 * 原图可以是作品库里的结果（团队可见）、自己上传的图，或者商品的原图 / 透明图。
 * 编辑任务和生成任务走同一个队列和额度账本（tool = edit），结果进作品库；
 * tasks.source_result_id 记下在哪张结果上编辑的，编辑器据此显示版本记录。
 */
import { randomUUID } from "node:crypto";
import { and, eq, getDb, inArray, products, results, tasks, uploads, type Result, type Task } from "@feiai/db";
import { imageSize } from "./edit/image";
import { EDIT_META, MIN_EDIT_SIDE, MAX_EDIT_SIDE, type EditOp } from "./edit/ops";
import { listModels } from "./providers/registry";
import { getStorage } from "./storage";
import { findAigcLabel } from "./aigc";
import { AppError, buildEditSpec } from "./task-spec";
import { enqueueTasks } from "./tasks";
import type { CreateEditBody } from "./validation";

export * from "./edit/ops";

export const MAX_MASK_BYTES = 5 * 1024 * 1024;

export interface EditSource {
  key: string;
  resultId?: string;
  generated?: boolean;
  productId?: string;
  width: number;
  height: number;
}

/** 找到原图并读出尺寸。作品库的结果团队内都能编辑；上传的图只能用自己的。 */
export async function resolveEditSource(userId: string, source: CreateEditBody["source"], local = false): Promise<EditSource> {
  const db = getDb();
  let key: string | null | undefined;
  let resultId: string | undefined;
  let productId: string | undefined;
  if (source.kind === "result") {
    const [row] = await db
      .select({ key: results.storageKey, type: results.type, input: tasks.input })
      .from(results)
      .innerJoin(tasks, eq(tasks.id, results.taskId))
      .where(eq(results.id, source.id));
    if (!row) throw new AppError("not_found", "图片不存在");
    if (row.type !== "image") throw new AppError("invalid", "只能编辑图片");
    key = row.key;
    resultId = source.id;
    productId = row.input.productId;
  } else if (source.kind === "upload") {
    const [row] = await db.select({ key: uploads.storageKey }).from(uploads).where(and(eq(uploads.id, source.id), eq(uploads.userId, userId)));
    key = row?.key;
  } else {
    const [row] = await db.select().from(products).where(eq(products.id, source.id));
    if (!row) throw new AppError("not_found", "商品不存在");
    key = source.image === "cutout" ? row.cutoutImageKey : row.originalImageKey;
    if (!key) throw new AppError("invalid", source.image === "cutout" ? "这个商品还没有透明图" : "这个商品还没有商品图");
    productId = row.id;
  }
  const file = key ? await getStorage().get(key) : null;
  if (!key || !file) throw new AppError("not_found", "图片不存在或无权使用");
  let size: { width: number; height: number };
  try {
    size = await imageSize(file.data);
  } catch {
    throw new AppError("invalid", "图片文件无法识别");
  }
  if (!local && Math.min(size.width, size.height) < MIN_EDIT_SIDE) throw new AppError("invalid", `图片太小了，边长至少 ${MIN_EDIT_SIDE} 像素`);
  if (Math.max(size.width, size.height) > MAX_EDIT_SIDE) throw new AppError("invalid", `图片太大了，边长不能超过 ${MAX_EDIT_SIDE} 像素`);
  return { key, resultId, productId, ...size, generated: local && !!findAigcLabel(file.data) };
}

/** 保存蒙版：铺黑底转灰度，缩放到原图尺寸。白色（> 50%）是要改的区域。 */
async function saveMask(userId: string, data: Buffer, width: number, height: number): Promise<string> {
  if (data.length > MAX_MASK_BYTES) throw new AppError("invalid", "蒙版文件太大");
  const { default: sharp } = await import("sharp");
  let raw: Buffer;
  try {
    raw = await sharp(data, { limitInputPixels: 64_000_000 })
      .flatten({ background: "#000000" })
      .grayscale()
      .resize(width, height, { fit: "fill" })
      .extractChannel(0)
      .raw()
      .toBuffer();
  } catch {
    throw new AppError("invalid", "蒙版文件无法识别");
  }
  let on = 0;
  for (let i = 0; i < raw.length; i++) if (raw[i]! >= 128) on++;
  if (on === 0) throw new AppError("invalid", "先在图上涂抹要修改的区域");
  const png = await sharp(raw, { raw: { width, height, channels: 1 } }).toColourspace("b-w").png().toBuffer();
  const key = `edits/${userId}/${randomUUID()}.png`;
  await getStorage().put(key, png, "image/png");
  return key;
}

/** 提交一次编辑。mask：消除、局部重绘时浏览器画的蒙版（PNG）。 */
export async function createEditTask(
  userId: string,
  body: CreateEditBody,
  mask?: Buffer,
  opts: { apiTokenId?: string } = {},
): Promise<Task> {
  const source = await resolveEditSource(userId, body.source);
  const meta = EDIT_META[body.op as EditOp];
  if (meta.mask && !mask) throw new AppError("invalid", "先在图上涂抹要修改的区域");
  const models = await listModels([{ providerId: body.providerId, modelId: body.modelId }]);
  // 先校验一遍参数（不存蒙版），通过后再保存蒙版文件，避免留下没用的文件
  const args = {
    op: body.op,
    providerId: body.providerId,
    modelId: body.modelId,
    sourceKey: source.key,
    sourceResultId: source.resultId,
    origin: body.source.kind === "result" ? undefined : { kind: body.source.kind, id: body.source.id, ...(body.source.kind === "product" ? { image: body.source.image ?? "original" } : {}) },
    productId: source.productId,
    expand: body.expand,
    scale: body.scale,
    userPrompt: body.prompt,
    protect: body.studio?.protect,
    count: body.count,
    width: source.width,
    height: source.height,
  };
  buildEditSpec({ ...args, maskKey: meta.mask ? "pending" : undefined }, models);
  const maskKey = meta.mask ? await saveMask(userId, mask!, source.width, source.height) : undefined;
  const spec = buildEditSpec({ ...args, maskKey }, models);
  if (body.studio) spec.input.edit!.studio = body.studio;
  const [task] = await getDb().transaction((tx) => enqueueTasks(tx, userId, [spec], opts));
  return task!;
}

export interface EditVersion {
  task: Task;
  results: Result[];
}

/**
 * 一张图的编辑记录：从它往上找到最初的那张（不是编辑出来的图），再往下列出所有编辑任务。
 * 返回最初那张图的结果 id（是上传图 / 商品图编辑出来的时候为空）和按时间排列的编辑任务。
 */
export async function editHistory(resultId: string, limit = 60): Promise<{ rootResultId: string | null; versions: EditVersion[] }> {
  const db = getDb();
  // 往上：结果 → 任务 → 任务的 source_result_id → ……
  let rootResultId = resultId;
  let rootTask: Task | undefined;
  for (let depth = 0; depth < 50; depth++) {
    const [row] = await db.select({ task: tasks }).from(results).innerJoin(tasks, eq(tasks.id, results.taskId)).where(eq(results.id, rootResultId));
    if (!row) break;
    if (row.task.tool !== "edit" || !row.task.sourceResultId) {
      rootTask = row.task;
      break;
    }
    rootResultId = row.task.sourceResultId;
  }
  // 往下：广度优先找所有在这些结果上做的编辑
  const found: Task[] = [];
  let frontier = [rootResultId];
  // 最初的图本身是上传图 / 商品图编辑出来的：从这个任务（和它的每张结果）开始
  if (rootTask?.tool === "edit") {
    found.push(rootTask);
    frontier = (await db.select({ id: results.id }).from(results).where(eq(results.taskId, rootTask.id))).map((r) => r.id);
  }
  while (frontier.length && found.length < limit) {
    const next = await db.select().from(tasks).where(inArray(tasks.sourceResultId, frontier));
    if (next.length === 0) break;
    found.push(...next);
    const rs = await db.select({ id: results.id }).from(results).where(inArray(results.taskId, next.map((t) => t.id)));
    frontier = rs.map((r) => r.id);
  }
  const list = found.slice(0, limit).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const rs = list.length ? await db.select().from(results).where(inArray(results.taskId, list.map((t) => t.id))).orderBy(results.index) : [];
  return {
    rootResultId: rootTask?.tool === "edit" ? null : rootResultId,
    versions: list.map((task) => ({ task, results: rs.filter((r) => r.taskId === task.id) })),
  };
}
