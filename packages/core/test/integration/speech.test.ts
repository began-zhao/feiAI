import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pitchShift, transcribe, synthesize } from "../../src/providers/speech";
import { getDb } from "@feiai/db";
import { afterEach, expect, it, vi } from "vitest";
import { enqueueTasks, getStorage, findAigcLabel, listTasks, speechConfig } from "../../src";
import { balance, drain, seed } from "./helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it("中转配音入队、WAV 落盘、额度与失败退款", async () => {
  const { admin } = await seed();
  for (const [k, v] of Object.entries({
    PROTOCOL: "speech",
    CHANNEL_ID: "",
    BASE_URL: "https://example.test/v1",
    MODEL: "sample",
    VOICES: "test",
    CREDITS_PER_100: "1",
    API_KEY: "local-test",
  }))
    vi.stubEnv("SPEECH_" + k, v);
  const ch = (await speechConfig())!;
  const submit = () =>
    getDb().transaction((tx) =>
      enqueueTasks(tx, admin.id, [
        {
          tool: "copy",
          provider: "speech-speech",
          model: ch.model,
          cost: 1,
          input: {
            prompt: "商品展示",
            count: 1,
            aspectRatio: "9:16",
            speech: { voice: "test", language: "Chinese", endpoint: ch.endpoint },
          },
        },
      ]),
    );
  const wav = Buffer.alloc(16044);
  wav.write("RIFF");
  wav.writeUInt32LE(0xffffffff, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(0xffffffff, 40);
  const fn = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(new Uint8Array(wav)))
    .mockResolvedValue(new Response("", { status: 503 }));
  await submit();
  await drain();
  expect(await listTasks(admin.id)).toHaveLength(0);
  const [done] = await listTasks(admin.id, 30, { includeAll: true });
  const r = done!.results[0]!;
  expect(r).toMatchObject({ mime: "audio/wav", type: "audio", durationMs: 1000 });
  const file = (await getStorage().get(r.storageKey!))!;
  expect(findAigcLabel(file.data)).toBeTruthy();
  expect(file.data.readUInt32LE(40)).toBe(16000);
  expect(await balance(admin.id)).toBe(999);
  await submit();
  expect(await balance(admin.id)).toBe(998);
  await drain();
  expect(await balance(admin.id)).toBe(999);
  expect(fn).toHaveBeenCalledTimes(2);
  await submit();
  vi.stubEnv("SPEECH_VOICES", "changed");
  await drain();
  expect(await balance(admin.id)).toBe(999);
  expect(fn).toHaveBeenCalledTimes(2);
});

it.skipIf(!process.env.FFMPEG_PATH)("百炼识别仅上传音轨，音效仅上传静音片段，独立变调保留时长", async () => {
  const ch = {
    protocol: "dashscope",
    baseUrl: "https://dashscope.aliyuncs.com",
    model: "qwen-audio-3.1-asr-flash",
    apiKey: "test",
    voices: [],
    price: 1,
  } as const;
  const config = { ...ch, voices: [] };
  const media = await promisify(execFile)(
    process.env.FFMPEG_PATH!,
    [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=160x90:d=2",
      "-f",
      "lavfi",
      "-i",
      "anullsrc",
      "-t",
      "2",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ],
    { encoding: "buffer", windowsHide: true },
  );
  const video = { data: media.stdout, mime: "video/mp4" };
  const send = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({
        output: {
          sentences: [
            {
              text: "早安。",
              begin_time: 250,
              end_time: 1250,
              words: [{ text: "早安", punctuation: "。", begin_time: 250, end_time: 1250 }],
            },
          ],
        },
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 400 }));
  expect(await transcribe(config, video)).toEqual([{ text: "早安。", start: 0.25, end: 1.25 }]);
  const audio = JSON.parse(String(send.mock.calls[0]![1]!.body)).input.messages[0].content[0].input_audio.data;
  expect(audio).toMatch(/^data:audio\/wav;base64,/);
  const shifted = await pitchShift({ data: Buffer.from(audio.split(",")[1], "base64"), mime: "audio/wav" }, 3);
  expect(shifted.durationMs).toBeCloseTo(2000, -2);
  await expect(
    synthesize({ ...config, model: "qwen-audio-3.1-tts-next" }, "轻风", "", "Auto", "音效", 1, { video }),
  ).rejects.toThrow("400");
  const muted = Buffer.from(JSON.parse(String(send.mock.calls[1]![1]!.body)).input.video_data, "base64");
  expect(muted.includes("vide")).toBe(true);
  expect(muted.includes("soun")).toBe(false);
});
