import { describe, expect, it, vi } from "vitest";
import {
  audioPosition,
  audioTiming,
  captionRows,
  voiceIntervals,
  followMusic,
  replaceMusic,
  sequence,
  fitsTimeline,
  retimeClip,
  deliveryIssue,
  availableDubTime,
  defaultData,
  movieSchema,
  NODE_PORTS,
  reorder,
  replaceLine,
  splitClip,
  subtitles,
  type Clip,
} from "../../src/canvas/graph";
import { speechEndpoint, synthesize, type SpeechChannel } from "../../src/providers/speech";

const c: Clip = {
  id: "a",
  kind: "画面",
  name: "镜头",
  start: 0,
  length: 5,
  offset: 0,
  gain: 1,
  speed: 1,
  fade: 0,
  mute: false,
  loop: false,
};
describe("成片草稿", () => {
  it("预览和高清合成遵循同一字幕行宽、手动换行与基线", () => {
    const rows = captionRows("夏日香氛\n一缕玫瑰，遇见温暖的雪松。", 60);
    expect(rows.map((r) => r.line)).toEqual(["夏日香氛", "一缕玫瑰，遇见", "温暖的雪松。"]);
    expect(rows[2]?.baseline).toBeCloseTo(777.6);
    expect(rows[0]?.baseline).toBeCloseTo(627.6);
    const balanced = captionRows("让清新的柑橘香气陪你开启新的一天。", 30);
    expect(balanced.map(r => r.line.length)).toEqual([9, 8]);
  });
  it("音频进入成片，排序时保留主轨外的配乐", () => {
    expect(NODE_PORTS.movie.inputs).toContain(NODE_PORTS.audio.output);
    const clips: Clip[] = [
      c,
      { ...c, id: "b", start: 5 },
      { ...c, id: "v", kind: "配音" },
      { ...c, id: "s", kind: "字幕", text: "旁白" },
      { ...c, id: "m", kind: "配乐" },
    ];
    expect(movieSchema.parse({ ...defaultData("movie"), clips }).clips).toEqual(clips);
    const moved = reorder(clips, "a", 1, true);
    expect(moved.map((x) => [x.id, x.start])).toEqual([
      ["b", 0],
      ["a", 5],
      ["v", 5],
      ["s", 5],
      ["m", 0],
    ]);
    expect(subtitles(moved, 8)).toBe("1\n00:00:05,000 --> 00:00:08,000\n旁白");
    expect(splitClip([{ ...c, speed: 1.5 }], "a", 2, "b")[1]).toMatchObject({ start: 2, offset: 3, length: 3 });
  });
  it("逐句重配保留前后音轨以及字幕关联", () => {
    const voice: Clip = { ...c, kind: "配音", length: 15 };
    const lines: Clip[] = [0, 5, 10].map((start, i) => ({
      ...c,
      id: "sub" + i,
      kind: "字幕",
      link: "a",
      text: "句" + i,
      start,
    }));
    const kept = replaceLine([voice, ...lines], voice, lines[1]!, "tail");
    expect(kept.map((x) => [x.start, x.length])).toEqual([
      [0, 5],
      [10, 5],
      [0, 5],
      [10, 5],
    ]);
    expect(kept[1]!.offset).toBe(10);
    expect(kept[3]!.link).toBe(kept[1]!.id);
  });
});
it("兼容中转路径并拒绝百炼响应中的外部下载地址", async () => {
  const ch: SpeechChannel = {
    protocol: "speech",
    apiKey: "test",
    baseUrl: "https://example.test/path/v1/",
    model: "mock",
    voices: ["a"],
    price: 1,
  };
  expect(speechEndpoint(ch)).toBe("https://example.test/path/v1/audio/speech");
  const fn = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ output: { audio: { url: "https://example.test/result.wav" } } }));
  try {
    await expect(synthesize({ ...ch, protocol: "dashscope" }, "你好", "a", "Chinese")).rejects.toThrow("未识别");
    expect(fn).toHaveBeenCalledTimes(1);
  } finally {
    fn.mockRestore();
  }
});

describe("剪辑边界", () => {
  const voice: Clip = { ...c, id: "voice", kind: "配音", text: "甲\n乙\n丙", length: 15 };
  const lines: Clip[] = [0, 5, 10].map((start, i) => ({
    ...c,
    kind: "字幕",
    id: "s" + i,
    start,
    text: ["甲", "乙", "丙"][i],
    link: voice.id,
  }));
  const shot = { ...c, length: 15 };
  it("分割旁白后删除一侧不会删除另一侧字幕", () => {
    const next = splitClip([voice, ...lines], "voice", 5, "tail");
    expect(next.filter((x) => x.link === "tail").map((x) => x.text)).toEqual(["乙", "丙"]);
    expect(next.find((x) => x.id === "tail")?.text).toBe("乙\n丙");
    expect(voice.text).toBe("甲\n乙\n丙");
    const middle = splitClip([voice, ...lines], "voice", 7, "tail");
    expect(middle.filter((x) => x.kind === "字幕" && x.text === "乙").map((x) => [x.link, x.start, x.length])).toEqual([
      ["voice", 5, 2],
      ["tail", 7, 3],
    ]);
  });
  it("重配不可覆盖下一句，冲突时阻止交付", () => {
    expect(availableDubTime([shot, voice, ...lines], lines[1]!)).toBe(5);
    expect(deliveryIssue([shot, { ...voice, start: 5, length: 7 }, { ...voice, start: 10, length: 5 }], true)).toContain(
      "重叠",
    );
    expect(deliveryIssue([shot, ...lines], true)).toBeUndefined();
    expect(deliveryIssue([shot, { ...lines[2]!, length: 6 }], true)).toContain("超出");
  });
  it("变速与移动同步重算字幕时间", () => {
    const next = retimeClip([voice, ...lines], voice, { start: 1, speed: 2, length: 7.5 }, true);
    expect(next.slice(1).map((x) => [x.start, x.length])).toEqual([
      [1, 2.5],
      [3.5, 2.5],
      [6, 2.5],
    ]);
  });
  it("客户端与草稿模型拒绝累计越界及片段过多", () => {
    for (const clips of [
      [{ ...voice, start: 110 }],
      [
        { ...shot, length: 70 },
        { ...shot, length: 60 },
      ],
      Array(301).fill(voice),
    ]) {
      expect(fitsTimeline(clips)).toBe(false);
      expect(movieSchema.safeParse({ ...defaultData("movie"), clips }).success).toBe(false);
    }
  });
});

describe("成片配乐", () => {
  const shot = { ...c, length: 15 };
  const track: Clip = { ...c, id: "music", kind: "配乐", length: 17.224, gain: 0.4 };
  it("原曲时长独立，画面伸缩、晚加入及变速均重新计算，旁白和音效保持原样", () => {
    const music = followMusic(track);
    const line: Clip = { ...c, kind: "配音", id: "v", length: 17 };
    const fx: Clip = { ...c, kind: "音效", id: "fx", start: 3 };
    const clips = sequence([music, shot, line, fx]);
    expect(clips[0]).toMatchObject({ length: 15, loop: false, fade: 0, fadeOut: 0.8, music: { to: 17.224, follow: true } });
    expect(track.length).toBe(17.224);
    expect(clips.slice(2)).toEqual([line, fx]);
    expect(deliveryIssue(clips, false)).toContain("配音超出");
    const longer = retimeClip(clips, clips[1]!, { length: 20 }, true);
    expect(longer[0]).toMatchObject({ length: 20, loop: true });
    expect(retimeClip(longer, longer[0]!, { start: 4 }, true)[0]).toMatchObject({ length: 16, loop: false });
    expect(retimeClip(longer, longer[0]!, { speed: 0.5 }, true)[0]).toMatchObject({ length: 20, loop: false });
    expect(sequence([music])[0]).toEqual(music);
    expect(movieSchema.parse({ ...defaultData("movie"), clips }).clips).toEqual(clips);
  });
  it("保留旧草稿、手动剪辑及切分，右侧循环从原位置继续，切点不引入额外淡入淡出", () => {
    expect(sequence([shot, track])[1]).toEqual(track);
    const list = sequence([shot, followMusic({ ...track, length: 3, offset: 2, speed: 2 })]);
    expect(list[1]?.music).toMatchObject({ from: 2, to: 8 });
    const manual = retimeClip(list, list[1]!, { length: 7 }, true);
    expect(sequence([{ ...shot, length: 21 }, manual[1]!])[1]).toMatchObject({ length: 7, music: { follow: false } });
    const split = sequence(splitClip(list, track.id, 10, "right"));
    expect(audioPosition(list[1]!, audioTiming(list[1]!, 15, 20), 10)).toBeCloseTo(4);
    expect(split[1]).toMatchObject({ length: 10, fadeOut: 0, music: { follow: false } });
    expect(split[2]).toMatchObject({ offset: 4, length: 5, fade: 0, fadeOut: 0.8, music: { follow: false } });
    expect(audioTiming(split[2]!, 15, 20)).toEqual({ from: 2, to: 8, length: 5, fadeIn: 0, fadeOut: 0.8 });
  });
  it("多段以后一段起点为界，替换保留入场位置、音量与手动时长", () => {
    const other = { ...track, id: "other", start: 9, length: 4 };
    const list = sequence([shot, followMusic(track), other]);
    expect(list[1]).toMatchObject({ length: 9, loop: false });
    const swapped = replaceMusic(other, followMusic({ ...track, length: 2, gain: 1 }));
    expect(swapped).toMatchObject({ start: 9, length: 2, gain: 0.4, loop: false, fadeOut: 0, music: { follow: false } });
    expect(replaceMusic({ ...other, loop: true }, followMusic({ ...track, length: 2 }))).toMatchObject({
      length: 4,
      loop: true,
    });
    expect(replaceMusic(other, followMusic(track))).toMatchObject({ length: 4, loop: false });
    expect(deliveryIssue([shot, { ...other, start: 16 }], true)).toContain("画面结束");
    expect(deliveryIssue([shot, { ...other, start: 16, mute: true }], true)).toBeUndefined();
  });
  it("同起点支持多轨，静音和零音量的配乐不截断前一段，关闭循环时不留下空白", () => {
    const first = followMusic({ ...track, length: 3 });
    const clips = sequence([
      shot,
      first,
      { ...first, id: "second" },
      { ...track, start: 6, gain: 0 },
      { ...track, start: 8, mute: true },
    ]);
    expect(clips.slice(1, 3).map((c) => c.length)).toEqual([15, 15]);
    const manual = retimeClip(clips, clips[1]!, { loop: false }, true);
    expect(manual[1]).toMatchObject({ length: 3, loop: false, music: { follow: false } });
    expect(manual[2]).toMatchObject({ length: 15, loop: true });
  });
  it("只在可听的旁白区间压低配乐，考虑入点、速度及素材实际长度", () => {
    const line: Clip = { ...c, kind: "配音", start: 2, length: 8, offset: 1, speed: 2 };
    const list = [line, { ...line, mute: true }, { ...line, gain: 0 }, track];
    expect(voiceIntervals(list, 15, () => 5)).toEqual([{ start: 2, end: 4 }]);
    expect(voiceIntervals([{ ...line, loop: true }], 10, () => 5)).toEqual([{ start: 2, end: 10 }]);
  });
  it("淡出按实际可播放时长限制，不改写自定义值", () => {
    expect(audioTiming({ ...track, fade: 1, fadeOut: 3 }, 1, 5)).toMatchObject({ fadeIn: 0.5, fadeOut: 0.5, length: 1 });
    expect(audioTiming({ ...track, fade: 0.2, fadeOut: 0 }, 15, 0.6)).toMatchObject({
      fadeIn: 0.2,
      fadeOut: 0,
      length: 0.6,
    });
    expect(audioTiming(track, 15, 17.224)).toMatchObject({ fadeIn: 0, fadeOut: 0 });
  });
});
