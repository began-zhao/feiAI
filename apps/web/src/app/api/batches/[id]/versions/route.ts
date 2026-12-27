import { editHistory } from "@feiai/core";
import { batchSourceOf,cellKeyOf } from "@feiai/core/shared";
import { batchVersionSchema } from "@feiai/core/validation";
import { and, batches, eq, getDb, results, tasks } from "@feiai/db";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { z } from "zod";

export const POST = route(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await apiUser();
  const id = z.uuid().parse((await ctx.params).id);
  const { result, replace } = batchVersionSchema.parse(await req.json());
  const history=await editHistory(result);
  const rootResultId=batchSourceOf(result,id,history.rootResultId,history.versions.map(v=>({...v.task,results:v.results})));
  if (!rootResultId || rootResultId === result) throw new HttpError(400, "请选择精修结果");
  await getDb().transaction(async (tx) => {
    const [source] = await tx
      .select({ batch: batches, task: tasks })
      .from(results)
      .innerJoin(tasks, eq(tasks.id, results.taskId))
      .innerJoin(batches, eq(batches.id, tasks.batchId))
      .where(and(eq(results.id, rootResultId), eq(batches.id, id), eq(batches.userId, user.id)))
      .for("update");
    const [edit] = await tx
      .select({ task: tasks })
      .from(results)
      .innerJoin(tasks, eq(tasks.id, results.taskId))
      .where(and(eq(results.id, result), eq(tasks.userId, user.id), eq(tasks.tool, "edit"), eq(tasks.status, "succeeded")))
      .for("update");
    if (
      !source ||
      !cellKeyOf(source.batch, source.task.input) ||
      !edit ||
      edit.task.canvasId ||
      (edit.task.batchId && edit.task.batchId !== id)
    )
      throw new HttpError(400, "精修版本与原批次不匹配");
    const { productId, templateId, nodeId } = source.task.input;
    await tx
      .update(tasks)
      .set({ batchId: id, input: { ...edit.task.input, productId, templateId, nodeId, batchSource: rootResultId } })
      .where(eq(tasks.id, edit.task.id));
    if (replace) {
      await tx.update(results).set({ picked: false }).where(eq(results.id, rootResultId));
      await tx.update(results).set({ picked: true }).where(eq(results.id, result));
    }
  });
  return Response.json({ ok: true });
});
