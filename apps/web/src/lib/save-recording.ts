import { getDb, eq, inArray, results, tasks } from "@feiai/db";
import { AppError, ensureAigcLabel, getStorage } from "@feiai/core";
import { compositionProduct, recording, recordingSpec } from "./recording";

export async function saveRecording(userId: string, req: Request, apiTokenId?: string) {
  const { body, bytes, ext, result } = await recording(await req.formData());
  const db = getDb();
  const ids=body.source?[body.source]:body.operation==="成片合成"?[...new Set(body.sources)]:[];
  const materials = ids.length?await db
    .select({ id:results.id, type: results.type, key: results.storageKey, input: tasks.input, duration: results.durationMs })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .where(inArray(results.id,ids)):[];
  if(materials.filter(m=>m.key).length!==ids.length)throw new AppError("not_found","成片素材已失效");
  const original=materials.find(m=>m.id===ids[0]);
  if (body.source&&(!original?.key || original.type !== "video")) throw new AppError("not_found", "原片已失效，请重新选择视频");
  const spec = recordingSpec(body, original?.input, body.source?original?.duration??null:null, result);
  if(body.operation==="成片合成")spec.input.productId=compositionProduct(materials.map(m=>m.input));
  const id = crypto.randomUUID();
  const storageKey = "results/" + id + "/0." + ext;
  const { data } = await ensureAigcLabel({ data: Buffer.from(bytes), mime: result.mime }, id);
  const storage = getStorage();
  await storage.put(storageKey, data, result.mime);
  return db.transaction(async (tx) => {
    const [task] = await tx
      .insert(tasks)
      .values({ ...spec, id, userId, apiTokenId, status: "succeeded", finishedAt: new Date() })
      .returning();
    const rows = await tx
      .insert(results)
      .values({ ...result, index: 0, taskId: id, storageKey })
      .returning();
    return { ...task!, results: rows };
  });
}
