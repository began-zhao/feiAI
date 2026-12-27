/** 节点画布：图结构由前端维护，这里负责按用户隔离的增删改查。 */
import { and, canvases, desc, eq, getDb, sql, type Canvas, type CanvasGraph } from "@feiai/db";
import { fileUrl } from "./shared";
import { AppError } from "./tasks";

export const EMPTY_GRAPH: CanvasGraph = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };

export interface CanvasSummary {
  id: string;
  name: string;
  nodes: number;
  tasks: number;
  cover: string | null;
  outline: { x: number; y: number }[];
  /** 发布成工作流后的版本号 */
  workflowVersion: number | null;
  updatedAt: Date;
}

export async function listCanvases(userId: string): Promise<CanvasSummary[]> {
  const rows = await getDb()
    .select({
      id: canvases.id,
      name: canvases.name,
      nodes: sql<number>`jsonb_array_length(${canvases.graph}->'nodes')`.mapWith(Number),
      coverKey: sql<string | null>`coalesce((select coalesce(r.poster_key, r.storage_key) from tasks t join results r on r.task_id=t.id
        where t.canvas_id="canvases"."id" and t.user_id="canvases"."user_id" and (r.type='image' or r.poster_key is not null)
        order by r.picked desc, r.created_at desc, r.index limit 1),
        (select coalesce(r.poster_key, r.storage_key)
         from jsonb_array_elements_text(jsonb_path_query_array("canvases"."graph", '$.nodes[*].data.taskIds[*]')) with ordinality as ids(task_id, seq)
         join tasks t on t.id=ids.task_id::uuid and t.user_id="canvases"."user_id"
         join results r on r.task_id=t.id
         where r.type='image' or r.poster_key is not null
         order by ids.seq desc, r.picked desc, r.index limit 1))`,
      outline: sql<{ x: number; y: number }[]>`jsonb_path_query_array(${canvases.graph}, '$.nodes[*].position')`,
      // drizzle 在 select 里渲染列名时不带表名，子查询里必须手写限定名，否则 id 会被解析成子查询自己的列
      tasks: sql<number>`(select count(*) from tasks t where t.canvas_id = "canvases"."id")`.mapWith(Number),
      workflowVersion: sql<number | null>`(select max(w.version) from workflows w where w.canvas_id = "canvases"."id")`,
      updatedAt: canvases.updatedAt,
    })
    .from(canvases)
    .where(eq(canvases.userId, userId))
    .orderBy(desc(canvases.updatedAt))
    .limit(100);
  return rows.map(({ coverKey, ...row }) => ({ ...row, cover: fileUrl(coverKey) }));
}

export async function createCanvas(userId: string, name: string, graph: CanvasGraph = EMPTY_GRAPH): Promise<Canvas> {
  const [row] = await getDb().insert(canvases).values({ userId, name: name.trim(), graph }).returning();
  return row!;
}

export async function getCanvas(userId: string, id: string): Promise<Canvas> {
  const [row] = await getDb()
    .select()
    .from(canvases)
    .where(and(eq(canvases.id, id), eq(canvases.userId, userId)));
  if (!row) throw new AppError("not_found", "画布不存在");
  return row;
}

export async function updateCanvas(
  userId: string,
  id: string,
  patch: { name?: string; graph?: CanvasGraph },
): Promise<Date> {
  const [row] = await getDb()
    .update(canvases)
    .set({ ...patch, name: patch.name?.trim(), updatedAt: new Date() })
    .where(and(eq(canvases.id, id), eq(canvases.userId, userId)))
    .returning({ updatedAt: canvases.updatedAt });
  if (!row) throw new AppError("not_found", "画布不存在");
  return row.updatedAt;
}

export async function deleteCanvas(userId: string, id: string): Promise<void> {
  const rows = await getDb()
    .delete(canvases)
    .where(and(eq(canvases.id, id), eq(canvases.userId, userId)))
    .returning({ id: canvases.id });
  if (rows.length === 0) throw new AppError("not_found", "画布不存在");
}

export async function duplicateCanvas(userId: string, id: string): Promise<Canvas> {
  const src = await getCanvas(userId, id);
  return createCanvas(userId, `${src.name} 副本`.slice(0, 60), src.graph);
}
