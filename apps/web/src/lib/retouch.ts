import { getDb, batches, tasks, inArray } from "@feiai/db";
import { HttpError } from "@/lib/http";
import { batchValues, retouchBatch } from "@/lib/local-edit";

export async function retouch(req: Request, id: string) {
  const body = retouchBatch.parse(await req.json());
  return getDb().transaction(async (tx) => {
    const where = inArray(tasks.id, body.ids);
    const rows = await tx.select().from(tasks).where(where).orderBy(tasks.id).for("update");
    const values = batchValues(body, rows, id);
    if (!values) throw new HttpError(400, "请选择本人完成且未归入批次的商品精修任务，每个商品一次");
    const [batch] = await tx.insert(batches).values(values).returning();
    await tx.update(tasks).set({ batchId: batch!.id }).where(where);
    return Response.json({ id: batch!.id }, { status: 201 });
  });
}
