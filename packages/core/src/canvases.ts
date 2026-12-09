/** 节点画布：图结构由前端维护，这里负责按用户隔离的增删改查。 */
import { and, canvases, desc, eq, getDb, sql, tasks, type Canvas, type CanvasGraph } from "@feiai/db";
import { AppError } from "./tasks";

export const EMPTY_GRAPH: CanvasGraph = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };

export interface CanvasSummary {
  id: string;
  name: string;
  nodes: number;
  tasks: number;
  updatedAt: Date;
}

export async function listCanvases(userId: string): Promise<CanvasSummary[]> {
  const rows = await getDb()
    .select({
      id: canvases.id,
      name: canvases.name,
      nodes: sql<number>`jsonb_array_length(${canvases.graph}->'nodes')`.mapWith(Number),
      tasks: sql<number>`(select count(*) from ${tasks} where ${tasks.canvasId} = ${canvases.id})`.mapWith(Number),
      updatedAt: canvases.updatedAt,
    })
    .from(canvases)
    .where(eq(canvases.userId, userId))
    .orderBy(desc(canvases.updatedAt))
    .limit(100);
  return rows;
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
