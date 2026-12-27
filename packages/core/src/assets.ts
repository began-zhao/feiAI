/**
 * 作品库：团队内所有生成结果（图片和视频）。商品库是团队共享的，作品也对团队成员可见，
 * 方便按 SKU 找图复用；勾选（审核）仍然只有批次的创建者能改。
 */
import {
  and,
  desc,
  eq,
  getDb,
  ilike,
  inArray,
  isNotNull,
  or,
  products,
  results,
  sql,
  tasks,
  templates,
  users,
  type SQL,
  type ToolKind,
} from "@feiai/db";

export interface AssetRow {
  id: string;
  storageKey: string;
  mime: string | null;
  width: number | null;
  height: number | null;
  type: "image" | "video" | "audio";
  posterKey: string | null;
  durationMs: number | null;
  picked: boolean;
  createdAt: Date;
  taskId: string;
  tool: ToolKind;
  model: string;
  provider: string;
  userPrompt: string | null;
  aspectRatio: string;
  templateId: string | null;
  sourceResultId: string | null;
  batchId: string | null;
  userId: string;
  userName: string;
  productId: string | null;
  sku: string | null;
  productName: string | null;
  templateName: string | null;
}

export interface AssetQuery {
  /** 只看某个成员的作品 */
  userId?: string;
  tool?: ToolKind;
  /** 默认只要图片 */
  media?: "image" | "video" | "audio" | "all";
  /** 按 SKU 或商品名搜索 */
  q?: string;
  pickedOnly?: boolean;
  cursor?: string;
  limit?: number;
}

const productJoin = sql`${products.id}::text = ${tasks.input}->>'productId'`;
const templateJoin = sql`${templates.id}::text = ${tasks.input}->>'templateId'`;

function baseQuery(where: SQL | undefined) {
  return getDb()
    .select({
      id: results.id,
      storageKey: results.storageKey,
      mime: results.mime,
      width: results.width,
      height: results.height,
      type: results.type,
      posterKey: results.posterKey,
      durationMs: results.durationMs,
      picked: results.picked,
      createdAt: results.createdAt,
      taskId: tasks.id,
      tool: tasks.tool,
      model: tasks.model,
      provider: tasks.provider,
      userPrompt: sql<string | null>`${tasks.input}->>'userPrompt'`,
      aspectRatio: sql<string>`${tasks.input}->>'aspectRatio'`,
      templateId: templates.id,
      sourceResultId: tasks.sourceResultId,
      batchId: tasks.batchId,
      userId: users.id,
      userName: users.name,
      productId: products.id,
      sku: products.sku,
      productName: products.name,
      templateName: templates.name,
      // 游标要用数据库里的完整精度（微秒），JS Date 只有毫秒，会漏掉同一毫秒内的行
      cursorAt: sql<string>`to_char(${results.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .innerJoin(users, eq(users.id, tasks.userId))
    .leftJoin(products, productJoin)
    .leftJoin(templates, templateJoin)
    .where(and(isNotNull(results.storageKey), inArray(results.type, ["image", "video","audio"]), where));
}

/** 游标是「创建时间|id」，按时间倒序翻页，翻页过程中有新图也不会重复或漏掉。 */
function decodeCursor(cursor: string | undefined): SQL | undefined {
  if (!cursor) return undefined;
  const [time, id] = cursor.split("|");
  if (!time || !id || !/^[0-9a-f-]{36}$/i.test(id) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(time)) {
    return undefined;
  }
  return sql`(${results.createdAt}, ${results.id}) < (${time}::timestamptz, ${id}::uuid)`;
}

function mediaFilter(media: "image" | "video" | "audio" | "all"): SQL | undefined {
  return media === "all" ? undefined : eq(results.type, media);
}

export async function listAssets(query: AssetQuery): Promise<{ items: AssetRow[]; next: string | null }> {
  const limit = Math.min(Math.max(query.limit ?? 60, 1), 200);
  const q = query.q?.trim().replace(/[%_\\]/g, (c) => `\\${c}`);
  const rows = await baseQuery(
    and(
      query.userId ? eq(tasks.userId, query.userId) : undefined,
      query.tool ? eq(tasks.tool, query.tool) : undefined,
      mediaFilter(query.media ?? "image"),
      query.pickedOnly ? eq(results.picked, true) : undefined,
      q ? or(ilike(products.sku, `%${q}%`), ilike(products.name, `%${q}%`)) : undefined,
      decodeCursor(query.cursor),
    ),
  )
    .orderBy(desc(results.createdAt), desc(results.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const items = page.map(({ cursorAt: _, ...a }) => a as AssetRow);
  return { items, next: rows.length > limit && last ? `${last.cursorAt}|${last.id}` : null };
}

/** 按 id 取一组结果用于导出（保持传入的顺序）。 */
export async function assetsByIds(ids: string[]): Promise<AssetRow[]> {
  if (ids.length === 0) return [];
  const rows = (await baseQuery(inArray(results.id, ids))).map(({ cursorAt: _, ...a }) => a as AssetRow);
  const order = new Map(ids.map((id, i) => [id, i]));
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}
