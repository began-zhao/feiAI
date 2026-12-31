import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ProviderError } from "./errors";
import { apiUrl } from "./http";

export interface SpeechChannel {
  protocol: "dashscope" | "speech" | "sound" | "transcription";
  channelId?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  voices: string[];
  price: number;
}

export function speechEndpoint(ch: SpeechChannel) {
  const url = new URL(ch.baseUrl);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    throw Error("无效的语音服务地址");
  const base = url.href.replace(/\/+$/, "");
  if (ch.protocol === "transcription") return apiUrl(base, "audio/transcriptions");
  if (ch.protocol === "sound") return apiUrl(base, "audio/generations");
  if (ch.protocol === "speech") return base.endsWith("/audio/speech") ? base : apiUrl(base, "audio/speech");
  const root = base.replace(/\/api\/v1$/, "") + "/api/v1/services/";
  if (ch.model === "qwen-audio-3.1-asr-flash") return root + "aigc/multimodal-generation/generation";
  if (ch.model === "happyshrimp-2.0") return root + "aigc/music-generation/music-synthesis";
  return (
    root +
    (ch.model.startsWith("qwen-audio-") ? "audio/tts/SpeechSynthesizer" : "aigc/multimodal-generation/generation")
  );
}

export async function bounded(res: Response, max: number) {
  if (res.status === 429 || res.status >= 500)
    throw new ProviderError(res.status === 429 ? "rate_limited" : "upstream", "音频服务暂时不可用");
  if (!res.ok || !res.body) throw Error("语音服务返回 HTTP " + res.status);
  const chunks: Buffer[] = [];
  const reader = res.body.getReader();
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > max) {
      await reader.cancel();
      throw Error("语音文件过大");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export function inspectWav(data: Buffer) {
  if (data.toString("ascii", 0, 4) !== "RIFF" || data.toString("ascii", 8, 12) !== "WAVE") throw Error("需要 WAV 音频");
  let rate = 0,
    size = 0;
  if (data.readUInt32LE(4) > 0x7fff0000) data.writeUInt32LE(data.length - 8, 4);
  for (let i = 12; i + 8 <= data.length;) {
    const tag = data.toString("ascii", i, i + 4);
    let len = data.readUInt32LE(i + 4);
    // 流式 WAV 常以占位长度结束，落盘前按实际收到的 PCM 字节回填。
    if (tag === "data" && (len === 0 || len > 0x7fff0000)) {
      len = data.length - i - 8;
      data.writeUInt32LE(len, i + 4);
      data.writeUInt32LE(data.length - 8, 4);
    }
    if (i + 8 + len > data.length) throw Error("音频文件不完整");
    if (tag === "fmt " && len >= 16) {
      const channels = data.readUInt16LE(i + 10),
        hz = data.readUInt32LE(i + 12),
        bits = data.readUInt16LE(i + 22);
      if (
        data.readUInt16LE(i + 8) !== 1 ||
        ![1, 2].includes(channels) ||
        hz < 8000 ||
        hz > 96000 ||
        ![8, 16, 24, 32].includes(bits)
      )
        throw Error("需要 PCM 音频");
      rate = (channels * hz * bits) / 8;
    }
    if (tag === "data") size += len;
    i += 8 + len + (len % 2);
  }
  if (!rate || !size || size / rate > 120) throw Error("音频时长无效");
  return { data, mime: "audio/wav", durationMs: Math.round((size / rate) * 1000) };
}

type Media = { data: Buffer; mime: string };
const formats = new Map([
  ["video/mp4", "mov"],
  ["video/webm", "matroska"],
  ["audio/webm", "matroska"],
  ["audio/wav", "wav"],
]);

async function convert(file: Media, format: "wav" | "mp4", args: string[]) {
  const demuxer = formats.get(file.mime);
  if (!demuxer || file.data.length > 24 * 1024 * 1024) throw Error("不支持此素材");
  const dir = await mkdtemp(join(tmpdir(), "feiai-speech-"));
  try {
    await writeFile(join(dir, "input"), file.data);
    await promisify(execFile)(
      process.env.FFMPEG_PATH || "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "file",
        "-f",
        demuxer,
        "-i",
        "input",
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        ...args,
        "-fs",
        "25165824",
        "out." + format,
      ],
      { cwd: dir, windowsHide: true, timeout: 30000 },
    );
    return await readFile(join(dir, "out." + format));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function pitchShift(file: Media, semitones: number) {
  const ratio = 2 ** (semitones / 12);
  const duration = inspectWav(file.data).durationMs / 1000;
  const data = await convert(file, "wav", [
    "-map",
    "0:a:0",
    "-af",
    "aresample=24000,asetrate=" + Math.round(24000 * ratio) + ",aresample=24000,atempo=" + 1 / ratio + ",apad",
    "-t",
    String(duration),
    "-c:a",
    "pcm_s16le",
  ]);
  return inspectWav(data);
}

export async function transcribe(ch: SpeechChannel, file: Media) {
  const ext: Record<string, string> = {
    "audio/wav": "wav",
    "audio/webm": "webm",
    "video/webm": "webm",
    "video/mp4": "mp4",
  };
  if (!formats.has(file.mime) || file.data.length > 24 * 1024 * 1024) throw Error("不支持此素材");
  if (ch.protocol === "dashscope") {
    const wav = await convert(file, "wav", [
      "-map",
      "0:a:0",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-t",
      "120",
      "-c:a",
      "pcm_s16le",
    ]);
    const res = await fetch(speechEndpoint(ch), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(90000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + ch.apiKey },
      body: JSON.stringify({
        model: ch.model,
        input: {
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "input_audio",
                  input_audio: { data: "data:audio/wav;base64," + wav.toString("base64") },
                },
              ],
            },
          ],
        },
        parameters: { format: "wav", speaker_diarization_enabled: true },
      }),
    });
    const { output } = JSON.parse((await bounded(res, 1024 * 1024)).toString());
    const timed = z.object({ text: z.string(), begin_time: z.number().nonnegative(), end_time: z.number().positive() });
    const sentences = z
      .array(
        timed.extend({
          words: z.array(timed.extend({ punctuation: z.string().optional() })).optional(),
        }),
      )
      .min(1)
      .parse(output?.sentences?.length ? output.sentences : [output?.sentence]);
    const lines = sentences.flatMap((sentence) => {
      if (!sentence.words?.length) return [sentence];
      const parts: z.infer<typeof timed>[] = [];
      let text = "",
        begin = 0;
      for (const [i, w] of sentence.words.entries()) {
        if (!text) begin = w.begin_time;
        if (/[a-z0-9]$/i.test(text) && /^[a-z0-9]/i.test(w.text)) text += " ";
        text += w.text + (w.punctuation ?? "");
        if (
          /[。！？；.!?]$/.test(text) ||
          (text.length >= 7 && /[，,]$/.test(text)) ||
          text.length >= 18 ||
          i === sentence.words.length - 1
        ) {
          parts.push({ text, begin_time: begin, end_time: w.end_time });
          text = "";
        }
      }
      return parts;
    });
    return segments.parse(lines.map((s) => ({ text: s.text, start: s.begin_time / 1000, end: s.end_time / 1000 })));
  }
  const body = new FormData();
  body.set("model", ch.model);
  body.set("file", new Blob([new Uint8Array(file.data)], { type: file.mime }), "source." + ext[file.mime]);
  body.set("response_format", "verbose_json");
  body.set("timestamp_granularities[]", "segment");
  const res = await fetch(speechEndpoint(ch), {
    method: "POST",
    body,
    headers: { Authorization: "Bearer " + ch.apiKey },
    signal: AbortSignal.timeout(90000),
    redirect: "error",
  });
  const input = JSON.parse((await bounded(res, 1024 * 1024)).toString());
  return segments.parse(input.segments);
}

const segments = z
  .array(
    z
      .object({ text: z.string().trim().min(1).max(600), start: z.number().nonnegative(), end: z.number().positive() })
      .refine((x) => x.end > x.start),
  )
  .min(1)
  .max(300)
  .refine((lines) => lines.every((line, i) => !i || line.start >= lines[i - 1]!.end), "分段时间戳重叠");

export async function synthesize(
  ch: SpeechChannel,
  text: string,
  voice: string,
  language: string,
  role: "配音" | "配乐" | "音效" = "配音",
  seconds?: number,
  options?: { mood?: "舒缓" | "活泼"; video?: Media },
) {
  if (role === "配音" && !ch.voices.includes(voice)) throw Error("该音色不可用");
  const video =
    options?.video &&
    (await convert(options.video, "mp4", [
      "-map",
      "0:v:0",
      "-an",
      "-t",
      String(seconds),
      "-vf",
      "scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=12",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
    ]));
  const signal = AbortSignal.timeout(role === "音效" ? 300000 : 60000);
  const dash = ch.protocol === "dashscope";
  let response = await fetch(speechEndpoint(ch), {
    method: "POST",
    signal,
    redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + ch.apiKey },
    body: JSON.stringify(
      ch.protocol === "sound"
        ? {
            model: ch.model,
            prompt: text,
            type: role === "配乐" ? "music" : "sound_effect",
            duration: seconds,
            response_format: "wav",
          }
        : dash
          ? {
              model: ch.model,
              input:
                role === "音效"
                  ? {
                      video_data: video?.toString("base64"),
                      text_prompt: "只生成约" + seconds + "秒的音效，无人声和配乐。" + text,
                      format: "wav",
                      sample_rate: 48000,
                      channels: 2,
                    }
                  : ch.model.startsWith("qwen-audio-")
                    ? {
                        text,
                        voice,
                        format: "wav",
                        sample_rate: 24000,
                        ...(options?.mood && {
                          instruction:
                            options.mood === "舒缓" ? "以舒缓、温柔的语气自然讲述。" : "以欢快、活泼的语气自然讲述。",
                        }),
                      }
                    : { text, voice, language_type: language },
            }
          : { model: ch.model, input: text, voice, response_format: "wav" },
    ),
  });
  if (dash) {
    const json = JSON.parse((await bounded(response, 1024 * 1024)).toString());
    return downloadAudio(json.output?.audio?.url, signal);
  }
  return inspectWav(await bounded(response, 24 * 1024 * 1024));
}

async function downloadAudio(source: string, signal: AbortSignal) {
  const url = new URL(source);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !/^dashscope-[a-z0-9-]+\.oss-[a-z0-9-]+\.aliyuncs\.com$/.test(url.hostname)
  )
    throw Error("未识别的语音下载地址");
  url.protocol = "https:";
  const response = await fetch(url, { signal, redirect: "error" });
  return inspectWav(await bounded(response, 24 * 1024 * 1024));
}

export async function bailianMusic(ch: SpeechChannel, prompt: string, seconds: number, taskId: string | null) {
  const signal = AbortSignal.timeout(60000);
  const endpoint = speechEndpoint(ch);
  const url = taskId ? endpoint.split("/services/")[0] + "/tasks/" + encodeURIComponent(taskId) : endpoint;
  const res = await fetch(url, {
    signal,
    redirect: "error",
    method: taskId ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + ch.apiKey,
      "Content-Type": "application/json",
      "X-DashScope-Async": "enable",
    },
    body: taskId
      ? undefined
      : JSON.stringify({
          model: ch.model,
          input: { prompt: "创作约" + seconds + "秒原创纯器乐配乐，无歌词、无人声。" + prompt },
        }),
  });
  if (res.status === 403)
    throw new ProviderError(
      "auth",
      "百炼配乐未获授权，请管理员检查业务空间与 happyshrimp-2.0 的开通状态。已退回点数。",
    );
  const { output } = JSON.parse((await bounded(res, 1024 * 1024)).toString());
  if (!taskId)
    return z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,120}$/)
      .parse(output?.task_id);
  if (output?.task_status === "PENDING" || output?.task_status === "RUNNING") return taskId;
  if (output?.task_status !== "SUCCEEDED" || !output.raw_audio_url) throw Error("配乐任务失败");
  return downloadAudio(output.raw_audio_url, signal);
}
