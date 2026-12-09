/**
 * 后台管理模型渠道和模型。Key 加密保存，任何接口都不会把明文返回给前端。
 */
import { and, asc, channelModels, channels, eq, getDb, type Channel, type ChannelModel, type ProviderProtocol, type ToolKind } from "@feiai/db";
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

/** 后台表单用的协议列表。 */
export function protocolOptions() {
  return Object.values(PROTOCOLS).map((p) => ({ id: p.id, name: p.name, defaultBaseUrl: p.defaultBaseUrl, hint: p.hint, canDiscover: !!p.discover, media: p.media }));
}
