import { api, apiForm } from "@/lib/client";
import type { AssetView, TaskView, ResultView } from "@/lib/types";
import { followMusic, defaultData, soundRoles, type AudioData, type Clip, type SoundRole } from "../graph";

export interface Channel {
  expressive?: boolean;
  asr?: { model: string; price: number; audioOnly?: boolean };
  sounds?: Partial<Record<"配乐" | "音效", { model: string; price: number; minSeconds?: number; video?: boolean }>>;
  demo?: boolean;
  custom?: { model: string; price: number; endpoint: string };
  managed?: Record<string, { name: string; kind: string; brand: string; purpose: string; expires: string }>;
  profiles?: { id: string; gender?: string; age?: string; language?: string; traits?: string }[];
  voices: string[];
  price: number;
  model: string | null;
  sample?: string;
}
export interface Source {
  node?: string;
  asset: ResultView;
  name: string;
  sound?: AudioData;
}
export const key = () => crypto.getRandomValues(new Uint32Array(3)).join("-");
export const stamp = (s: number) =>
  String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(Math.floor(s % 60)).padStart(2, "0");
export const spoken = ["清晨，阳光落在瓶身。", "一缕玫瑰，遇见温暖的雪松。", "让夏天的气息，留在身边。"];
export const round = (n: number) => Math.round(n * 100) / 100;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export function takePlayback() {
  document.querySelectorAll<HTMLMediaElement>(".cv-shell audio,.cv-shell video").forEach((el) => el.pause());
  window.dispatchEvent(new Event("feiai:stop-preview"));
}
export function makeClip(s: Source, start = 0): Clip {
  const a = s.sound;
  const clip: Clip = {
    id: key(),
    kind: a?.role ?? (s.asset.type === "audio" ? "配音" : "画面"),
    result: s.asset.id,
    source: s.node,
    name: s.name.slice(0, 120),
    start,
    offset: a?.offset ?? 0,
    length: a?.length ?? clamp((s.asset.durationMs || 5000) / 1000, 0.1, 120),
    gain: a?.gain ?? 1,
    speed: a?.speed ?? 1,
    fade: a?.fade ?? 0,
    fadeOut: a?.fadeOut,
    loop: !!a?.loop,
    mute: false,
    text: a?.text,
  };
  return followMusic(clip, (s.asset.durationMs ?? 0) / 1000);
}
export function captionsFor(c: Clip): Clip[] {
  const lines =
    c.text
      ?.split(/\n+|(?<=[。！？!?])(?=\S)/u)
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  const count = lines.join("").length;
  let start = c.start;
  return lines.map((text) => {
    const length = (c.length * text.length) / count;
    const sub: Clip = { ...c, kind: "字幕", link: c.id, id: key(), text, start, length };
    start += length;
    return sub;
  });
}

export async function saveMedia(blob: Blob, length: number, sources?: string[]) {
  const form = new FormData();
  form.set("body", JSON.stringify({ operation: sources ? "成片合成" : "音频导入", from: 0, to: length, sources }));
  form.set("file", blob, "media.webm");
  const res = await apiForm<{ task: TaskView }>("/api/media/local", form);
  if (!res.ok) throw Error(res.error);
  return res.data.task.results[0]!;
}
export async function saveAudio(buffer: AudioBuffer) {
  const { Output, BufferTarget, WebMOutputFormat, AudioBufferSource } = await import("mediabunny");
  const target = new BufferTarget();
  const out = new Output({ format: new WebMOutputFormat(), target });
  const source = new AudioBufferSource({ codec: "opus", bitrate: 96000 });
  out.addAudioTrack(source);
  await out.start();
  await source.add(buffer);
  await out.finalize();
  return saveMedia(new Blob([target.buffer!], { type: "audio/webm" }), buffer.duration);
}
export function peaks(buffer: AudioBuffer) {
  const data = buffer.getChannelData(0);
  return Array.from({ length: 75 }, (_, i) => {
    let p = 0;
    for (let j = Math.floor((data.length * i) / 75); j < (data.length * (i + 1)) / 75; j += 5)
      p = Math.max(p, Math.abs(data[j]!));
    return Math.min(1, round(Math.sqrt(p)));
  });
}
export async function decode(url: string, ctx: BaseAudioContext) {
  const response = await fetch(url);
  if (!response.ok) throw Error("无法读取素材");
  return ctx.decodeAudioData(await response.arrayBuffer());
}
export async function loadAssets(params: string) {
  const r = await api<{ items: AssetView[] }>("/api/assets?" + params);
  if (!r.ok) throw Error(r.error);
  return r.data.items;
}
export type AudioJob = { canvas: string; user: string; target: string };
type JobInput = {
  mood?: "舒缓" | "活泼";
  pitch?: number;
  brand?: string;
  purpose?: string;
  movie?: string;
  clip?: string;
  role: SoundRole | "字幕";
  seconds?: number;
  model: string | null;
  voice: string;
  text: string;
  language: string;
  cost: number;
  source?: string;
};
export function pendingKey(job: AudioJob) {
  return ["feiai.audio", job.user, job.canvas, job.target].join(".");
}
export function pendingAudio(
  job: AudioJob,
): { id: string; role: JobInput["role"]; clip?: string; source?: string } | null {
  try {
    const task = JSON.parse(localStorage.getItem(pendingKey(job)) || "null");
    if (typeof task?.id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(task.id)) return null;
    if (task.role !== "字幕" && !soundRoles.includes(task.role)) return null;
    if (task.clip !== undefined && typeof task.clip !== "string") return null;
    if (task.source !== undefined && typeof task.source !== "string") return null;
    return task;
  } catch {
    return null;
  }
}
export function finishAudio(job: AudioJob, id: string) {
  if (pendingAudio(job)?.id === id) localStorage.removeItem(pendingKey(job));
}
export async function runAudio(job: AudioJob, body?: JobInput, clip?: string) {
  const old = pendingAudio(job);
  if (old && body) throw Error("有未取回的音频任务，请先恢复结果");
  if (!old && !body) throw Error("任务已在其他窗口处理");
  const id =
    old?.id ??
    "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const n = crypto.getRandomValues(new Uint8Array(1))[0]!;
      return (c === "x" ? n & 15 : (n & 3) | 8).toString(16);
    });
  if (body) {
    try {
      localStorage.setItem(pendingKey(job), JSON.stringify({ id, role: body.role, clip, source: body.source }));
    } catch {
      throw Error("无法保存恢复记录，请允许浏览器存储或清理空间。任务未提交，未扣点");
    }
    const r = await api<{ id: string }>("/api/audio", { body: { ...body, canvasId: job.canvas, requestId: id } });
    if (!r.ok) {
      if (r.status >= 400 && r.status < 500) finishAudio(job, id);
      throw Error(r.error);
    }
  }
  for (let i = 0; i < 120; i++) {
    if (i || body) await new Promise((resolve) => setTimeout(resolve, 1500));
    const check = await api<{ tasks: TaskView[] }>("/api/tasks?ids=" + id);
    if (!check.ok) throw Error(check.error + "，请恢复任务，无需重新生成");
    const task = check.data.tasks[0];
    if (!task || task.id !== id || task.soundRole !== (old?.role ?? body?.role))
      throw Error("未查到任务，请检查任务记录，确认未提交后再解除关联");
    if (task.status === "succeeded") return task;
    if (task.status === "failed" || task.status === "canceled") {
      finishAudio(job, id);
      throw Error(task.error || "任务已取消");
    }
  }
  throw Error("任务仍在处理，请稍后恢复结果，无需重新生成");
}
export async function speech(
  job: AudioJob,
  channel: Channel,
  voice: string,
  text: string,
  language: string,
  role: SoundRole = "配音",
  seconds?: number,
  clip?: string,
  options?: Pick<JobInput, "pitch" | "mood" | "source">,
) {
  const grant = channel.managed?.[voice];
  const route = role === "配音" ? (grant ? channel.custom : channel) : channel.sounds?.[role];
  if (!route) throw Error("当前渠道不可用，请重新选择");
  const cost = role === "配音" ? Math.ceil(Array.from(text.trim()).length / 100) * route.price : route.price;
  const task = await runAudio(
    job,
    {
      role,
      seconds,
      model: route.model,
      voice,
      text,
      language,
      cost,
      ...options,
      ...(grant && { brand: grant.brand, purpose: grant.purpose }),
      ...(grant?.purpose === "成片旁白" && { movie: job.target.slice("movie-".length), clip }),
    },
    clip,
  );
  if (!task.results[0]) throw Error("未收到音频");
  return task.results[0];
}
export function soundData(asset: ResultView, role: SoundRole, name: string): AudioData {
  return {
    ...defaultData("audio"),
    versions: [asset.id],
    name: name.slice(0, 60),
    role,
    length: clamp((asset.durationMs || 5000) / 1000, 0.1, 120),
  };
}
export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
