import { z } from "zod";
import { and, canvases, eq, getDb, inArray, mediaWorkers, results, sql, tasks, users } from "@feiai/db";
import { enqueueTasks, filmPlan, FilmInputError, filmRequest } from "@feiai/core";
import { HttpError } from "@/lib/http";
import { compositionProduct } from "@/lib/recording";

const active = inArray(tasks.status, ["running", "queued"]);
export const atNode = (user: string, canvas: string, node: string) =>
  and(
    eq(tasks.userId, user),
    eq(tasks.canvasId, canvas),
    eq(tasks.provider, "film"),
    sql`${tasks.input}->'composition'->>'node' = ${node}`,
  );

export async function filmAvailable() {
  const [worker] = await getDb()
    .select()
    .from(mediaWorkers)
    .where(sql`last_seen > now() - interval '45 seconds'`)
    .limit(1);
  return !!worker;
}

export async function submitFilm(userId: string, { canvas, node }: z.infer<typeof filmRequest>, apiTokenId?: string) {
  if (!(await filmAvailable())) throw new HttpError(503, "高清合成服务离线，请联系管理员检查 Worker 或使用本机导出");
  const job = await getDb().transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    const [own] = await tx
      .select()
      .from(canvases)
      .where(and(eq(canvases.id, canvas), eq(canvases.userId, userId)))
      .for("share");
    const movie = own?.graph.nodes.find((n) => n.id === node && n.type === "movie");
    if (!movie) throw new HttpError(404, "未找到已保存的成片节点");
    const [pending] = await tx
      .select()
      .from(tasks)
      .where(and(atNode(userId, canvas, node), active));
    if (pending) return pending;
    const queued = await tx
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.userId, userId), eq(tasks.provider, "film"), active))
      .limit(3);
    if (queued.length >= 3) throw new HttpError(409, "已有 3 个高清合成任务，请等待完成或取消后重试");
    let plan;
    try {
      plan = filmPlan(movie.data);
    } catch (error) {
      if (error instanceof FilmInputError) throw new HttpError(400, error.message);
      throw error;
    }
    const { timeline, used, duration, sources } = plan;
    const materials = await tx
      .select({ id: results.id, input: tasks.input, key: results.storageKey, type: results.type })
      .from(results)
      .innerJoin(tasks, eq(tasks.id, results.taskId))
      .where(inArray(results.id, sources));
    for (const clip of used) {
      const file = materials.find((item) => item.id === clip.result);
      if (!file?.key || (clip.kind === "画面" ? file.type !== "video" && file.type !== "image" : file.type !== "audio"))
        throw new HttpError(400, "素材已失效或与轨道不匹配，请替换后重试");
    }
    const [created] = await enqueueTasks(
      tx,
      userId,
      [
        {
          tool: "video",
          provider: "film",
          model: "高清成片 · MP4",
          cost: 0,
          input: {
            count: 1,
            prompt: "成片合成",
            userPrompt: movie.label || movie.section || own!.name,
            aspectRatio: "9:16",
            productId: compositionProduct(materials.map((x) => x.input)),
            composition: { node, sources, timeline },
            mediaEdit: { operation: "成片合成", from: 0, to: duration },
          },
        },
      ],
      { canvasId: canvas, apiTokenId },
    );
    return created!;
  });
  return Response.json({ id: job.id }, { status: 201 });
}
