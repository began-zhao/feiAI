import { createHash } from "node:crypto";
import { z } from "zod";
import { audioRoutes, channels, eq, getDb } from "@feiai/db";
import { decryptSecret } from "./secrets";
import { speechEndpoint, type SpeechChannel } from "./providers/speech";

export function isVoiceEndpoint(baseUrl: string) {
  const url = new URL(baseUrl);
  return (
    url.protocol === "https:" &&
    !url.port &&
    /^\/(?:api\/v1\/?)?$/.test(url.pathname) &&
    /^(?:dashscope\.aliyuncs\.com|[a-z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com)$/.test(url.hostname)
  );
}

export function dashProtocol(protocol: string, model: string, role: string) {
  if (protocol !== "dashscope") return false;
  if (role === "字幕") return model === "qwen-audio-3.1-asr-flash";
  if (role === "配乐") return model === "happyshrimp-2.0";
  if (role === "音效") return model === "qwen-audio-3.1-tts-next";
  return role === "定制音色" && ["qwen-audio-3.1-tts-flash", "qwen-audio-3.1-tts-plus"].includes(model);
}

export async function speechConfig(role: "配音" | "配乐" | "音效" | "字幕" | "定制音色" = "配音") {
  const [route] = await getDb().select().from(audioRoutes).where(eq(audioRoutes.role, role));
  if ((route && (!route.enabled || !route.channelId)) || (!route && role !== "配音")) return;
  const env = process.env;
  const protocol = route?.protocol || env.SPEECH_PROTOCOL || "dashscope";
  if (protocol !== "dashscope" && protocol !== "speech" && protocol !== "sound" && protocol !== "transcription") return;
  if (
    role === "字幕"
      ? protocol !== "transcription" && !dashProtocol(protocol, route?.model ?? "", role)
      : role === "配音"
        ? !["dashscope", "speech"].includes(protocol)
        : role === "定制音色"
          ? !dashProtocol(protocol, route?.model ?? "", role)
          : protocol !== "sound" && !dashProtocol(protocol, route?.model ?? "", role)
  )
    return;
  const dash = protocol === "dashscope";
  let baseUrl = env.SPEECH_BASE_URL?.trim() || (dash ? "https://dashscope.aliyuncs.com" : "");
  let apiKey = env.SPEECH_API_KEY?.trim();
  const channelId = route?.channelId ?? env.SPEECH_CHANNEL_ID;
  if (channelId) {
    if (!z.uuid().safeParse(channelId).success) return;
    const [channel] = await getDb().select().from(channels).where(eq(channels.id, channelId));
    if (!channel?.enabled || !channel.apiKeyEnc || (dash && channel.protocol !== "dashscope")) return;
    baseUrl = channel.baseUrl;
    apiKey = decryptSecret(channel.apiKeyEnc) ?? "";
  }
  const model = route?.model || env.SPEECH_MODEL?.trim() || (dash ? "qwen3-tts-flash" : "");
  const definitions =
    route?.voices ??
    (env.SPEECH_VOICES || (dash ? "Cherry,Ethan,Serena" : "alloy"))
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
  const price = route?.price ?? Number(env.SPEECH_CREDITS_PER_100 || 1);
  const profiles = definitions
    .map((v) => {
      const [id, gender, age, language, traits] = v.split("|").map((x) => x.trim());
      return { id: id!, gender, age, language, traits };
    })
    .filter((p) => p.id && !/^managed:|^(?:qwen-audio-|cosyvoice-|qwen3-tts-v[cd])/i.test(p.id));
  const voices = profiles.map((p) => p.id);
  if (
    !apiKey ||
    !model ||
    !baseUrl ||
    (role === "配音" && !voices.length) ||
    !Number.isSafeInteger(price) ||
    price < 1 ||
    price > 10000
  )
    return;
  const ch = { channelId, protocol, baseUrl, apiKey, model, voices, price } as SpeechChannel;
  try {
    if (role === "定制音色" && !isVoiceEndpoint(baseUrl)) return;
    speechEndpoint(ch);
  } catch {
    return;
  }
  return {
    ...ch,
    profiles,
    endpoint: createHash("sha256")
      .update([channelId, protocol, speechEndpoint(ch)].join("|"))
      .digest("hex"),
  };
}
export function speechCost(text: string, price: number) {
  return Math.ceil(Array.from(text.trim()).length / 100) * price;
}
