/**
 * 后台管理模型渠道和模型。Key 加密保存，任何接口都不会把明文返回给前端。
 */
import { and, asc, channelModels, channels, eq, getDb, gte, sql, tasks, type Channel, type ChannelModel, type ProviderProtocol, type ToolKind } from "@feiai/db";
import { ProviderError } from "./providers/errors";
import { PROTOCOLS } from "./providers/protocols";
import { invalidateProviders } from "./providers/registry";
import { decryptSecret, encryptSecret, keyHint } from "./secrets";
import { AppError } from "./tasks";

export interface ChannelWithModels extends Omit<Channel, "apiKeyEnc"> {
  hasKey: boolean;
  /** 保存过 Key 但现在解密不了（FEIAI_SECRET 变了） */
  keyBroken: boolean;
  models: ChannelModel[];
}

export async function listChannels(): Promise<ChannelWithModels[]> {
  const db = getDb();
  const [chs, ms] = await Promise.all([
    db.select().from(channels).orderBy(asc(channels.sortOrder), asc(channels.createdAt)),
    db.select().from(channelModels).orderBy(asc(channelModels.sortOrder), asc(channelModels.createdAt)),
  ]);
  return chs.map(({ apiKeyEnc, ...ch }) => ({
    ...ch,
    hasKey: !!apiKeyEnc,
    keyBroken: !!apiKeyEnc && decryptSecret(apiKeyEnc) === null,
    models: ms.filter((m) => m.channelId === ch.id),
  }));
}

export interface ChannelInput {
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  /** 不传表示不修改；空字符串表示清除 */
  apiKey?: string;
  enabled?: boolean;
}

function keyFields(apiKey: string | undefined) {
  if (apiKey === undefined) return {};
  const v = apiKey.trim();
  return v ? { apiKeyEnc: encryptSecret(v), apiKeyHint: keyHint(v) } : { apiKeyEnc: null, apiKeyHint: null };
}

export async function createChannel(input: ChannelInput): Promise<Channel> {
  const [row] = await getDb()
    .insert(channels)
    .values({ name: input.name, protocol: input.protocol, baseUrl: input.baseUrl, enabled: input.enabled ?? true, ...keyFields(input.apiKey) })
    .returning();
  invalidateProviders();
  return row!;
}

export async function updateChannel(id: string, input: Partial<ChannelInput>): Promise<void> {
  const { apiKey, ...rest } = input;
  const rows = await getDb()
    .update(channels)
    .set({ ...rest, ...keyFields(apiKey), updatedAt: new Date() })
    .where(eq(channels.id, id))
    .returning({ id: channels.id });
  if (rows.length === 0) throw new AppError("not_found", "渠道不存在");
  invalidateProviders();
}

/** 删除渠道和它的模型。已经生成的作品不受影响；还在排队的任务会因为找不到渠道而失败并退额度。 */
export async function deleteChannel(id: string): Promise<void> {
  const rows = await getDb().delete(channels).where(eq(channels.id, id)).returning({ id: channels.id });
  if (rows.length === 0) throw new AppError("not_found", "渠道不存在");
  invalidateProviders();
}

export interface ModelInput {
  model: string;
  name: string;
  tools: ToolKind[];
  creditsPerImage: number;
  supportsReference: boolean;
  enabled?: boolean;
}

/**
 * 模型的工具要和协议能力一致；视频模型按秒计费，不能和图片工具混在一个模型上。
 */
function checkTools(protocol: ProviderProtocol, tools: ToolKind[] | undefined): void {
  if (!tools) return;
  const media = PROTOCOLS[protocol].media;
  const video = tools.includes("video");
  if (video && tools.length > 1) throw new AppError("invalid", "视频模型只能用于「商品视频」，不能同时勾选图片工具");
  if (video && !media.includes("video")) throw new AppError("invalid", "这个协议不支持生成视频");
  if (!video && !media.includes("image")) throw new AppError("invalid", "这个协议只能生成视频，请勾选「商品视频」");
}

async function channelProtocol(channelId: string): Promise<ProviderProtocol> {
  const [ch] = await getDb().select({ protocol: channels.protocol }).from(channels).where(eq(channels.id, channelId));
  if (!ch) throw new AppError("not_found", "渠道不存在");
  return ch.protocol;
}

export async function addModels(channelId: string, models: ModelInput[]): Promise<void> {
  const db = getDb();
  const protocol = await channelProtocol(channelId);
  for (const m of models) checkTools(protocol, m.tools);
  if (models.length === 0) return;
  await db
    .insert(channelModels)
    .values(models.map((m) => ({ ...m, channelId })))
    .onConflictDoNothing({ target: [channelModels.channelId, channelModels.model] });
  invalidateProviders();
}

export async function updateModel(channelId: string, id: string, input: Partial<ModelInput>): Promise<void> {
  checkTools(await channelProtocol(channelId), input.tools);
  const rows = await getDb()
    .update(channelModels)
    .set(input)
    .where(and(eq(channelModels.id, id), eq(channelModels.channelId, channelId)))
    .returning({ id: channelModels.id });
  if (rows.length === 0) throw new AppError("not_found", "模型不存在");
  invalidateProviders();
}

export async function deleteModel(channelId: string, id: string): Promise<void> {
  const rows = await getDb()
    .delete(channelModels)
    .where(and(eq(channelModels.id, id), eq(channelModels.channelId, channelId)))
    .returning({ id: channelModels.id });
  if (rows.length === 0) throw new AppError("not_found", "模型不存在");
  invalidateProviders();
}

/** 测试连接并拉取渠道上的模型列表（只有支持的协议才有）。 */
export async function discoverModels(channelId: string): Promise<string[]> {
  const [ch] = await getDb().select().from(channels).where(eq(channels.id, channelId));
  if (!ch) throw new AppError("not_found", "渠道不存在");
  const protocol = PROTOCOLS[ch.protocol];
  if (!protocol.discover) throw new AppError("invalid", "这个协议不支持拉取模型列表，请手动添加");
  const apiKey = ch.apiKeyEnc ? decryptSecret(ch.apiKeyEnc) : "";
  if (apiKey === null) throw new AppError("invalid", "API Key 无法解密，请重新填写");
  return protocol.discover({ baseUrl: ch.baseUrl, apiKey });
}

export interface ChannelTestResult {
  /** null：这个协议没有免费的测试接口，没有测 */
  ok: boolean | null;
  message: string;
  latencyMs?: number;
  /** 渠道里配置的模型是否出现在供应商返回的模型列表里 */
  models?: { model: string; listed: boolean }[];
}

/**
 * 测试渠道：调用供应商免费的模型列表接口，验证地址、Key 和地域，并核对已配置的模型名。
 * 不会生成图片，不产生费用。没有免费接口的协议（方舟）返回 ok: null。
 */
export async function testChannel(channelId: string): Promise<ChannelTestResult> {
  const db = getDb();
  const [ch] = await db.select().from(channels).where(eq(channels.id, channelId));
  if (!ch) throw new AppError("not_found", "渠道不存在");
  const protocol = PROTOCOLS[ch.protocol];
  if (!protocol.discover) return { ok: null, message: "这个协议没有免费的测试接口。可以在工作台用这个渠道的模型生成一张图试试" };
  if (!ch.apiKeyEnc) return { ok: false, message: "还没有填写 API Key" };
  const apiKey = decryptSecret(ch.apiKeyEnc);
  if (apiKey === null) return { ok: false, message: "API Key 无法解密（FEIAI_SECRET 变了？），请重新填写" };
  const started = Date.now();
  let listed: string[];
  try {
    listed = await protocol.discover({ baseUrl: ch.baseUrl, apiKey });
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err;
    const hint = err.code === "auth" ? "（Key 无效，或者 Key 和服务地址不在同一地域）" : "";
    return { ok: false, message: `连接失败：${err.message}${hint}`, latencyMs: Date.now() - started };
  }
  const latencyMs = Date.now() - started;
  const configured = await db.select({ model: channelModels.model }).from(channelModels).where(eq(channelModels.channelId, channelId)).orderBy(asc(channelModels.sortOrder));
  const set = new Set(listed);
  const models = configured.map((m) => ({ model: m.model, listed: set.has(m.model) }));
  const missing = models.filter((m) => !m.listed).length;
  const message = missing
    ? `连接正常，有 ${missing} 个模型不在供应商返回的列表里（模型名写错，或者这个 Key 没有开通；部分供应商的视频模型不在列表里，也可能仍然可用）`
    : `连接正常，供应商返回 ${listed.length} 个模型`;
  return { ok: true, message, latencyMs, models };
}

export interface ModelStats {
  provider: string;
  model: string;
  total: number;
  succeeded: number;
  failed: number;
  /** 成功任务从开始执行到完成的平均秒数 */
  avgSeconds: number | null;
  /** 最常见的失败原因 */
  errors: { code: string | null; message: string; count: number }[];
}

/** 最近 days 天每个渠道、每个模型的任务数、成功率、平均耗时和常见失败原因（按 provider = 渠道 id 分组）。 */
export async function channelStats(days = 7): Promise<ModelStats[]> {
  const db = getDb();
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select({
      provider: tasks.provider,
      model: tasks.model,
      total: sql<number>`count(*)`.mapWith(Number),
      succeeded: sql<number>`count(*) filter (where ${tasks.status} = 'succeeded')`.mapWith(Number),
      failed: sql<number>`count(*) filter (where ${tasks.status} = 'failed')`.mapWith(Number),
      avgSeconds: sql<number | null>`avg(extract(epoch from ${tasks.finishedAt} - ${tasks.startedAt})) filter (where ${tasks.status} = 'succeeded')`,
    })
    .from(tasks)
    .where(gte(tasks.createdAt, since))
    .groupBy(tasks.provider, tasks.model);
  const errs = await db
    .select({
      provider: tasks.provider,
      model: tasks.model,
      code: tasks.errorCode,
      message: sql<string>`left(coalesce(${tasks.error}, ''), 120)`,
      count: sql<number>`count(*)`.mapWith(Number),
    })
    .from(tasks)
    .where(and(gte(tasks.createdAt, since), eq(tasks.status, "failed")))
    .groupBy(tasks.provider, tasks.model, tasks.errorCode, sql`left(coalesce(${tasks.error}, ''), 120)`)
    .orderBy(sql`count(*) desc`);
  return rows.map((r) => ({
    ...r,
    avgSeconds: r.avgSeconds === null ? null : Math.round(Number(r.avgSeconds) * 10) / 10,
    errors: errs
      .filter((e) => e.provider === r.provider && e.model === r.model)
      .slice(0, 3)
      .map(({ code, message, count }) => ({ code, message, count })),
  }));
}

/** 后台表单用的协议列表。 */
export function protocolOptions() {
  return Object.values(PROTOCOLS).map((p) => ({ id: p.id, name: p.name, defaultBaseUrl: p.defaultBaseUrl, hint: p.hint, canDiscover: !!p.discover, media: p.media }));
}
