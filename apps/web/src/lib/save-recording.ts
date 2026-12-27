import { getDb, eq, results, tasks } from "@feiai/db";
import { AppError, ensureAigcLabel, getStorage } from "@feiai/core";
import { recording, recordingSpec } from "./recording";

export async function saveRecording(userId: string, req: Request, apiTokenId?: string) {
  const { body, bytes, ext, result } = await recording(await req.formData());
  const db = getDb();
  const [original] = await db
    .select({ type: results.type, key: results.storageKey, input: tasks.input, duration: results.durationMs })
    .from(results)
    .innerJoin(tasks, eq(tasks.id, results.taskId))
    .where(eq(results.id, body.source));
  if (!original?.key || original.type !== "video") throw new AppError("not_found", "原片已失效，请重新选择视频");
  const spec = recordingSpec(body, original.input, original.duration, result);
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
