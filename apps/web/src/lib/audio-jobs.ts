import { z } from "zod";
import { getDb, eq, results, tasks, users, canvases, and } from "@feiai/db";
import { audioRequest, availableVoices, authorizedVoice, speechConfig, speechCost, enqueueTasks } from "@feiai/core";
import { HttpError } from "@/lib/http";

export async function audioOptions(userId: string, canvas?: string | null) {
  const [ch, music, effect, asr, custom] = await Promise.all([
    speechConfig(),
    speechConfig("配乐"),
    speechConfig("音效"),
    speechConfig("字幕"),
    speechConfig("定制音色"),
  ]);
  const managed =
    custom && canvas && z.uuid().safeParse(canvas).success ? await availableVoices(userId, canvas, custom) : [];
  return Response.json({
    custom: canvas && custom ? { model: custom.model, price: custom.price, endpoint: custom.endpoint } : undefined,
    managed: managed.length ? Object.fromEntries(managed.map((v) => ["managed:" + v.id, v])) : undefined,
    model: ch?.model ?? null,
    expressive: (ch?.protocol === "dashscope" && ch.model === "qwen-audio-3.1-tts-flash") || undefined,
    voices: [...(ch?.voices ?? []), ...managed.map((v) => "managed:" + v.id)],
    profiles: ch?.profiles.some((v) => v.gender || v.age || v.language || v.traits) ? ch.profiles : undefined,
    price: ch?.price ?? 0,
    asr: asr && { model: asr.model, price: asr.price, audioOnly: asr.protocol === "dashscope" || undefined },
    sounds: {
      配乐: music && {
        model: music.model,
        price: music.price,
        minSeconds: music.protocol === "dashscope" ? 10 : undefined,
      },
      音效: effect && { model: effect.model, price: effect.price, video: effect.protocol === "dashscope" || undefined },
    },
  });
}
export async function submitAudio(userId: string, body: z.infer<typeof audioRequest>, apiTokenId?: string) {
  const talk = body.role === "配音";
  const custom = talk && body.voice.startsWith("managed:");
  if (apiTokenId && custom) throw new HttpError(403, "开放接口仅支持内置音色");
  const ch = await speechConfig(custom ? "定制音色" : body.role);
  if (custom && !ch) throw new HttpError(403, "音色授权不可用，请核对成员、画布、品牌、用途与有效期");
  if (!talk && (body.pitch !== undefined || body.mood)) throw new HttpError(400, "仅配音支持音高和情绪");
  if (body.mood && (custom || ch?.protocol !== "dashscope" || ch.model !== "qwen-audio-3.1-tts-flash"))
    throw new HttpError(400, "当前模型不支持情绪指令");
  if (body.role === "字幕" && !body.source) throw new HttpError(400, "请选择音频或视频");
  if (body.source) {
    const caption = body.role === "字幕";
    if (!caption && !(body.role === "音效" && ch?.protocol === "dashscope"))
      throw new HttpError(400, "此用途不支持参考素材");
    const [source] = await getDb().select().from(results).where(eq(results.id, body.source));
    if (
      !source?.storageKey ||
      !(source.type === "video" || (caption && source.type === "audio")) ||
      !source.durationMs ||
      source.durationMs > 120000
    )
      throw new HttpError(400, caption ? "仅支持两分钟内的团队音视频" : "请使用两分钟内的参考视频");
  }
  if (!talk && body.role !== "字幕" && (!body.seconds || (body.role === "音效" && body.seconds > 6)))
    throw new HttpError(400, "请检查声音时长");
  if (!ch) throw new HttpError(400, "请先配置语音渠道");
  if (body.role === "配乐" && ch.protocol === "dashscope" && body.seconds! < 10)
    throw new HttpError(400, "百炼配乐请至少选择 10 秒");
  if (
    body.model !== ch.model ||
    (talk && !custom && !ch.voices.includes(body.voice)) ||
    (talk ? speechCost(body.text, ch.price) : ch.price) !== body.cost
  )
    throw new HttpError(409, "语音渠道或费用已更新，请重新打开音频创作");
  const task = await getDb().transaction(async (tx) => {
    if (custom && !(await authorizedVoice(tx, ch, userId, body.canvasId ?? null, body)))
      throw new HttpError(403, "音色授权不可用，请核对成员、画布、品牌、用途与有效期");
    if (custom && body.purpose === "成片旁白") {
      const [saved] = await tx
        .select({ graph: canvases.graph })
        .from(canvases)
        .where(eq(canvases.id, body.canvasId!))
        .for("share");
      const clips = saved?.graph.nodes.find((n) => n.type === "movie" && n.id === body.movie)?.data.clips;
      if (
        !body.clip ||
        !Array.isArray(clips) ||
        !clips.some(
          (c) => c?.kind === "字幕" && c.id === body.clip && typeof c.text === "string" && c.text.trim() === body.text,
        )
      )
        throw new HttpError(403, "成片旁白只能用于当前画布已保存的对应字幕");
    }
    if (!custom && body.canvasId) {
      const [own] = await tx
        .select({ id: canvases.id })
        .from(canvases)
        .where(and(eq(canvases.id, body.canvasId), eq(canvases.userId, userId)));
      if (!own) throw new HttpError(404, "未找到当前画布");
    }
    if (body.requestId) {
      // 串行处理同一成员的重试，首个请求已入队时直接返回，不能二次扣点。
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
      const [old] = await tx.select().from(tasks).where(eq(tasks.id, body.requestId));
      if (old) {
        const a = old.input.speech;
        if (
          old.userId !== userId ||
          !a ||
          a.role !== body.role ||
          old.canvasId !== (body.canvasId ?? null) ||
          old.model !== body.model ||
          a.voice !== (talk ? body.voice : "") ||
          a.language !== body.language ||
          a.brand !== body.brand ||
          a.purpose !== body.purpose ||
          a.movie !== body.movie ||
          a.clip !== body.clip ||
          a.seconds !== body.seconds ||
          a.pitch !== body.pitch ||
          a.mood !== body.mood ||
          old.input.prompt !== body.text ||
          old.sourceResultId !== (body.source ?? null) ||
          old.cost !== body.cost ||
          a.endpoint !== ch.endpoint
        )
          throw new HttpError(409, "提交内容已变更，请查看原任务");
        return old;
      }
    }
    const [created] = await enqueueTasks(
      tx,
      userId,
      [
        {
          id: body.requestId,
          sourceResultId: body.source,
          tool: "copy",
          provider: ch.channelId || "speech-" + ch.protocol,
          model: ch.model,
          cost: body.cost,
          input: {
            count: 1,
            prompt: body.text,
            userPrompt: body.text,
            aspectRatio: "9:16",
            speech: {
              role: body.role,
              ...(custom && { brand: body.brand, purpose: body.purpose, movie: body.movie, clip: body.clip }),
              seconds: body.seconds,
              pitch: body.pitch,
              mood: body.mood,
              voice: talk ? body.voice : "",
              language: body.language,
              endpoint: ch.endpoint,
            },
          },
        },
      ],
      { canvasId: body.canvasId, apiTokenId },
    );
    return created;
  });
  return Response.json({ id: task!.id }, { status: 201 });
}
