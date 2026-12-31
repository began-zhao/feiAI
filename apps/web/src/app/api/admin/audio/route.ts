import { dashProtocol, isVoiceEndpoint } from "@feiai/core";
import { z } from "zod";
import { audioRoutes, channels, eq, getDb, mediaWorkers, sql, tasks } from "@feiai/db";
import { apiAdmin } from "@/lib/session";
import { route, HttpError } from "@/lib/http";

export const GET = route(async () => {
  await apiAdmin();
  const db = getDb();
  const [routes, [workers], [stats]] = await Promise.all([
    db.select().from(audioRoutes),
    db
      .select({ online: sql<number>`count(*)::int` })
      .from(mediaWorkers)
      .where(sql`last_seen > now() - interval '45 seconds'`),
    db
      .select({
        queued: sql<number>`count(*) filter (where status = 'queued' or (status = 'running' and locked_at is null))::int`,
        running: sql<number>`count(*) filter (where status = 'running' and locked_at is not null)::int`,
        failed: sql<number>`count(*) filter (where status = 'failed' and finished_at > now() - interval '24 hours')::int`,
      })
      .from(tasks)
      .where(eq(tasks.provider, "film")),
  ]);
  return Response.json({ routes, film: { ...workers, ...stats } });
});
const settings = z.object({
  role: z.enum(["配音", "配乐", "音效", "字幕", "定制音色"]),
  channelId: z.uuid().nullable(),
  protocol: z.enum(["speech", "dashscope", "sound", "transcription"]),
  voices: z.array(z.string().trim().min(1).max(100)).max(100),
  model: z.string().trim().max(200),
  price: z.number().int().min(1).max(10000),
  enabled: z.boolean(),
});
export const PUT = route(async (req: Request) => {
  await apiAdmin();
  const body = await req.json();
  const routes = z
    .array(settings)
    .min(1)
    .max(5)
    .parse(Array.isArray(body) ? body : [body]);
  if (new Set(routes.map((r) => r.role)).size !== routes.length) throw new HttpError(400, "音频用途重复");
  await getDb().transaction(async (db) => {
    for (const value of routes.sort((a, b) => a.role.localeCompare(b.role))) {
      const talk = value.role === "配音";
      if (
        value.role === "字幕"
          ? !["transcription", "dashscope"].includes(value.protocol)
          : talk
            ? !["speech", "dashscope"].includes(value.protocol)
            : value.role === "定制音色"
              ? value.protocol !== "dashscope"
              : !["dashscope", "sound"].includes(value.protocol)
      )
        throw new HttpError(400, "此协议与音频类型不匹配");
      if (value.enabled) {
        if (!value.channelId || !value.model || (talk && !value.voices.length))
          throw new HttpError(400, "请选择渠道并填写模型和可用音色");
        if (!talk && value.protocol === "dashscope" && !dashProtocol(value.protocol, value.model, value.role))
          throw new HttpError(400, "此百炼模型不支持当前用途");
        if (talk) {
          const ids = value.voices.map((v) => v.split("|")[0]!.trim());
          if (
            ids.some((id) => !id || /^managed:|^(?:qwen-audio-|cosyvoice-|qwen3-tts-v[cd])/i.test(id)) ||
            new Set(ids).size !== ids.length ||
            value.voices.some((v) => v.split("|").length > 5)
          )
            throw new HttpError(400, "请检查音色 ID 和标签，ID 不可重复或留空");
        }
        const [ch] = await db.select().from(channels).where(eq(channels.id, value.channelId));
        if (!ch?.enabled || !ch.apiKeyEnc) throw new HttpError(400, "渠道未启用或尚未配置密钥");
        if (value.protocol === "dashscope" && ch.protocol !== "dashscope") throw new HttpError(400, "请选择百炼渠道");
        if (!URL.canParse(ch.baseUrl)) throw new HttpError(400, "无效的渠道地址");
        if (value.role === "定制音色" && !isVoiceEndpoint(ch.baseUrl))
          throw new HttpError(400, "定制音色仅支持百炼官方北京服务或业务空间 HTTPS 地址");
        const url = new URL(ch.baseUrl);
        if (
          url.username ||
          url.password ||
          url.hash ||
          url.search ||
          (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))
        )
          throw new HttpError(400, "请使用不含凭证和查询参数的 HTTPS 地址");
      }
      await db.insert(audioRoutes).values(value).onConflictDoUpdate({ target: audioRoutes.role, set: value });
    }
  });
  return Response.json({ ok: true });
});
