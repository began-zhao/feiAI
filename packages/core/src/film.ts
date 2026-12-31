import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { inflateSync } from "node:zlib";
import sharp from "sharp";
import { eq, getDb, inArray, mediaWorkers, results, sql, type Task } from "@feiai/db";
import {
  audioTiming,
  captionRows,
  movieSchema,
  deliveryIssue,
  sequence,
  voiceIntervals,
  type MovieData,
} from "./canvas/movie";
import { fontData } from "./layout-fonts";
import { fontFile, woffToSfnt } from "./layout";
import { getStorage } from "./storage";
import type { GeneratedFile } from "./providers/types";

const execute = promisify(execFile);
const encoder = () => process.env.FFMPEG_PATH || "ffmpeg";
let filterOption = "-filter_complex_script";
const probe = () => process.env.FFPROBE_PATH || "ffprobe";
export class FilmInputError extends Error {}

export async function startFilmWorker() {
  const options = { windowsHide: true, timeout: 10000 };
  const [{ stdout: encoders }, { stdout: filters }, { stdout: version }] = await Promise.all([
    execute(encoder(), ["-hide_banner", "-encoders"], options),
    execute(encoder(), ["-hide_banner", "-filters"], options),
    execute(encoder(), ["-version"], options),
    execute(probe(), ["-version"], options),
  ]);
  if (!/\blibx264\b/.test(encoders) || !/\baac\b/.test(encoders) || !/\bass\s+V->V/.test(filters))
    throw Error("需要 libx264、AAC 和 libass");
  filterOption = Number(/libavfilter\s+(\d+)/.exec(version)?.[1]) >= 10 ? "-/filter_complex" : "-filter_complex_script";
  const id = randomUUID();
  const db = getDb();
  await db.delete(mediaWorkers).where(sql`last_seen < now() - interval '1 day'`);
  const beat = () =>
    db
      .insert(mediaWorkers)
      .values({ id })
      .onConflictDoUpdate({ target: mediaWorkers.id, set: { lastSeen: sql`now()` } });
  await beat();
  const timer = setInterval(() => void beat().catch(() => console.warn("合成队列心跳失败")), 15000);
  return async () => {
    clearInterval(timer);
    await db.delete(mediaWorkers).where(eq(mediaWorkers.id, id));
  };
}

export function filmPlan(input: unknown) {
  const data = movieSchema.parse(input);
  const clips = sequence(data.clips);
  const duration = clips.reduce((n, c) => n + (c.kind === "画面" ? c.length : 0), 0);
  const issue = deliveryIssue(clips, data.captions);
  if (issue || duration < 0.04) throw new FilmInputError(issue || "请添加至少一帧画面");
  if (clips.some((c) => c.kind === "画面" && c.length < 1 / 25))
    throw new FilmInputError("每个镜头至少需要 0.04 秒，请延长过短的片段");
  const used = clips.filter((c) => c.kind === "画面" || (c.kind !== "字幕" && !c.mute && c.start < duration));
  if (used.some((c) => !c.result)) throw new FilmInputError("请先替换缺少素材的片段");
  const sources = [...new Set(used.map((c) => c.result!))];
  return { timeline: { ...data, clips, versions: [], bindings: [] }, duration, used, sources };
}

const number = (n: number) => Number(n.toFixed(6)).toString();
function timestamp(seconds: number) {
  const n = Math.round(seconds * 100);
  return (
    "0:" +
    [Math.floor(n / 6000), Math.floor(n / 100) % 60, n % 100]
      .map((v) => String(v).padStart(2, "0"))
      .join(":")
      .replace(/:(\d\d)$/, ".$1")
  );
}

async function captions(dir: string, m: MovieData) {
  let font = m.font === "宋体" ? "Noto Serif CJK SC" : "Noto Sans CJK SC";
  // libass 用升部加降部作为字号，Canvas 用 em。按内置 Noto CJK 或实际字体的纵向度量换算。
  let metrics = { unitsPerEm: 1000, ascent: 1160, descent: -288 };
  if (m.font !== "黑体" && m.font !== "宋体") {
    const bytes = await woffToSfnt(await fontData(fontFile(m.font, 700)), inflateSync);
    await mkdir(join(dir, "fonts"));
    await writeFile(join(dir, "fonts", "caption.ttf"), bytes);
    const { create } = await import("fontkit");
    const face = create(Buffer.from(bytes));
    if ("fonts" in face) throw new FilmInputError("不支持字体集合");
    font = face.familyName;
    metrics = face;
  } else if (process.platform === "win32") {
    font = m.font === "宋体" ? "SimSun" : "Microsoft YaHei";
    metrics =
      m.font === "宋体" ? { unitsPerEm: 256, ascent: 220, descent: -36 } : { unitsPerEm: 2048, ascent: 2167, descent: -536 };
  }
  const lines = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 540",
    "PlayResY: 960",
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: Main," +
      font +
      "," +
      m.size +
      ",&H00FFFFFF,&H00FFFFFF,&H60000000,&H80000000,-1,0,0,0,100,100,0,0,1,1,1,2,0,0,170,1",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  // 文案只写到 ASS 的文本字段，禁用用户输入的样式指令和转义符。
  const clean = (s: string) =>
    s.replace(/[{}\\]/g, (v) => (v === "{" ? "｛" : v === "}" ? "｝" : "＼")).replace(/[\u0000-\u001f]/g, " ");
  for (const c of m.clips) {
    if (c.kind !== "字幕" || !c.text?.trim()) continue;
    const word = clean(m.keyword);
    for (const { line, size, baseline } of captionRows(c.text, m.size)) {
      const row = clean(line);
      const text = word ? row.split(word).join("{\\1c&H80DCFF&}" + word + "{\\1c&HFFFFFF&}") : row;
      const height = number((size * (metrics.ascent - metrics.descent)) / metrics.unitsPerEm);
      const bottom = number(baseline - (size * metrics.descent) / metrics.unitsPerEm);
      lines.push(
        "Dialogue: 0," +
          timestamp(c.start) +
          "," +
          timestamp(c.start + c.length) +
          ",Main,,0,0,0,,{\\pos(270," +
          bottom +
          ")\\fs" +
          height +
          "}" +
          text,
      );
    }
  }
  await writeFile(join(dir, "captions.ass"), lines.join("\n"));
}

type Track = { index: number; type: string; audio: boolean; duration: number };
type Probe = {
  streams: {
    codec_type: string;
    codec_name: string;
    width?: number;
    height?: number;
    start_time?: string;
    duration?: string;
  }[];
  format: { duration?: string };
};

export async function renderFilm(task: Task, signal: AbortSignal): Promise<GeneratedFile> {
  const { timeline: m, used, sources, duration } = filmPlan(task.input.composition?.timeline);
  const dir = await mkdtemp(join(tmpdir(), "feiai-film-"));
  const options = { cwd: dir, windowsHide: true, signal, killSignal: "SIGKILL" as const };
  const inspect = async (args: string[]) => {
    const { stdout } = await execute(
      probe(),
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,codec_name,width,height,start_time,duration:format=duration",
        "-of",
        "json",
        ...args,
      ],
      options,
    );
    return JSON.parse(stdout) as Probe;
  };
  try {
    const files = await getDb().select().from(results).where(inArray(results.id, sources));
    if (files.length !== sources.length) throw new FilmInputError("部分素材已删除，请替换后重试");
    const inputs: string[] = [];
    const tracks = new Map<string, Track>();
    let remaining = 512 * 1024 * 1024;
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted();
      if (!file.storageKey) throw new FilmInputError("素材不可用，请重新选择");
      const bytes = await getStorage().get(file.storageKey, { start: 0, end: Math.min(remaining, 128 * 1024 * 1024) });
      if (!bytes) throw new FilmInputError("找不到素材文件，请重新选择");
      if ((bytes.range?.size ?? bytes.data.length) > 128 * 1024 * 1024 || (remaining -= bytes.data.length) < 0)
        throw new FilmInputError("单个素材不能超过 128 MB，合计不能超过 512 MB");
      const name = "asset" + index;
      let audio = false;
      let length = (file.durationMs ?? 0) / 1000;
      if (file.type === "image") {
        await sharp(bytes.data, { limitInputPixels: 64000000 })
          .rotate()
          .resize(2160, 3840, { fit: "inside", withoutEnlargement: true })
          .png()
          .toFile(join(dir, name + ".png"));
        inputs.push("-f", "image2", "-pattern_type", "none", "-i", name + ".png");
      } else {
        const format =
          file.mime === "video/mp4"
            ? "mov"
            : file.mime === "audio/wav"
              ? "wav"
              : file.mime === "audio/webm" || file.mime === "video/webm"
                ? "matroska"
                : "";
        if (!format) throw new FilmInputError("不支持此素材格式，请重新导入");
        await writeFile(join(dir, name), bytes.data);
        const source = ["-protocol_whitelist", "file", "-f", format, "-i", name];
        const info = await inspect(source);
        audio = info.streams.some((s) => s.codec_type === "audio");
        const video = info.streams.find((s) => s.codec_type === "video");
        if (file.type === "video" ? !video || (video.width || 0) * (video.height || 0) > 34000000 : !audio)
          throw new FilmInputError("素材轨道无效或分辨率过大");
        // 旧素材的登记时长可能已取整，按原文件时长裁剪，避免旁白末尾提前消失。
        const actual = Number(info.format.duration);
        if (Number.isFinite(actual) && actual > 0) length = actual;
        inputs.push("-threads", "1", ...source);
      }
      tracks.set(file.id, { index, audio, type: file.type, duration: length });
    }

    const filters: string[] = [];
    const shots: string[] = [];
    const sounds: string[] = [];
    const voices = voiceIntervals(used, duration, (id) => tracks.get(id)!.duration).map(
      ({ start, end }) => "between(t," + number(start) + "," + number(end) + ")",
    );
    for (const c of used) {
      const t = tracks.get(c.result!)!;
      const shot = c.kind === "画面";
      if (shot ? t.type !== "video" && t.type !== "image" : t.type !== "audio")
        throw new FilmInputError("素材类型与轨道不匹配");
      if (t.type !== "image" && t.duration && c.offset >= t.duration)
        throw new FilmInputError("素材入点超出时长，请重新裁剪");
      const len = Math.min(c.length, duration - c.start);
      const trim = "trim=start=" + number(c.offset) + ":duration=" + number(len * c.speed);
      if (shot) {
        // 按绝对切点换算帧数，避免 0.5 秒等非整帧镜头拼接后累计偏移。
        const frames = Math.round((c.start + len) * 25) - Math.round(c.start * 25);
        const label = "[v" + shots.length + "]";
        filters.push(
          "[" +
            t.index +
            ":v:0]" +
            (t.type === "image" ? "" : trim + ",") +
            "setpts=(PTS-STARTPTS)/" +
            number(c.speed) +
            ",crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale=1080:1920,setsar=1,format=yuv420p," +
            "tpad=stop_mode=clone:stop_duration=" +
            number(len) +
            ",fps=25,trim=end_frame=" +
            frames +
            ",setpts=PTS-STARTPTS" +
            label,
        );
        shots.push(label);
        if (!m.native || !t.audio || c.mute) continue;
      }
      const label = "[a" + sounds.length + "]";
      const { from, to, length, fadeIn, fadeOut } = audioTiming(c, duration, t.duration);
      if (c.offset < from || c.offset >= to) throw new FilmInputError("素材入点超出时长，请重新裁剪");
      const window = Math.min(to - from, c.offset - from + length * c.speed);
      const chain = [
        "atrim=start=" + number(from) + ":duration=" + number(window),
        "asetpts=PTS-STARTPTS",
        "aresample=48000",
        "aformat=channel_layouts=stereo",
        "asetrate=" + Math.round(48000 * c.speed),
        "aresample=48000",
      ];
      if (c.loop) {
        const samples = Math.max(1, Math.round((48000 * window) / c.speed));
        chain.push("apad=whole_len=" + samples, "aloop=loop=-1:size=" + samples, "asetpts=N/SR/TB");
      }
      chain.push(
        "atrim=start=" + number((c.offset - from) / c.speed) + ":duration=" + number(length),
        "asetpts=N/SR/TB",
        "volume=" + number(c.gain),
      );
      if (m.duck && c.kind === "配乐" && voices.length)
        chain.push(
          "volume='if(gt(" +
            voices.join("+").replaceAll("between(t,", "between(t+" + number(c.start) + ",") +
            ",0),0.25,1)':eval=frame",
        );
      if (fadeIn) chain.push("afade=t=in:d=" + number(fadeIn));
      if (fadeOut) chain.push("afade=t=out:st=" + number(length - fadeOut) + ":d=" + number(fadeOut));
      chain.push("adelay=" + Math.round(c.start * 1000) + ":all=1");
      filters.push("[" + t.index + ":a:0]" + chain.join(",") + label);
      sounds.push(label);
    }
    filters.push(shots.join("") + "concat=n=" + shots.length + ":v=1:a=0[cut]");
    const subs = m.captions && m.clips.some((c) => c.kind === "字幕" && c.text?.trim());
    if (subs) await captions(dir, m);
    filters.push(
      "[cut]tpad=stop_mode=clone:stop_duration=1,trim=duration=" +
        number(duration) +
        (subs ? ",ass=captions.ass:fontsdir=fonts" : "") +
        "[out]",
    );
    // 混合不同采样率及循环轨后，用输出样本数重建连续时间戳，避免 AAC 产生无效起点。
    if (sounds.length)
      filters.push(
        sounds.join("") +
          "amix=inputs=" +
          sounds.length +
          ":normalize=0,apad,asettb=1/48000,asetpts=N,atrim=end_sample=" +
          Math.round(duration * 48000) +
          "[mix]",
      );
    await writeFile(join(dir, "filters.txt"), filters.join(";\n"));
    await execute(
      encoder(),
      [
        "-nostdin",
        "-v",
        "error",
        ...inputs,
        "-filter_complex_threads",
        "2",
        filterOption,
        "filters.txt",
        "-map",
        "[out]",
        ...(sounds.length ? ["-map", "[mix]", "-c:a", "aac", "-b:a", "192k"] : ["-an"]),
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-maxrate",
        "8M",
        "-bufsize",
        "16M",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        "-t",
        number(duration),
        "film.mp4",
      ],
      options,
    );
    const info = await inspect(["film.mp4"]);
    const video = info.streams.find((s) => s.codec_type === "video");
    const mix = info.streams.find((s) => s.codec_type === "audio");
    if (
      sounds.length &&
      (mix?.codec_name !== "aac" ||
        !(Math.abs(Number(mix.start_time)) <= 0.05) ||
        !(Math.abs(Number(mix.duration) - duration) <= 0.1))
    )
      throw Error("成片音轨起点或时长异常");
    const actual = Number(info.format.duration);
    if (
      !Number.isFinite(actual) ||
      Math.abs(actual - duration) > 0.1 ||
      video?.codec_name !== "h264" ||
      video.width !== 1080 ||
      video.height !== 1920
    )
      throw Error("成片校验未通过");
    await execute(
      encoder(),
      ["-nostdin", "-v", "error", "-i", "film.mp4", "-frames:v", "1", "-vf", "scale=540:960", "poster.jpg"],
      options,
    );
    return {
      data: await readFile(join(dir, "film.mp4")),
      mime: "video/mp4",
      poster: await readFile(join(dir, "poster.jpg")),
      width: 1080,
      height: 1920,
      durationMs: Math.round(actual * 1000),
    };
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
