/**
 * 供应商注册表：把「协议 + 渠道配置 + 模型」组装成可以调用的供应商。
 *
 * 来源（按顺序）：
 *   1. .env 里的方舟配置（ARK_API_KEY，兼容 v0.1 / v0.2 的部署方式，id 固定为 volcengine）
 *   2. 管理员在后台配置的渠道（channels / channel_models 表）
 *   3. Mock 演示供应商
 *
 * 数据库里的配置缓存 5 秒；后台修改后会立即让本进程的缓存失效，worker 最多 5 秒后生效。
 */
import { asc, channelModels, channels, eq, getDb, type ToolKind } from "@feiai/db";
import { decryptSecret } from "../secrets";
import { mockProvider } from "./mock";
import { PROTOCOLS } from "./protocols";
import { arkProtocol } from "./protocols/ark";
import type { ChannelConfig, ImageProvider, ModelInfo, Protocol } from "./types";

const TTL_MS = 5000;
const globalCache = globalThis as unknown as { __feiaiProviders?: { at: number; providers: Promise<ImageProvider[]> } };

function bind(id: string, name: string, protocol: Protocol, cfg: ChannelConfig, models: ModelInfo[]): ImageProvider {
  return {
    id,
    name,
    models,
    submit: (req) => protocol.submit(cfg, req),
    poll: protocol.poll ? (taskId, req) => protocol.poll!(cfg, taskId, req) : undefined,
  };
}

/** .env 里配置的方舟渠道。 */
function envChannel(): ImageProvider | null {
  const apiKey = process.env.ARK_API_KEY ?? "";
  if (!apiKey) return null;
  const cfg = {
    baseUrl: process.env.ARK_BASE_URL || arkProtocol.defaultBaseUrl,
    apiKey,
    watermark: process.env.ARK_WATERMARK === "true",
  };
  const model = process.env.ARK_IMAGE_MODEL || "doubao-seedream-4-0-250828";
  return bind("volcengine", "火山方舟", arkProtocol, cfg, [
    { id: model, name: "Seedream", tools: ["scene", "white_bg", "free"], creditsPerImage: 8, supportsReference: true },
  ]);
}

async function load(): Promise<ImageProvider[]> {
  const db = getDb();
  const [chs, ms] = await Promise.all([
    db.select().from(channels).where(eq(channels.enabled, true)).orderBy(asc(channels.sortOrder), asc(channels.createdAt)),
    db.select().from(channelModels).where(eq(channelModels.enabled, true)).orderBy(asc(channelModels.sortOrder), asc(channelModels.createdAt)),
  ]);
  const out: ImageProvider[] = [];
  const env = envChannel();
  if (env) out.push(env);
  for (const ch of chs) {
    const apiKey = ch.apiKeyEnc ? decryptSecret(ch.apiKeyEnc) : "";
    if (apiKey === null) {
      console.warn(`渠道「${ch.name}」的 API Key 无法解密（FEIAI_SECRET 变了？），已跳过`);
      continue;
    }
    const models = ms
      .filter((m) => m.channelId === ch.id)
      .map((m) => ({ id: m.model, name: m.name, tools: m.tools, creditsPerImage: m.creditsPerImage, supportsReference: m.supportsReference }));
    out.push(bind(ch.id, ch.name, PROTOCOLS[ch.protocol], { baseUrl: ch.baseUrl, apiKey }, models));
  }
  return out;
}

/** 真实供应商（不含 Mock）。 */
function realProviders(): Promise<ImageProvider[]> {
  const c = globalCache.__feiaiProviders;
  if (c && Date.now() - c.at < TTL_MS) return c.providers;
  const providers = load();
  globalCache.__feiaiProviders = { at: Date.now(), providers };
  providers.catch(() => (globalCache.__feiaiProviders = undefined));
  return providers;
}

/** 后台改了渠道或模型之后调用。 */
export function invalidateProviders(): void {
  globalCache.__feiaiProviders = undefined;
}

/** MOCK_PROVIDER：on 总是显示，off 不显示，默认 auto（还没有配置任何真实模型时显示，方便体验）。 */
function mockVisible(real: ImageProvider[]): boolean {
  const mode = process.env.MOCK_PROVIDER ?? "auto";
  if (mode === "on") return true;
  if (mode === "off") return false;
  return !real.some((p) => p.models.length > 0);
}

/** 界面上可以选的供应商。 */
export async function listProviders(): Promise<ImageProvider[]> {
  const real = await realProviders();
  return mockVisible(real) ? [...real, mockProvider] : real;
}

/**
 * worker 执行任务用：已经排队的 Mock 任务即使 Mock 被隐藏了也能跑完。
 * 缓存里没有时重新读一次数据库（渠道可能刚在另一个进程里创建）。
 */
export async function getProvider(id: string): Promise<ImageProvider | undefined> {
  if (id === mockProvider.id) return mockProvider;
  const cached = (await realProviders()).find((p) => p.id === id);
  if (cached) return cached;
  invalidateProviders();
  return (await realProviders()).find((p) => p.id === id);
}

export async function findModel(providerId: string, modelId: string): Promise<{ provider: ImageProvider; model: ModelInfo } | undefined> {
  const provider = (await listProviders()).find((p) => p.id === providerId);
  const model = provider?.models.find((m) => m.id === modelId);
  return provider && model ? { provider, model } : undefined;
}

export interface ModelOption extends ModelInfo {
  providerId: string;
  providerName: string;
}

/**
 * 所有可选的模型，真实供应商排在 Mock 前面。
 * need：要用到的模型；缓存里缺了就重新读一次（可能刚在后台添加，而缓存来自另一个进程的修改之前）。
 */
export async function listModels(need: { providerId: string; modelId: string }[] = []): Promise<ModelOption[]> {
  const read = async () => (await listProviders()).flatMap((p) => p.models.map((m) => ({ ...m, providerId: p.id, providerName: p.name })));
  const models = await read();
  if (need.every((n) => models.some((m) => m.providerId === n.providerId && m.id === n.modelId))) return models;
  invalidateProviders();
  return read();
}

export async function modelsForTool(tool: ToolKind): Promise<ModelOption[]> {
  return (await listModels()).filter((m) => m.tools.includes(tool));
}
