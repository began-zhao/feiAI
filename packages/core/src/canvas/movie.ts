import { z } from "zod";

export const soundRoles = ["配音", "配乐", "音效"] as const;
export type SoundRole = (typeof soundRoles)[number];
const seconds = z.number().min(0).max(120);
const base = {
  id: z.string().min(1).max(64),
  source: z.string().min(1).max(64).optional(),
  result: z.uuid().optional(),
  name: z.string().max(120),
  start: seconds,
  length: seconds.positive(),
  offset: seconds,
  gain: z.number().min(0).max(1.5),
  speed: z.number().min(0.5).max(2),
  fade: z.number().min(0).max(5),
  mute: z.boolean(),
  loop: z.boolean(),
};
const clip = z.object({
  ...base,
  music: z
    .object({ from: seconds, to: seconds, follow: z.boolean() })
    .refine((r) => r.to > r.from)
    .optional(),
  fadeOut: base.fade.optional(),
  kind: z.enum(["画面", ...soundRoles, "字幕"]),
  text: z.string().max(600).optional(),
  link: z.string().max(64).optional(),
});
export function fitsTimeline(clips: { start: number; length: number; offset: number; kind: string }[]) {
  return (
    clips.length <= 300 &&
    clips.every(
      (c) => c.start >= 0 && c.length > 0 && c.start + c.length <= 120.000001 && c.offset >= 0 && c.offset <= 120,
    ) &&
    clips.reduce((sum, c) => sum + (c.kind === "画面" ? c.length : 0), 0) <= 120.000001
  );
}
export const movieSchema = z
  .object({
    bindings: z.array(z.string().max(64)).max(300).optional(),
    clips: z.array(clip).max(300),
    versions: z.array(z.uuid()).max(20),
    captions: z.boolean(),
    native: z.boolean(),
    duck: z.boolean(),
    linked: z.boolean(),
    font: z.enum(["黑体", "宋体", "noto-sans-sc", "noto-serif-sc", "smiley-sans", "zcool-qingke-huangyou"]),
    size: z.number().int().min(16).max(60),
    keyword: z.string().max(40),
  })
  .refine((m) => fitsTimeline(m.clips), "成片最多 120 秒、300 个片段");
const audioTake = z.object({
  voice: z.string().max(100).optional(),
  language: z.string().max(20).optional(),
  mood: z.string().max(20).optional(),
  pitch: z.number().min(-5).max(5).optional(),
  referenceVideo: z.uuid().optional(),
  style: z.string().max(30).optional(),
  description: z.string().max(300).optional(),
  role: z.enum(soundRoles),
  text: z.string().max(600),
  name: z.string().max(60),
  offset: seconds,
  length: seconds.positive(),
  gain: base.gain,
  speed: base.speed,
  fade: base.fade,
  loop: base.loop,
  fadeOut: base.fade.optional(),
  peaks: z.array(z.number().min(0).max(1)).max(100).optional(),
});
const draftForm = audioTake.omit({ peaks: true }).extend({
  mode: z.enum([...soundRoles, "音色设计"]),
  product: z.string().max(64).optional(),
});
export const audioSchema = audioTake.extend({
  draft: z.object({
    mode: draftForm.shape.mode,
    forms: z.array(draftForm).max(4),
  }).optional(),
  versions: z.array(z.uuid()).max(20),
  history: z
    .array(audioTake.omit({ peaks: true }).extend({ id: z.uuid() }))
    .max(20)
    .optional(),
});
export type AudioData = z.infer<typeof audioSchema>;
export type MovieData = z.infer<typeof movieSchema>;
export type Clip = z.infer<typeof clip>;

// 音源选区与时间线长度分开保存，短配乐只重复选区，长配乐仍可随画面延长。
export function followMusic(c: Clip, duration?: number): Clip {
  if (c.kind !== "配乐") return c;
  const to = Math.min(120, duration || 120, c.offset + c.length * c.speed);
  if (!c.music && to <= c.offset) return c;
  return {
    ...c,
    music: c.music ? { ...c.music, follow: true } : { from: c.offset, to, follow: true },
    fadeOut: c.fadeOut ?? (c.fade || 0.8),
  };
}

export function replaceMusic(previous: Clip, next: Clip): Clip {
  return {
    ...next,
    start: previous.start,
    gain: previous.gain,
    mute: previous.mute,
    fade: previous.fade,
    fadeOut: previous.fadeOut ?? previous.fade,
    ...(!previous.music?.follow && {
      length: previous.loop ? previous.length : Math.min(previous.length, next.length),
      loop: previous.loop,
      music: next.music && { ...next.music, follow: false },
    }),
  };
}

export function audioTiming(c: Clip, duration: number, sourceDuration: number) {
  const range = c.kind === "配乐" ? c.music : undefined;
  const from = c.loop && range ? range.from : c.offset;
  const to = Math.min(sourceDuration || 120, range?.to ?? 120);
  const length = Math.max(0, Math.min(c.length, duration - c.start, c.loop ? Infinity : (to - c.offset) / c.speed));
  const fadeIn = Math.min(c.fade, length / 2);
  const fadeOut = Math.min(c.fadeOut ?? c.fade, length / 2);
  return { from, to, length, fadeIn, fadeOut };
}

export function audioPosition(c: Clip, timing: { from: number; to: number }, elapsed: number) {
  const pos = c.offset + elapsed * c.speed;
  return c.loop && timing.to > timing.from ? timing.from + ((pos - timing.from) % (timing.to - timing.from)) : pos;
}

export function voiceIntervals(clips: Clip[], duration: number, sourceDuration: (id: string) => number) {
  return clips
    .filter((c) => c.kind === "配音" && !c.mute && c.gain > 0)
    .map((c) => ({
      start: c.start,
      end: c.start + audioTiming(c, duration, sourceDuration(c.result!)).length,
    }))
    .filter(({ start, end }) => end > start);
}

export function sequence(clips: Clip[]) {
  let start = 0;
  const duration = clips.reduce((n, c) => (c.kind === "画面" ? n + c.length : n), 0);
  const music = clips.filter((c) => c.kind === "配乐" && !c.mute && c.gain > 0).sort((a, b) => a.start - b.start);
  return clips.map((c) => {
    if (c.kind === "配乐" && c.music?.follow && c.start < duration) {
      const end = Math.min(duration, music.find((next) => next.start > c.start)?.start ?? duration);
      const length = Math.min(120 - c.start, end - c.start);
      return { ...c, length, loop: length * c.speed > c.music.to - c.offset + 1e-6 };
    }
    if (c.kind !== "画面") return c;
    const s = { ...c, start };
    start += c.length;
    return s;
  });
}
export function reorder(clips: Clip[], id: string, to: number, linked: boolean) {
  const shots = clips.filter((c) => c.kind === "画面");
  const from = shots.findIndex((c) => c.id === id);
  if (from < 0 || to < 0 || to >= shots.length || from === to) return clips;
  const original = sequence(shots);
  shots.splice(to, 0, shots.splice(from, 1)[0]!);
  const next = sequence(shots);
  return [
    ...next,
    ...clips
      .filter((c) => c.kind !== "画面")
      .map((c) => {
        if (!linked || c.kind === "配乐") return c;
        const s = original.find((x) => x.start <= c.start && c.start < x.start + x.length);
        return s ? { ...c, start: Math.max(0, c.start - s.start + next.find((x) => x.id === s.id)!.start) } : c;
      }),
  ];
}
export function splitClip(clips: Clip[], id: string, at: number, newId: string) {
  const original = clips.find((c) => c.id === id);
  if (!original || at - original.start < 0.1 || original.start + original.length - at < 0.1) return clips;
  const end = original.start + original.length;
  const next = clips.flatMap<Clip>((c) => {
    if (c === original) {
      let offset = c.kind === "字幕" ? 0 : c.offset + (at - c.start) * c.speed;
      const music = c.kind === "配乐" && c.music ? { ...c.music, follow: false } : undefined;
      if (music && c.loop) offset = music.from + ((offset - music.from) % (music.to - music.from));
      return [
        { ...c, length: at - c.start, ...(music && { music, fadeOut: 0 }) },
        {
          ...c,
          id: newId,
          offset,
          start: at,
          length: end - at,
          ...(music && { music, fade: 0, fadeOut: c.fadeOut ?? c.fade }),
        },
      ];
    }
    if (c.link !== id || c.kind !== "字幕") return [c];
    if (c.start >= at) return [{ ...c, link: newId }];
    if (c.start + c.length <= at + 1e-6) return [c];
    // 跨切点的同一句在两侧分别保留可见时段，避免删除任意一侧时丢字。
    return [
      { ...c, length: at - c.start },
      { ...c, id: newId.slice(0, 48) + "-s" + clips.indexOf(c), link: newId, start: at, length: c.start + c.length - at },
    ];
  });
  if (original.kind === "配音" && clips.some((c) => c.link === id)) {
    for (const c of next)
      if (c.id === id || c.id === newId)
        c.text = next
          .filter((s) => s.link === c.id)
          .sort((a, b) => a.start - b.start)
          .map((s) => s.text)
          .join("\n")
          .slice(0, 600);
  }
  return next;
}
export function retimeClip(clips: Clip[], clip: Clip, patch: Partial<Clip>, linked: boolean) {
  const changed = { ...clip, ...patch };
  if (clip.kind === "配乐" && clip.music && !patch.music) {
    if (patch.length !== undefined || patch.loop !== undefined) changed.music = { ...clip.music, follow: false };
    if (patch.offset !== undefined && patch.offset < clip.music.to)
      changed.music = { ...changed.music!, from: patch.offset };
    if (!changed.loop && !changed.music!.follow && changed.offset < clip.music.to)
      changed.length = Math.min(changed.length, (clip.music.to - changed.offset) / changed.speed);
  }
  const delta = changed.length - clip.length;
  const scale = clip.speed / changed.speed;
  return sequence(
    clips.flatMap<Clip>((c) => {
      if (c === clip) return [changed];
      if (!linked || c.kind === "画面") return [c];
      if (clip.kind === "画面" && c.kind !== "配乐" && c.start >= clip.start + clip.length)
        return [{ ...c, start: c.start + delta }];
      if (c.link !== clip.id) return [c];
      const start = changed.start + (c.start - clip.start) * scale;
      const length = Math.min(c.length * scale, changed.start + changed.length - start);
      if (length <= 0) return [];
      return [{ ...c, start, length }];
    }),
  );
}
export function deliveryIssue(clips: Clip[], captions: boolean) {
  if (!fitsTimeline(clips)) return "成片最多 120 秒、300 个片段";
  const duration = clips.reduce((n, c) => n + (c.kind === "画面" ? c.length : 0), 0);
  if (duration && clips.some((c) => !c.mute && (c.kind === "配乐" || c.kind === "音效") && c.start >= duration))
    return "有声音片段从画面结束后开始，请移动、静音或移除";
  for (const kind of ["配音", "字幕"] as const) {
    if (kind === "字幕" && !captions) continue;
    const list = clips
      .filter((c) => c.kind === kind && (kind === "字幕" ? c.text?.trim() : !c.mute))
      .sort((a, b) => a.start - b.start);
    if (list.some((c) => c.start + c.length > duration + 1e-6)) return kind + "超出画面，请调整时长";
    const overlap = list.find((c, i) => i > 0 && list[i - 1]!.start + list[i - 1]!.length > c.start + 1e-6);
    if (overlap) return kind + "在 " + Number(overlap.start.toFixed(2)) + " 秒处重叠，请调整时间";
  }
}
export function availableDubTime(clips: Clip[], line: Clip) {
  const next = clips.filter(
    (c) =>
      c !== line && c.id !== line.link && (c.kind === "字幕" || (c.kind === "配音" && !c.mute)) && c.start >= line.start,
  );
  const end = clips.reduce((n, c) => n + (c.kind === "画面" ? c.length : 0), 0);
  const parent = clips.find((c) => c.id === line.link);
  return Math.max(
    0,
    Math.min(
      end,
      ...next.map((c) => c.start),
      parent && parent.start + parent.length > line.start + line.length + 0.001 ? line.start + line.length : 120,
    ) - line.start,
  );
}
export function replaceLine(clips: Clip[], previous: Clip | undefined, line: Clip, after: string) {
  const end = line.start + line.length;
  return clips.flatMap<Clip>((c) => {
    if (c === line) return [];
    if (!previous) return [c];
    if (c === previous) {
      const kept: Clip[] = [];
      if (line.start - c.start >= 0.1)
        kept.push({
          ...c,
          length: line.start - c.start,
          text: clips
            .filter((s) => s.link === c.id && s.start < line.start)
            .map((s) => s.text)
            .join("\n"),
        });
      if (c.start + c.length - end >= 0.1)
        kept.push({
          ...c,
          id: after,
          start: end,
          offset: c.offset + (end - c.start) * c.speed,
          length: c.start + c.length - end,
          text: clips
            .filter((s) => s.link === c.id && s.start >= end)
            .map((s) => s.text)
            .join("\n"),
        });
      return kept;
    }
    return [c.link === previous.id && c.start >= end ? { ...c, link: after } : c];
  });
}

export function captionRows(text: string, size: number) {
  const limit = Math.floor(459 / size);
  const rows = text.split(/\r?\n/).flatMap((line) => {
    const count = Array.from(line).length;
    if (!count) return [];
    const width = Math.ceil(count / Math.ceil(count / limit));
    return line.match(new RegExp(".{1," + width + "}", "gu")) ?? [];
  });
  const fontSize = Math.max(1, Math.min(size, Math.floor(180 / rows.length)));
  return rows.map((line, i) => ({
    line,
    size: fontSize,
    baseline: 960 * 0.81 - (rows.length - i - 1) * fontSize * 1.25,
  }));
}

export function subtitles(clips: Clip[], duration: number) {
  const stamp = (t: number) => new Date(Math.round(t * 1000)).toISOString().slice(11, 23).replace(".", ",");
  return clips
    .filter((c) => c.kind === "字幕" && c.start < duration && c.text?.trim())
    .sort((a, b) => a.start - b.start)
    .map((c, i) => [i + 1, stamp(c.start) + " --> " + stamp(Math.min(duration, c.start + c.length)), c.text].join("\n"))
    .join("\n\n");
}
