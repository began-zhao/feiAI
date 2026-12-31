import { useLayoutEffect, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  AudioLines,
  Gauge,
  Volume2,
  ChevronUp,
  ChevronDown,
  Download,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  Redo2,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "@/lib/client";
import type { ProductView, ResultView, TaskView } from "@/lib/types";
import {
  takePlayback,
  pendingAudio,
  runAudio,
  finishAudio,
  type AudioJob,
  captionsFor,
  clamp,
  download,
  key,
  makeClip,
  round,
  saveAudio,
  saveMedia,
  speech,
  stamp,
  type Channel,
  type Source,
} from "./media";
import {
  audioPosition,
  audioTiming,
  followMusic,
  replaceMusic,
  fitsTimeline,
  retimeClip,
  availableDubTime,
  deliveryIssue,
  replaceLine,
  type Clip,
  type MovieData,
  type SoundRole,
  reorder,
  sequence,
  soundRoles,
  splitClip,
  subtitles,
} from "../graph";
import { LAYOUT_FONTS } from "@feiai/core/layout";
import { Player, loadCaptionFont } from "./player";
import { AudioPanel, Range } from "./audio";
import { sample } from "./samples";
import { toast } from "../../toast";

export type FilmMode = "quick" | "mini" | "full" | "export";
export function Wave({ values }: { values?: number[] }) {
  return (
    <svg className="fm-wave" viewBox="0 0 150 44" preserveAspectRatio="none" aria-hidden>
      {(values ?? []).map((p, i) => (
        <rect key={i} x={i * 2} y={21 - p * 20} width={1.4} height={2 + p * 40} rx={0.7} />
      ))}
    </svg>
  );
}

interface Props {
  job: AudioJob;
  filmNode: string;
  filmJob?: TaskView;
  filmService?: { online: boolean; demo?: boolean };
  refreshFilms: () => Promise<void>;
  suspended: boolean;
  title: string;
  mode: FilmMode;
  data: MovieData;
  sources: Source[];
  assets: Map<string, ResultView>;
  auto?: boolean;
  close: () => void;
  change: (v: Partial<MovieData>, added?: Source) => void;
  exported: (id: string) => void;
  save: () => Promise<boolean>;
  open: (mode: FilmMode) => void;
  products: ProductView[];
  productId?: string;
  focusSource?: string;
  canAttach: (id?: string) => string | undefined;
  preview: (r: ResultView) => void;
}
export function MovieEditor({
  job,
  filmNode,
  filmJob,
  filmService,
  refreshFilms,
  suspended,
  title,
  mode,
  data: m,
  sources,
  assets,
  auto,
  close,
  change,
  exported,
  save,
  open,
  products,
  productId,
  focusSource,
  canAttach,
  preview,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    player = useRef<Player | null>(null);
  const [sound, setSound] = useState<{ role: SoundRole; replace?: string; picked?: Source }>();
  const [expanded, expand] = useState<SoundRole>();
  const focus = focusSource && m.clips.find((c) => c.source === focusSource && c.kind !== "字幕");
  const [at, seek] = useState(focus ? focus.start : 0),
    [running, run] = useState(""),
    [zoom, scale] = useState(1),
    [height, resize] = useState(284);
  const [fontLoaded, refreshFont] = useState("");
  const [side, setSide] = useState(""),
    [tab, setTab] = useState("画面"),
    [safe, setSafe] = useState(false),
    [id, select] = useState(focus ? focus.id : m.clips[0]?.id);
  useEffect(() => {
    if (!id && m.clips.length) select(m.clips[0]!.id);
  }, [m.clips.length]);
  const [ch, channel] = useState<Channel>(),
    [dubVoice, choose] = useState("");
  const undo = useRef<MovieData[]>([]),
    redo = useRef<MovieData[]>([]);
  const full = mode === "full",
    mini = mode === "mini",
    exporting = mode === "export" || side === "导出成片";
  const shots = m.clips.filter((c) => c.kind === "画面"),
    sounds = m.clips.filter((c) => c.kind !== "画面" && c.kind !== "字幕");
  const duration = shots.reduce((s, c) => s + c.length, 0),
    selected = m.clips.find((c) => c.id === id);
  const over =
    Math.ceil(
      100 *
        Math.max(
          0,
          ...sounds.filter((c) => !c.mute && c.kind === "配音").map((c) => c.start + c.length - duration - 1e-6),
        ),
    ) / 100;
  const issue = deliveryIssue(m.clips, m.captions);
  const pending = pendingAudio(job);
  const locked = running === "正在导出" || running === "保存中" || running === "配音中" || running === "识别中";
  const stop = () => {
    player.current?.stop();
    run("");
  };
  const patch = (p: Partial<MovieData>, added?: Source) => {
    if (locked) return;
    if (p.clips && !fitsTimeline(p.clips)) return toast.error("成片最多 120 秒、300 个片段，请缩短时长或减少片段");
    stop();
    undo.current = [...undo.current.slice(-39), m];
    redo.current = [];
    change(p, added);
  };
  const clips = (list: Clip[]) => {
    const next = sequence(list);
    if (!fitsTimeline(next)) {
      toast.error("成片最多 120 秒、300 个片段，请缩短时长或减少片段");
      return false;
    }
    patch({ clips: next });
    return true;
  };
  const edit = (c: Clip, p: Partial<Clip>) => {
    if (p.offset !== undefined && c.kind !== "字幕") {
      const total = (assets.get(c.result!)?.durationMs ?? 0) / 1000;
      if (p.offset >= (c.music?.to ?? (total || 120))) return toast.error("入点需要早于素材结束时间");
    }
    clips(retimeClip(m.clips, c, p, m.linked));
  };
  const step = (back: boolean) => {
    if (locked) return;
    const a = back ? undo : redo,
      b = back ? redo : undo;
    const next = a.current.pop();
    if (!next) return;
    if (clipTool) setSide("");
    stop();
    b.current.push(m);
    const { versions: _, ...draft } = next;
    change(draft);
    if (!next.clips.some((c) => c.id === id))
      select(next.clips.find((c) => c.kind === selected?.kind)?.id ?? next.clips[0]?.id);
  };
  const remove = (c?: Clip) => {
    if (c) {
      if (clipTool) setSide("");
      const kept = m.clips.filter((x) => x !== c && x.link !== c.id);
      clips(kept);
      select(undefined);
    }
  };
  const split = () => {
    if (!selected) return;
    const next = key(),
      list = splitClip(m.clips, selected.id, at, next);
    if (list.length === m.clips.length) return toast("请将播放头移入所选片段");
    if (clips(list)) select(next);
  };
  const add = (s: Source, position = at) => {
    const shot = s.asset.type !== "audio";
    const c = makeClip(s, shot ? duration : position);
    if (c.kind === "配乐" && c.start >= duration) c.start = 0;
    let next = m.clips;
    if (shot && position < duration && mini) {
      const index = next.findIndex((x) => x.kind === "画面" && x.start + x.length / 2 > position);
      if (index >= 0) next = [...next.slice(0, index), c, ...next.slice(index)];
      else next = [...next, c];
      if (!clips(next)) return;
    } else if (!clips([...next, c, ...(c.kind === "配音" ? captionsFor(c) : [])])) return;
    select(c.id);
    setSide("");
  };
  const start = async (render = false, position = at) => {
    if (locked && (!render || running !== "正在导出")) return;
    if (!duration) return toast("请先添加画面");
    if (running) return stop();
    if (render && issue) return toast(issue);
    takePlayback();
    run(render ? "正在导出" : "播放");
    try {
      await player.current!.play(
        canvas.current!,
        m,
        assets,
        render || position >= duration ? 0 : position,
        duration,
        render,
        safe,
        seek,
        async (blob) => {
          if (!blob) {
            run("");
            return;
          }
          run("保存中");
          try {
            const ids = [...new Set(m.clips.flatMap((c) => (c.result && c.kind !== "字幕" ? [c.result] : [])))];
            const result = await saveMedia(blob, duration, ids);
            exported(result.id);
            download(await (await fetch(result.url)).blob(), title + ".webm");
            toast("已保存至画布作品和资产中心");
          } catch (e) {
            toast.error((e as Error).message);
            download(blob, title + "-本地.webm");
          } finally {
            run("");
          }
        },
      );
    } catch (e) {
      stop();
      toast.error((e as Error).message);
    }
  };
  const srt = () => {
    const text = subtitles(m.clips, duration);
    if (!text) return toast("没有可导出的字幕");
    download(new Blob(["\ufeff" + text], { type: "text/plain" }), title + ".srt");
  };
  const recognize = async (c: Clip, recover = false) => {
    if (locked || (!recover && !ch?.asr) || !c.result) return;
    const r = ch?.asr!;
    if (
      !recover &&
      !confirm(
        "将向 " +
          r.model +
          " 发送《" +
          c.name +
          (r.audioOnly ? "》的完整音轨" : "》的完整原文件") +
          "（最多 24 MB），消耗 " +
          r.price +
          " 点。识别结果将替换片段范围内的字幕，是否继续？",
      )
    )
      return;
    stop();
    run("识别中");
    try {
      const { transcript, id } = await runAudio(
        job,
        recover
          ? undefined
          : {
              role: "字幕",
              source: c.result,
              model: r.model,
              cost: r.price,
              voice: "",
              text: "字幕识别",
              language: "Auto",
            },
        c.id,
      );
      const lines = (transcript ?? []).flatMap<Clip>((s) => {
        const start = Math.max(0, (s.start - c.offset) / c.speed),
          end = Math.min(c.length, (s.end - c.offset) / c.speed);
        if (end <= start) return [];
        return [
          {
            id: key(),
            kind: "字幕",
            link: c.kind === "配音" ? c.id : undefined,
            name: "识别字幕",
            start: c.start + start,
            length: end - start,
            text: s.text,
            offset: 0,
            gain: 1,
            speed: 1,
            fade: 0,
            mute: false,
            loop: false,
          },
        ];
      });
      if (!lines.length) {
        finishAudio(job, id);
        throw Error("此片段未识别到语音，原字幕已保留");
      }
      const next = m.clips.flatMap<Clip>((x) => {
        const end = x.start + x.length,
          until = c.start + c.length;
        if (x.kind !== "字幕" || end <= c.start || x.start >= until) return [x];
        const kept: Clip[] = [];
        if (x.start < c.start) kept.push({ ...x, length: c.start - x.start });
        if (end > until) kept.push({ ...x, id: key(), start: until, length: end - until });
        return kept;
      });
      if (next.length + lines.length > 300) throw Error("字幕超出片段数量上限，精简后可恢复任务");
      patch({ clips: [...next, ...lines], captions: true });
      finishAudio(job, id);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      run("");
    }
  };
  const redub = async (c: Clip, index: number, recover = false) => {
    if (!c.text?.trim() || !ch || locked) return;
    const room = availableDubTime(m.clips, c);
    const prev = m.clips.find((x) => x.id === c.link);
    if (
      room < 0.1 ||
      m.clips.some(
        (x) => x !== prev && x.kind === "配音" && !x.mute && x.start <= c.start && x.start + x.length > c.start + 1e-6,
      )
    )
      return toast.error("此处已有旁白或没有足够时间，请先调整配音轨道");
    stop();
    run("配音中");
    try {
      let asset: ResultView;
      if (recover) {
        const task = await runAudio(job);
        if (task.userPrompt !== c.text?.trim()) throw Error("字幕文案已变更，请从资产中心取回配音，原轨已保留");
        asset = task.results[0]!;
      } else if (ch.demo) {
        const ctx = new OfflineAudioContext(1, 1, 48000);
        asset = await saveAudio(await sample(ctx, "配音", Math.max(0, ch.voices.indexOf(dubVoice)), "", 5, index));
      } else {
        if (ch.managed?.[dubVoice]?.purpose === "成片旁白" && !(await save())) throw Error("请先保存成片草稿再配音");
        asset = await speech(job, ch, dubVoice, c.text, "Auto", "配音", undefined, c.id);
      }
      const current = pendingAudio(job);
      if (current) finishAudio(job, current.id);
      const take = makeClip({ asset, name: c.text }, c.start);
      if (take.length > room + 1e-6) {
        const speed = Math.ceil((take.length / room) * 100) / 100;
        if (
          speed > 2 ||
          !confirm(
            "新配音长 " +
              round(take.length) +
              " 秒，可用 " +
              round(room) +
              " 秒。是否以 " +
              speed +
              " 倍速放入？取消将保留原轨，新录音可在资产中心找到。",
          )
        ) {
          toast("已保留原轨，新配音在资产中心。请精简文案或延长镜头。");
          return;
        }
        take.speed = speed;
        take.length = take.length / speed;
      }
      take.text = c.text;
      const next = replaceLine(m.clips, prev, c, key());
      if (take.start + take.length > 120) throw Error("配音已存在资产中心，添加后会超出时长");
      const updated = [
        ...next,
        take,
        { ...c, link: take.id, result: asset.id, source: undefined, length: take.length },
      ];
      if (deliveryIssue(updated, true)) return toast.error("与其他片段冲突，已保留原轨。新配音可在资产中心查看");
      clips(updated);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      run("");
    }
  };
  const activity = useRef(running);
  activity.current = running;
  useEffect(() => {
    player.current = new Player();
    void api<Channel>("/api/audio?canvas=" + job.canvas).then((r) => {
      if (r.ok) {
        const voices = r.data.voices.filter(
          (v) => r.data.managed?.[v]?.kind !== "复刻" || r.data.managed[v]?.purpose === "成片旁白",
        );
        channel({ ...r.data, voices });
        choose(voices[0] || "");
      }
    });
    const visibility = () => {
      if (document.hidden && ["播放", "正在导出"].includes(activity.current)) {
        if (activity.current === "正在导出") toast("切换页面已中止本机导出，请保持页面可见并重试");
        stop();
      }
    };
    const mute = () => {
      if (activity.current === "播放") stop();
    };
    window.addEventListener("feiai:stop-preview", mute);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      player.current?.dispose();
      player.current = null;
      window.removeEventListener("feiai:stop-preview", mute);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    if (suspended) stop();
  }, [suspended]);
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    if (auto && !played && duration && m.clips.every((c) => c.kind === "字幕" || assets.has(c.result!))) {
      setPlayed(true);
      void start();
    }
  }, [auto, played, assets, duration]);
  useEffect(() => {
    if (running) return;
    if (at > duration) seek(duration);
    player.current?.draw(canvas.current!, m, assets, Math.min(at, Math.max(0, duration - 0.02)), safe);
  }, [at, m, assets, safe, running, mode, fontLoaded]);
  useEffect(() => {
    let active = true;
    void loadCaptionFont(m.font)
      .then(() => {
        if (active) refreshFont(m.font);
      })
      .catch((err) => {
        if (active) toast.error(err.message);
      });
    return () => {
      active = false;
    };
  }, [m.font]);
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (suspended || sound) return;
      if ((e.target as HTMLElement).closest("input,textarea,select")) return;
      if (e.key === "Escape") {
        if (locked) return;
        if (side) setSide("");
        else if (full) goto("mini");
        else close();
      } else if (locked) return;
      else if (e.code === "Space") void start();
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        stop();
        seek(clamp(at + (e.key === "ArrowLeft" ? -0.1 : 0.1), 0, duration));
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") step(!e.shiftKey);
      else if (e.key === "Delete" || e.key === "Backspace") remove(selected);
      else return;
      e.stopImmediatePropagation();
      e.preventDefault();
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  });
  const goto = (v: FilmMode) => {
    if (!locked) {
      stop();
      setSide("");
      open(v);
    }
  };
  const move = (c: Clip, to: number) => clips(reorder(m.clips, c.id, to, m.linked));
  const toggle = (v: "native" | "duck" | "captions" | "linked", label: string) => (
    <label>
      {label}
      <input type="checkbox" checked={m[v]} onChange={() => patch({ [v]: !m[v] })} />
    </label>
  );
  const number = (c: Clip, k: "start" | "length" | "offset", label: string) => (
    <label>
      {label}
      <input
        key={c.id + k + c[k]}
        aria-label={label}
        type="number"
        step=".05"
        min={k === "length" ? 0.1 : 0}
        max={120}
        defaultValue={round(c[k])}
        onBlur={(e) => {
          const v = clamp(+e.target.value, k === "length" ? 0.1 : 0, 120);
          const changed = e.target.value !== "" && v !== round(c[k]);
          e.target.value = String(round(c[k]));
          if (changed) edit(c, { [k]: v });
        }}
      />
    </label>
  );
  const time = (
    <span className="fm-clock">
      {stamp(at)} / {stamp(duration)}
    </span>
  );
  const play = (
    <button aria-label={running ? "暂停" : "播放成片"} disabled={locked} onClick={() => start()}>
      {running ? <Pause /> : <Play />}
    </button>
  );
  const thumbnail = (c: Clip) => {
    const a = assets.get(c.result!);
    if (!a) return <small>素材待加载</small>;
    return a.type === "video" && !a.posterUrl ? (
      <video muted preload="metadata" src={a.url} />
    ) : (
      <img src={a.posterUrl || a.url} alt="" />
    );
  };
  const selectedSeconds = (assets.get(selected?.result ?? "")?.durationMs ?? 0) / 1000;
  const musicTiming = selected?.kind === "配乐" ? audioTiming(selected, duration || 120, selectedSeconds) : undefined;
  const requestSound = (role: SoundRole, replace?: string, picked?: Source) => {
    if (locked) return;
    stop();
    takePlayback();
    setSound({ role, replace, picked });
  };
  const audio = sound && (
    <AudioPanel
      key={sound.role}
      canvasId={job.canvas}
      user={job.user}
      media={assets}
      sources={sources}
      products={products}
      productId={productId}
      duration={duration}
      role={sound.role}
      replace={sound.replace}
      picked={sound.picked}
      close={() => setSound(undefined)}
      save={(data, asset, node) => {
        const error = canAttach(node);
        if (error) return toast.error(error);
        const old = m.clips.find((c) => c.id === sound.replace);
        if (sound.replace && !old) return toast.error("原片段已移除，请重新选择");
        if (data.role !== sound.role) return toast.error("音频类型不匹配，请在对应轨道中使用");
        const source = { node: node ?? "audio-" + key(), asset, sound: data, name: data.name };
        let c = makeClip(source, old?.start ?? (at >= duration ? 0 : at));
        if (old && data.role === "配乐") c = replaceMusic(old, c);
        else if (old) c = { ...c, gain: old.gain, mute: old.mute, fade: old.fade, fadeOut: old.fadeOut };
        const kept = m.clips.filter((t) => !old || (t !== old && t.link !== old.id));
        const list = sequence([...kept, c, ...(c.kind === "配音" ? captionsFor(c) : [])]);
        if (!fitsTimeline(list)) return toast.error("成片最多 120 秒、300 个片段，请缩短时长或减少片段");
        const bindings = new Set(m.bindings);
        if (old?.source && !list.some((t) => t.source === old.source)) bindings.delete(old.source);
        bindings.add(source.node);
        patch({ clips: list, bindings: [...bindings] }, source);
        select(c.id);
        expand(data.role);
        setSound(undefined);
      }}
    />
  );
  const monitorBounds = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const prev = monitorBounds.current,
      rect = el.getBoundingClientRect();
    if (prev && rect.width && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const dx = prev.x - rect.x,
        dy = prev.y - rect.y;
      el.animate(
        [
          {
            transformOrigin: "0 0",
            transform: "translate(" + dx + "px," + dy + "px) scale(" + prev.width / rect.width + ")",
            opacity: 0.6,
          },
          { transformOrigin: "0 0", transform: "none", opacity: 1 },
        ],
        { duration: 220, easing: "cubic-bezier(.2,.7,.25,1)" },
      );
    }
    monitorBounds.current = rect;
  }, [mode]);
  const audioClip = selected && selected.kind !== "画面" && selected.kind !== "字幕" ? selected : undefined;
  const clipTool = mini && audioClip && ["音量", "变速", "淡变"].includes(side) ? side : "";
  const soundFields = audioClip && (
    <>
      {(!clipTool || clipTool === "音量") && (
        <Range
          label="音量"
          value={audioClip.gain * 100}
          max={150}
          min={0}
          unit="%"
          change={(v) => edit(audioClip, { gain: v / 100 })}
        />
      )}
      {(!clipTool || clipTool === "变速") && (
        <Range
          label="速度"
          value={audioClip.speed}
          min={0.5}
          max={2}
          step={0.01}
          unit="×"
          change={(v) =>
            edit(
              audioClip,
              audioClip.music?.follow
                ? { speed: v }
                : { speed: v, length: round((audioClip.length * audioClip.speed) / v) },
            )
          }
        />
      )}
      {(!clipTool || clipTool === "淡变") && (
        <>
          <Range
            label="淡入"
            value={audioClip.fade}
            min={0}
            max={5}
            step={0.1}
            unit="s"
            change={(fade) => edit(audioClip, { fade, fadeOut: audioClip.fadeOut ?? audioClip.fade })}
          />
          <Range
            label="淡出"
            value={audioClip.fadeOut ?? audioClip.fade}
            min={0}
            max={5}
            step={0.1}
            unit="s"
            change={(fadeOut) => edit(audioClip, { fadeOut })}
          />
        </>
      )}
    </>
  );
  const inspect = selected ? (
    <>
      <div className="fm-row">
        <strong>{selected.kind}</strong>
        <i />
        <button onClick={() => remove(selected)} aria-label="删除片段">
          <Trash2 />
        </button>
      </div>
      <b>{selected.name}</b>
      {selected.kind !== "字幕" && selected.kind !== "画面" && (
        <button onClick={() => requestSound(selected.kind as SoundRole, selected.id)}>更换{selected.kind}</button>
      )}
      {selected.kind === "配乐" && (
        <>
          <label>
            跟随画面
            <input
              type="checkbox"
              checked={!!selected.music?.follow}
              onChange={(e) => {
                const next = e.target.checked
                  ? followMusic(selected, selectedSeconds)
                  : { ...selected, music: { ...selected.music!, follow: false } };
                clips(m.clips.map((c) => (c === selected ? next : c)));
              }}
            />
          </label>
          <small>
            {selectedSeconds > 0 && "原曲 " + round(selectedSeconds) + " 秒 · "}
            {selected.music?.follow
              ? !duration
                ? "等待添加画面"
                : selected.loop
                  ? "循环补齐"
                  : "自动适配"
              : "手动剪辑"}
            {musicTiming && musicTiming.fadeOut > 0 && " · 淡出 " + round(musicTiming.fadeOut) + " 秒"}
          </small>
        </>
      )}
      {selected.kind !== "画面" && number(selected, "start", "起点 · 秒")}
      {number(selected, "length", "时长 · 秒")}
      {selected.kind === "字幕" ? (
        <textarea value={selected.text} maxLength={150} onChange={(e) => edit(selected, { text: e.target.value })} />
      ) : (
        <>
          {number(selected, "offset", "素材入点")}
          {selected.kind === "画面" ? (
            <>
              <div className="fm-row">
                <button onClick={() => move(selected, shots.indexOf(selected) - 1)}>前移</button>
                <button onClick={() => move(selected, shots.indexOf(selected) + 1)}>后移</button>
              </div>
              {toggle("linked", "联动配音、音效和字幕")}
            </>
          ) : (
            <>
              {soundFields}
              {(["mute", "loop"] as const).map((k) => (
                <label key={k}>
                  {k === "mute" ? "静音" : "循环"}
                  <input type="checkbox" checked={selected[k]} onChange={() => edit(selected, { [k]: !selected[k] })} />
                </label>
              ))}
            </>
          )}
        </>
      )}
    </>
  ) : (
    <small>点击时间线片段查看属性</small>
  );
  const recovery =
    pending && !locked ? (
      <section>
        <small>上次{pending.role}任务尚未取回</small>
        <div className="fm-row">
          <button
            onClick={() => {
              const clip = m.clips.find((c) => c.id === pending.clip);
              if (!clip || (pending.source && pending.source !== clip.result))
                return toast.error("原片段已更改，请先撤销更改或查看任务记录");
              if (pending.role === "字幕") void recognize(clip, true);
              else void redub(clip, 0, true);
            }}
          >
            恢复任务 · 不重复扣点
          </button>
          <button
            onClick={() => {
              if (confirm("解除关联不会取消任务，仍可能扣点。确认已检查任务记录？")) {
                finishAudio(job, pending.id);
                setSide("字幕");
                setTab("字幕");
                channel(ch ? { ...ch } : undefined);
              }
            }}
          >
            解除关联
          </button>
        </div>
      </section>
    ) : null;
  const subs = (
    <>
      {recovery}
      {ch?.asr &&
        m.clips.some((c) => c.kind === "配音" || (c.kind === "画面" && assets.get(c.result!)?.type === "video")) && (
          <section>
            <b>按声音识别字幕</b>
            <small>
              {ch.asr.model} · {ch.asr.audioOnly ? "仅发送音轨" : "发送原文件"} · 每段 {ch.asr.price} 点
            </small>
            {[...shots, ...sounds].map(
              (c, i) =>
                c.result &&
                (c.kind === "配音" || (c.kind === "画面" && assets.get(c.result)?.type === "video")) && (
                  <button disabled={locked || !!pending} key={c.id} onClick={() => recognize(c)}>
                    <span>
                      {running === "识别中"
                        ? running
                        : (c.kind === "配音" ? "识别旁白" : "识别镜头 " + (i + 1)) + " · " + c.name}
                    </span>
                  </button>
                ),
            )}
          </section>
        )}
      <label>
        字幕字体
        <select value={m.font} onChange={(e) => patch({ font: e.target.value as MovieData["font"] })}>
          <option>黑体</option>
          <option>宋体</option>
          {LAYOUT_FONTS.map((font) => (
            <option key={font.id} value={font.id}>
              {font.name}
            </option>
          ))}
        </select>
      </label>
      <Range label="字号" value={m.size} min={16} max={60} change={(size) => patch({ size })} />
      <input
        value={m.keyword}
        placeholder="输入高亮关键词"
        maxLength={40}
        onChange={(e) => patch({ keyword: e.target.value })}
      />
      <label>
        字幕安全区
        <input type="checkbox" checked={safe} onChange={() => setSafe(!safe)} />
      </label>
      {ch?.voices.length ? (
        <label>
          试音音色
          <select value={dubVoice} onChange={(e) => choose(e.target.value)}>
            {ch.voices.map((v) => (
              <option key={v} value={v}>
                {ch.managed?.[v] ? [ch.managed[v]!.name, ch.managed[v]!.brand].filter(Boolean).join(" · ") : v}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="fm-row">
        <strong>逐句字幕</strong>
        <i />
        <button onClick={srt}>
          <Download />
          SRT
        </button>
      </div>
      {m.clips
        .filter((c) => c.kind === "字幕")
        .sort((a, b) => a.start - b.start)
        .map((c, i) => (
          <section key={c.id}>
            <div className="fm-row">
              <button
                onClick={() => {
                  select(c.id);
                  void start(false, c.start);
                }}
              >
                <Play />
                {stamp(c.start)}
              </button>
              <i />
              <button aria-label="移除字幕" onClick={() => remove(c)}>
                <Trash2 />
              </button>
            </div>
            {number(c, "start", "开始")}
            {number(c, "length", "时长")}
            <textarea
              aria-label="字幕文字"
              rows={2}
              maxLength={150}
              value={c.text}
              onChange={(e) => edit(c, { text: e.target.value })}
            />
            {ch?.voices.length ? (
              <button disabled={locked || !!pending} onClick={() => redub(c, i)}>
                {ch.demo
                  ? "替换为示例配音"
                  : "重新配音 · " +
                    Math.ceil(Array.from(c.text?.trim() || "").length / 100) *
                      (ch.managed?.[dubVoice] ? ch.custom!.price : ch.price) +
                    " 点"}
              </button>
            ) : null}
          </section>
        ))}
      <button
        onClick={() =>
          clips([
            ...m.clips,
            {
              kind: "字幕",
              id: key(),
              name: "字幕",
              start: at,
              length: 2,
              text: "新字幕",
              speed: 1,
              offset: 0,
              gain: 1,
              mute: false,
              loop: false,
              fade: 0,
            },
          ])
        }
      >
        <Plus />
        插入字幕
      </button>
    </>
  );
  const library = (kind: string) =>
    kind === "画面" ? (
      <>
        {sources
          .filter((s) => s.asset.type !== "audio")
          .map((s) => (
            <button
              key={s.node ?? s.asset.id}
              draggable
              onDragStart={(e) => e.dataTransfer.setData("application/film", s.node || s.asset.id)}
              onClick={() => add(s)}
            >
              {thumbnail(makeClip(s))}
              <span>{s.name}</span>
              <i />
              <Plus />
            </button>
          ))}
        <small>从画布引用已完成的图片和视频</small>
      </>
    ) : (
      <>
        {soundRoles.map((role) => (
          <button key={role} onClick={() => requestSound(role)}>
            <Plus />
            添加{role}
          </button>
        ))}
        <small>从画布、团队音频或 AI 创作添加。也可以拖入时间线。</small>
        {sources
          .filter((s) => s.asset.type === "audio")
          .map((s) => (
            <button
              key={s.node ?? s.asset.id}
              draggable
              onDragStart={(e) => e.dataTransfer.setData("application/film", s.node || s.asset.id)}
              onClick={() => requestSound(s.sound?.role ?? "配音", undefined, s)}
            >
              <span>{s.name}</span>
              <i />
              <Plus />
            </button>
          ))}
      </>
    );
  const lastShot = shots.at(-1);
  const warning =
    over > 0 ? (
      <section>
        <small>旁白超出画面 {over} 秒，可调语速或延长最后的镜头。</small>
        {lastShot && duration + over <= 120 && (
          <button onClick={() => edit(lastShot, { length: lastShot.length + over })}>延长画面</button>
        )}
      </section>
    ) : issue ? (
      <section>
        <small role="alert">{issue}</small>
      </section>
    ) : null;
  const quick = (
    <>
      {recovery}
      <div className="fm-row">
        <strong>画面</strong>
        <i />
        <button onClick={() => setSide("画面")}>
          <Plus />
          添加
        </button>
      </div>
      {shots.map((c, i) => (
        <div className="fm-row" key={c.id}>
          <button
            onClick={() => {
              select(c.id);
              seek(c.start);
              setSide("片段属性");
            }}
          >
            {thumbnail(c)}
            <span>
              {c.name}
              <small>{round(c.length)} s</small>
            </span>
          </button>
          <i />
          <button aria-label="上移" onClick={() => move(c, i - 1)}>
            <ChevronUp />
          </button>
          <button aria-label="下移" onClick={() => move(c, i + 1)}>
            <ChevronDown />
          </button>
        </div>
      ))}
      <div className="fm-row">
        <strong>声音</strong>
        <i />
        {sounds.some((c) => c.kind === "配乐" && c.music?.follow) && <small>配乐跟随画面</small>}
      </div>
      {toggle("native", "保留视频原声")}
      {soundRoles.map((role) => {
        const list = sounds.filter((c) => c.kind === role);
        const open = expanded === role;
        return list.length ? (
          <div className="fm-role" key={role}>
            <div className="fm-row">
              <button className="fm-line" aria-expanded={open} onClick={() => expand(open ? undefined : role)}>
                <b>{role}</b>
                <span>{list.length > 1 ? list.length + " 段 · " + list[0]!.name : list[0]!.name}</span>
                {open ? <ChevronUp /> : <ChevronDown />}
              </button>
              <button aria-label={"添加" + role} onClick={() => requestSound(role)}>
                <Plus />
              </button>
            </div>
            {open &&
              list.map((c) => (
                <div className="fm-row" key={c.id}>
                  <button
                    className="fm-line"
                    onClick={() => {
                      select(c.id);
                      seek(c.start);
                      setSide("片段属性");
                    }}
                  >
                    <span>
                      {c.text?.split("\n")[0] || c.name}
                      <small>
                        {c.kind === "配乐"
                          ? "配乐 · " + round(c.length) + " 秒" + (c.loop ? " · 循环" : "")
                          : stamp(c.start) + " · " + c.kind + " · " + Math.round(c.gain * 100) + "%"}
                        {c.mute && " · 静音"}
                      </small>
                    </span>
                  </button>
                  <i />
                  <button onClick={() => requestSound(role, c.id)}>更换</button>
                  <button aria-label={"移除" + c.kind + " " + c.name} onClick={() => remove(c)}>
                    <X />
                  </button>
                </div>
              ))}
          </div>
        ) : (
          <button key={role} onClick={() => requestSound(role)}>
            <Plus />
            添加{role}
          </button>
        );
      })}
      {toggle("duck", "旁白时降低配乐音量")}
      {warning}
      <strong>字幕</strong>
      {toggle("captions", "显示同步字幕")}
      <div className="fm-row">
        <button
          onClick={() => {
            const list = sounds.flatMap((c) => (c.kind === "配音" ? captionsFor(c) : []));
            if (!list.length) return toast("请先添加含文案的配音");
            if (m.clips.some((c) => c.kind === "字幕") && !confirm("用配音文案替换已有字幕？")) return;
            patch({ clips: [...m.clips.filter((c) => c.kind !== "字幕"), ...list], captions: true });
            setSide("字幕");
          }}
        >
          从旁白生成
        </button>
        <button onClick={() => setSide("字幕")}>编辑字幕</button>
      </div>
    </>
  );
  const [sending, setSending] = useState(false);
  const activeFilm = filmJob?.status === "queued" || filmJob?.status === "running";
  const submitFilm = async (cancel = false) => {
    if (sending || locked) return;
    setSending(true);
    try {
      if (!cancel && !(await save())) return toast.error("请先保存成片草稿再提交");
      const response = await api(
        "/api/films",
        cancel ? { method: "DELETE", body: { id: filmJob?.id } } : { body: { canvas: job.canvas, node: filmNode } },
      );
      if (!response.ok) toast.error(response.error);
      else toast(cancel ? "已取消高清合成" : "已加入合成队列，可离开画布。完成后可在画布作品和资产中心查看");
      await refreshFilms();
    } finally {
      setSending(false);
    }
  };
  const delivery = (
    <>
      <strong>
        {title} · {stamp(duration)}
      </strong>
      <small>竖版 9:16 · 25 fps</small>
      {toggle("captions", "合成字幕")}
      <button onClick={srt}>
        <Download />
        单独下载字幕 SRT
      </button>
      {warning}
      {activeFilm ? (
        <section aria-live="polite">
          <div className="fm-row">
            <strong>{filmJob.status === "queued" ? "高清合成排队中" : "正在合成 MP4"}</strong>
            <i />
            <button disabled={sending || locked} onClick={() => submitFilm(true)}>
              取消合成
            </button>
          </div>
          <small>
            {(filmJob.filmAttempts ?? 0) > 1 && "第 " + filmJob.filmAttempts + " 次尝试 · "}
            {filmService?.online ? "使用提交时的草稿，可继续编辑或离开页面。" : "等待合成服务恢复，可稍后回来查看。"}
          </small>
        </section>
      ) : filmService?.online ? (
        <>
          {filmJob?.status === "failed" && <small role="alert">{filmJob.error}</small>}
          <button
            className="fm-main"
            disabled={sending || !!issue || !duration || !!running}
            onClick={() => submitFilm()}
          >
            <Download />
            {sending ? "提交中…" : filmJob?.status === "failed" ? "重试当前草稿 · MP4" : "导出高清 MP4"}
          </button>
          <small>1080 × 1920 · 后台合成 · 不扣点。完成后自动存入画布作品和团队资产。</small>
        </>
      ) : (
        <small>
          {filmService?.demo ? (
            "演示站仅提供本机导出。正式站启用合成服务后可后台导出高清 MP4。"
          ) : (
            <>
              {filmService ? "高清合成服务离线，请管理员检查 Worker 和 FFmpeg。" : "正在检查高清合成服务。"}
              <button onClick={refreshFilms}>刷新</button>
            </>
          )}
        </small>
      )}
      <small>本机 WebM · 540 × 960 · 需保持页面可见，保存后团队可见。</small>
      <button
        className={filmService?.online || activeFilm ? "" : "fm-main"}
        disabled={!!issue || !duration || running === "保存中" || sending}
        onClick={() => start(true)}
      >
        {running === "正在导出" ? "取消导出 · " + stamp(at) : running || "导出 WebM"}
      </button>
      {[...m.versions].reverse().map((v, i) => {
        const r = assets.get(v);
        return r ? (
          <div key={v} className="fm-row">
            <button onClick={() => preview(r)}>
              <Play />
              已导出版本 v{m.versions.length - i}
              <i />
              {stamp((r.durationMs || 0) / 1000)}
            </button>
            <i />
            <a
              aria-label={"下载版本 v" + (m.versions.length - i)}
              href={r.url}
              download={title + "-v" + (m.versions.length - i) + (r.url.endsWith(".mp4") ? ".mp4" : ".webm")}
            >
              {r.url.endsWith(".mp4") ? "MP4" : "WebM"} <Download />
            </a>
          </div>
        ) : null;
      })}
    </>
  );
  const waveform = (c: Clip) => {
    const source = sources.find((s) => s.asset.id === c.result);
    const peaks = source?.sound?.peaks;
    const seconds = (source?.asset.durationMs ?? 0) / 1000;
    if (!peaks?.length || !seconds) return peaks;
    const timing = audioTiming(c, duration || 120, seconds);
    return peaks.map((_, i) => {
      const t = ((i + 0.5) * c.length) / peaks.length;
      if (t >= timing.length) return 0;
      const offset = audioPosition(c, timing, t);
      return peaks[Math.floor((offset / seconds) * peaks.length)] ?? 0;
    });
  };
  const tracks: [string, Clip[]][] = [["画面", shots]];
  for (const role of [...soundRoles, ...(m.captions ? ["字幕"] : [])]) {
    const lanes: Clip[][] = [];
    for (const c of m.clips.filter((c) => c.kind === role).sort((a, b) => a.start - b.start)) {
      let lane = lanes.find((r) => r.at(-1)!.start + r.at(-1)!.length <= c.start + 0.005);
      if (!lane) lanes.push((lane = []));
      lane.push(c);
    }
    tracks.push(...lanes.map((l) => [role, l] as [string, Clip[]]));
  }
  const span = Math.max(1, duration, ...m.clips.map((c) => c.start + c.length));
  const pointer = (e: React.PointerEvent, c?: Clip) => {
    if (locked) return;
    stop();
    e.preventDefault();
    e.stopPropagation();
    if (clipTool) setSide("");
    if (c) select(c.id);
    const track = e.currentTarget.closest(".fm-tracks")!.getBoundingClientRect();
    const start = e.clientX,
      trim = (e.target as Element).hasAttribute("data-trim");
    const snap = (t: number) =>
      round(e.altKey ? t : (shots.find((s) => Math.abs(s.start - t) < 0.12)?.start ?? Math.round(t * 20) / 20));
    const moveHead = (ev: PointerEvent) =>
      seek(clamp(snap(((ev.clientX - track.left) / track.width) * span), 0, duration));
    moveHead(e.nativeEvent);
    const finish = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", moveHead);
      if (!c || Math.abs(ev.clientX - start) < 4) return;
      const delta = ((ev.clientX - start) / track.width) * span;
      if (trim) edit(c, { length: clamp(round(c.length + delta), 0.1, 120) });
      else if (c.kind === "画面") {
        const t = ((ev.clientX - track.left) / track.width) * span;
        move(
          c,
          shots.findIndex((s, i) => s.start + s.length > t || i === shots.length - 1),
        );
      } else
        edit(c, {
          start: clamp(snap(c.start + delta), 0, c.music?.follow ? Math.max(0, duration - 0.1) : 120 - c.length),
        });
    };
    window.addEventListener("pointermove", moveHead);
    window.addEventListener("pointerup", finish, { once: true });
  };
  const timeline = (
    <div
      className="fm-timeline"
      inert={suspended || locked || !!sound}
      style={{ height }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const id = e.dataTransfer.getData("application/film"),
          s = sources.find((x) => x.node === id || x.asset.id === id);
        const area = e.currentTarget.querySelector(".fm-tracks")?.getBoundingClientRect();
        if (s && area) add(s, clamp(round(((e.clientX - area.left) / area.width) * span), 0, duration));
      }}
    >
      <div
        className="fm-grip"
        onPointerDown={(e) => {
          const y = e.clientY;
          const drag = (ev: PointerEvent) => resize(clamp(height + y - ev.clientY, 166, window.innerHeight * 0.53));
          window.addEventListener("pointermove", drag);
          window.addEventListener("pointerup", () => window.removeEventListener("pointermove", drag), { once: true });
        }}
      />
      <header>
        {mini && (
          <button onClick={() => goto("quick")}>
            <SlidersHorizontal />
            快速合成
          </button>
        )}
        <button aria-label="撤销剪辑" disabled={!undo.current.length} onClick={() => step(true)}>
          <Undo2 />
        </button>
        <button aria-label="重做剪辑" disabled={!redo.current.length} onClick={() => step(false)}>
          <Redo2 />
        </button>
        <button aria-label="分割" disabled={!selected} onClick={split}>
          <Scissors />
        </button>
        <button aria-label="删除所选片段" disabled={!selected} onClick={() => remove(selected)}>
          <Trash2 />
        </button>
        {mini && audioClip && (
          <>
            <button
              aria-label="音量"
              aria-pressed={clipTool === "音量"}
              onClick={() => setSide(clipTool === "音量" ? "" : "音量")}
            >
              <Volume2 />
              <span>音量</span>
            </button>
            <button
              aria-label="淡变"
              aria-pressed={clipTool === "淡变"}
              onClick={() => setSide(clipTool === "淡变" ? "" : "淡变")}
            >
              <AudioLines />
              <span>淡变</span>
            </button>
            <button
              aria-label="变速"
              aria-pressed={clipTool === "变速"}
              onClick={() => setSide(clipTool === "变速" ? "" : "变速")}
            >
              <Gauge />
            </button>
          </>
        )}
        {mini && selected && (
          <button
            aria-label="片段属性"
            aria-pressed={side === "片段属性"}
            onClick={() => setSide(side === "片段属性" ? "" : "片段属性")}
          >
            <SlidersHorizontal />
            {!audioClip && (selected.kind === "画面" ? "镜头" : "字幕")}
          </button>
        )}
        {mini && (
          <button aria-label="添加声音" onClick={() => setSide(side === "声音" ? "" : "声音")}>
            <Plus />
            声音
          </button>
        )}
        <i />
        {play}
        {time}
        <i />
        <button aria-label="缩小时间线" onClick={() => scale(Math.max(1, zoom - 0.5))}>
          <ZoomOut />
        </button>
        <button aria-label="放大时间线" onClick={() => scale(Math.min(6, zoom + 0.5))}>
          <ZoomIn />
        </button>
        {mini ? (
          <>
            <button onClick={() => goto("export")}>
              <Download />
              导出
            </button>
            <button aria-label="展开编辑器" onClick={() => goto("full")}>
              <Maximize2 />
            </button>
            <button aria-label="收起时间线" onClick={close}>
              <X />
            </button>
          </>
        ) : (
          <button onClick={() => goto("mini")}>
            <Minimize2 />
            迷你时间线
          </button>
        )}
      </header>
      <div className="fm-scroll-tl">
        <div
          className="fm-tracks"
          style={{ width: "calc(" + zoom * 100 + "% - 88px)" }}
          onPointerDown={(e) => pointer(e)}
        >
          <div className="fm-ruler">
            {Array.from({ length: Math.floor(8 * zoom) }, (_, i) => (
              <small key={i} style={{ left: (i / (8 * zoom)) * 100 + "%" }}>
                {stamp((i / (8 * zoom)) * span)}
              </small>
            ))}
          </div>
          {tracks.map(([role, list], i) => (
            <div className="fm-lane" key={role + i} data-role={role}>
              <b>{role}</b>
              {list.map((c) => (
                <button
                  key={c.id}
                  aria-label={role + " " + c.name}
                  data-selected={id === c.id}
                  onPointerDown={(e) => pointer(e, c)}
                  onDoubleClick={() => mini && setSide("片段属性")}
                  style={{
                    width: (c.length / span) * 100 + "%",
                    left: (c.start / span) * 100 + "%",
                    opacity: c.mute ? 0.42 : 1,
                  }}
                >
                  {role === "画面" ? thumbnail(c) : role !== "字幕" ? <Wave values={waveform(c)} /> : null}
                  <span>{c.kind === "字幕" ? c.text : c.name}</span>
                  {c.kind === "配乐" && (c.fadeOut ?? c.fade) > 0 && (
                    <em
                      className="fm-tail"
                      style={{ width: Math.min(50, (100 * (c.fadeOut ?? c.fade)) / c.length) + "%" }}
                    />
                  )}
                  <u data-trim="1" />
                </button>
              ))}
            </div>
          ))}
          <div className="fm-head" style={{ left: (at / span) * 100 + "%" }} />
        </div>
      </div>
    </div>
  );
  const aside = side || exporting || mode === "quick";
  return (
    <div
      className={"fm fm-stage fm-" + mode}
      style={{ "--timeline": mini ? height + 24 + "px" : "0px" } as React.CSSProperties}
    >
      {full && (
        <header inert={suspended || !!sound}>
          <button onClick={close} disabled={locked}>
            <ArrowLeft />
            返回画布
          </button>
          <strong>{title}</strong>
          <i />
          <button
            onClick={async () => {
              if (await save()) toast("草稿已保存");
            }}
          >
            保存
          </button>
          <button className="fm-main" onClick={() => goto("export")}>
            <Download />
            导出成片
          </button>
        </header>
      )}
      <div className="fm-layout" inert={suspended}>
        {full &&
          (sound ? (
            audio
          ) : (
            <aside>
              <nav>
                {["画面", "声音", "字幕"].map((t) => (
                  <button aria-pressed={tab === t} key={t} onClick={() => setTab(t)}>
                    {t}
                  </button>
                ))}
              </nav>
              <div className="fm-scroll">{tab === "字幕" ? subs : library(tab)}</div>
            </aside>
          ))}
        <div className="fm-screen" inert={!!sound}>
          <div className="fm-monitor">
            <canvas width="540" height="960" ref={canvas} />
            {!duration && (
              <button onClick={() => (full ? setTab("画面") : setSide("画面"))}>
                <Plus />
                添加画面
              </button>
            )}
            {!full && (
              <div className="fm-row">
                {!mini && play}
                {time}
                <i />
                <button aria-label="沉浸编辑" onClick={() => goto("full")}>
                  <Maximize2 />
                </button>
              </div>
            )}
          </div>
        </div>
        {full ? (
          <aside inert={!!sound}>
            <header>片段属性</header>
            <div className="fm-scroll">
              {inspect}
              {warning}
            </div>
          </aside>
        ) : sound ? (
          audio
        ) : (
          aside && (
            <aside className="fm-panel glass-sm">
              <header>
                {side && !clipTool && (
                  <button aria-label="返回" onClick={() => setSide("")}>
                    <ArrowLeft />
                  </button>
                )}
                <strong>{clipTool ? audioClip?.kind : side || (exporting ? "导出成片" : "快速合成")}</strong>
                {clipTool && <small>仅调整当前片段</small>}
                <i />
                <button aria-label="关闭编辑" disabled={locked} onClick={() => (mini ? setSide("") : close())}>
                  <X />
                </button>
              </header>
              <div className="fm-scroll">
                {clipTool
                  ? soundFields
                  : side === "片段属性"
                    ? inspect
                    : side === "字幕"
                      ? subs
                      : side
                        ? library(side)
                        : exporting
                          ? delivery
                          : quick}
              </div>
              {!side && (
                <footer>
                  <button onClick={() => goto("mini")}>时间线</button>
                  <i />
                  {exporting ? (
                    <button onClick={() => goto("quick")}>快速合成</button>
                  ) : (
                    <button className="fm-main" onClick={() => goto("export")}>
                      <Download />
                      导出成片
                    </button>
                  )}
                </footer>
              )}
            </aside>
          )
        )}
      </div>
      {(mini || full) && timeline}
    </div>
  );
}
