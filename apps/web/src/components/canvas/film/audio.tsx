import { useCallback, useEffect, useRef, useState } from "react";
import {
  SlidersHorizontal,
  ArrowLeft,
  AudioLines,
  Check,
  Heart,
  Play,
  Pause,
  Plus,
  ShieldCheck,
  Star,
  Upload,
  X,
} from "lucide-react";
import { VoiceGrants } from "../../voice-grants";
import { api, apiForm } from "@/lib/client";
import { anonymize } from "@/lib/library";
import { useLibrary } from "../../library/context";
import type { AssetView, ResultView, ProductView } from "@/lib/types";
import { soundRoles, defaultData, type SoundRole, type AudioData } from "../graph";
import {
  takePlayback,
  runAudio,
  finishAudio,
  pendingAudio,
  clamp,
  decode,
  key,
  loadAssets,
  peaks,
  round,
  saveAudio,
  soundData,
  speech,
  spoken,
  type Source,
  type Channel,
} from "./media";
import { sample } from "./samples";
import { toast } from "../../toast";

type Request = {
  id: string;
  name: string;
  brand: string;
  member: string;
  use: string;
  expires: string;
  status: string;
};
interface Bank {
  stars: string[];
  recent: string[];
  brand: string;
  dictionary: Record<string, string>;
  requests: Request[];
  logs: string[];
  custom: { name: string; base: string; note: string; speed: number; pitch: number }[];
}
const empty: Bank = { stars: [], recent: [], brand: "", dictionary: {}, requests: [], logs: [], custom: [] };
type Draft = NonNullable<AudioData["draft"]>;
type Mode = Draft["mode"];
const modes = [...soundRoles, "音色设计"] as const;
export function recentSoundMode(user: string): Mode {
  try {
    const last = localStorage.getItem("feiai.audio.mode." + user);
    return modes.find((mode) => mode === last) ?? "配音";
  } catch {
    return "配音";
  }
}
type Props = {
  canvasId: string;
  user: string;
  initial?: AudioData;
  media: Map<string, ResultView>;
  products: ProductView[];
  role?: SoundRole;
  duration?: number;
  close: () => void;
  save: (data: AudioData, asset: ResultView, source?: string) => void;
  productId?: string;
  hidden?: boolean;
  sources?: Source[];
  canvasSources?: Source[];
  picked?: Source;
  replace?: string;
  onDraft?: (draft: Draft) => void;
  example?: (items: Source[]) => void;
};
export function Range({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  change: (v: number) => void;
}) {
  return (
    <label className="fm-range">
      {label}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => change(+e.target.value)} />
      <small>
        {round(value)}
        {unit}
      </small>
    </label>
  );
}
export function AudioPanel({
  canvasId,
  user,
  initial: original,
  media,
  products,
  productId,
  role,
  duration,
  close,
  save,
  example,
  hidden,
  onDraft,
  sources,
  canvasSources,
  replace,
  picked,
}: Props) {
  const existing = !!original?.versions.length;
  const [first] = useState(() => original?.draft?.forms.find((f) => f.mode === original.draft?.mode));
  const initial = first ? { ...original!, ...first } : original;
  const [staged, stage] = useState<Source | undefined>(() =>
    picked && role
      ? {
          ...picked,
          sound: picked.sound ?? soundData(picked.asset, role, picked.name),
        }
      : undefined,
  );
  const [sourceTab, source] = useState(sources ? "画布素材" : "AI 创作");
  const [advanced, expand] = useState(false);
  const alive = useRef(true);
  const forms = useRef(new Map(original?.draft?.forms.map((f) => [f.mode, f])));
  const local = useRef(new Map<Mode, { asset?: ResultView; custom?: AudioBuffer; data: AudioData }>());
  const { data: library, save: storeBook } = useLibrary();
  const job = { user, canvas: canvasId, target: "audio" };
  const pending = pendingAudio(job);
  const [tone, setTone] = useState<"简洁直述" | "轻柔推荐" | "重点先行">("简洁直述");
  const [brandName, setBrandName] = useState("");
  const [brandLabel, labelBrand] = useState("");
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [method, setMethod] = useState("");
  const [script, writeScript] = useState("");
  const [shorter, shorten] = useState<string>();
  const tags = ["gender", "age", "language", "traits"] as const;
  const templates = (library?.clips ?? []).filter((t) => t.name.startsWith("口播 · "));
  const admin = library?.members.some((m) => m.id === library.me && m.role === "admin");
  const tones = ["简洁直述", "轻柔推荐", "重点先行"] as const;
  const store = "feiai.voices." + user;
  const [bank, setBank] = useState<Bank>(() => {
    try {
      return { ...empty, ...JSON.parse(localStorage.getItem(store) ?? "null"), ...library?.voicePrefs };
    } catch {
      return { ...empty, ...library?.voicePrefs };
    }
  });
  const [ch, setCh] = useState<Channel>();
  const [mode, setMode] = useState<SoundRole | "音色设计">(original?.draft?.mode ?? initial?.role ?? role ?? "配音");
  const [tab, setTab] = useState("全部"),
    [page, setPage] = useState("");
  const [voice, setVoice] = useState(initial?.voice || bank.brand),
    [language, lang] = useState(initial?.language || "Chinese");
  const [mood, setMood] = useState(initial?.mood || "自然"),
    [pitch, setPitch] = useState(initial?.pitch || 0);
  const musicLength = clamp(round(duration || 15), 0.5, 30);
  const [data, set] = useState<AudioData>(
    initial ?? {
      ...defaultData("audio"),
      role: role ?? "配音",
      length: role === "音效" ? 1.6 : role === "配乐" ? musicLength : 15,
      loop: role === "配乐",
    },
  );
  const [name, setName] = useState(first?.mode === "音色设计" ? first.name : ""),
    [desc, describe] = useState(initial?.description || ""),
    [style, choose] = useState(initial?.style || ((initial?.role ?? role) === "音效" ? "喷雾" : "轻盈"));
  const [asset, select] = useState<ResultView | undefined>(media.get(data.versions.at(-1) ?? ""));
  const [custom, importBuffer] = useState<AudioBuffer>(),
    [team, items] = useState<AssetView[]>([]);
  const [busy, work] = useState(""),
    [playing, play] = useState(""),
    [error, fail] = useState("");
  const [query, search] = useState(""),
    [product, pick] = useState(first?.product ?? productId ?? "");
  const [word, setWord] = useState(""),
    [say, setSay] = useState("");
  const [req, edit] = useState({
    brand: "夏日香氛",
    member: "项目成员",
    use: "商品配音",
    expires: new Date(Date.now() + 2592000000).toISOString().slice(0, 10),
  });
  const [consent, agree] = useState(false);
  const ctx = useRef<AudioContext | null>(null),
    src = useRef<AudioBufferSourceNode | null>(null),
    input = useRef<HTMLInputElement>(null);
  const applyChannel = (next: Channel) => {
    const voices = next.voices.filter((v) => next.managed?.[v]?.purpose !== "成片旁白");
    setCh({ ...next, voices });
    setVoice((v) => (v && (next.demo || voices.includes(v)) ? v : voices[0] || ""));
  };
  const refresh = useCallback(async () => {
    const r = await api<Channel>("/api/audio?canvas=" + canvasId);
    if (r.ok) applyChannel(r.data);
    else fail(r.error);
  }, [canvasId]);
  const audio = () => (ctx.current ??= new AudioContext());
  const stop = () => {
    src.current?.stop();
    src.current = null;
    play("");
  };
  useEffect(() => {
    alive.current = true;
    window.addEventListener("feiai:stop-preview", stop);
    api<Channel>("/api/audio?canvas=" + canvasId).then((r) => {
      if (!alive.current) return;
      if (!r.ok) {
        fail(r.error);
        return;
      }
      applyChannel(r.data);
    });
    return () => {
      alive.current = false;
      window.removeEventListener("feiai:stop-preview", stop);
      src.current?.stop();
      void ctx.current?.close();
      ctx.current = null;
    };
  }, []);
  const pendingAsset = useRef(initial?.versions.at(-1));
  useEffect(() => {
    const r = pendingAsset.current && media.get(pendingAsset.current);
    if (r) {
      select(r);
      pendingAsset.current = undefined;
    }
  }, [media]);
  const patch = (v: Partial<AudioData>) => set((d) => ({ ...d, ...v }));
  const prefsLoaded = useRef(!!library);
  useEffect(() => {
    if (prefsLoaded.current || !library) return;
    prefsLoaded.current = true;
    const prefs = library.voicePrefs;
    if (!prefs) return;
    setBank((previous) => ({ ...previous, ...prefs }));
    if (!existing && !first && prefs.brand && (!ch || ch.voices.includes(prefs.brand))) setVoice(prefs.brand);
  }, [library, ch, existing, first]);
  const remember = (part: Partial<Bank>) => {
    prefsLoaded.current = true;
    const b = { ...bank, ...part };
    setBank(b);
    try {
      localStorage.setItem(store, JSON.stringify(b));
    } catch {
      if (ch?.demo) toast.error("浏览器存储不可用，演示偏好仅在本次打开时有效");
    }
    if (!ch?.demo && (part.brand !== undefined || part.recent || part.dictionary || part.stars)) {
      const { brand, stars, recent, dictionary } = b;
      void storeBook({ type: "voicePrefs", prefs: { brand, stars, recent, dictionary } });
    }
  };
  const today = new Date().toLocaleDateString("sv-SE");
  const valid = (r: Request) =>
    r.status === "通过" && r.expires >= today && r.member === "项目成员" && r.brand === "夏日香氛";
  const voices = [
    ...(ch?.voices ?? []),
    ...(ch?.demo ? [...bank.custom.map((v) => v.name), ...bank.requests.filter(valid).map((r) => r.name)] : []),
  ];
  const voiceName = (v: string) => ch?.managed?.[v]?.name ?? (v.startsWith("managed:") ? "音色不可用" : v);
  const selected = ch?.managed?.[voice];
  const activeRoute = selected ? ch?.custom : ch;
  const designing = mode === "音色设计" && !ch?.demo;
  const profile = (name: string) => ch?.profiles?.find((p) => p.id === name);
  const filtered = voices.filter((v) => {
    const info = profile(v);
    const visible =
      tab === "全部" ||
      (tab === "我的" && (ch?.managed?.[v] || bank.custom.some((x) => x.name === v) || bank.brand === v)) ||
      (tab === "团队" && ((ch?.voices.includes(v) && !ch.managed?.[v]) || bank.requests.some((x) => x.name === v))) ||
      (tab === "收藏" && bank.stars.includes(v)) ||
      (tab === "最近" && bank.recent.includes(v));
    return (
      visible &&
      tags.every((k) => !filters[k] || info?.[k] === filters[k]) &&
      [
        voiceName(v),
        ch?.managed?.[v]?.brand,
        ...tags.map((k) => info?.[k]),
        bank.custom.find((x) => x.name === v)?.note,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    );
  });
  if (tab === "最近") filtered.sort((a, b) => bank.recent.indexOf(a) - bank.recent.indexOf(b));
  const base = (v: string) => bank.custom.find((a) => a.name === v)?.base ?? v;
  const isVoice = mode === "配音" || mode === "音色设计";
  const imported = !!(asset || custom);
  const spokenText = Object.entries(bank.dictionary).reduce((t, [a, b]) => t.split(a).join(b), data.text.trim());
  const cost = Math.ceil(Array.from(spokenText).length / 100) * (activeRoute?.price ?? 0);
  const expressive = ch?.expressive && !selected;
  const toneRate =
    ch?.demo && !imported && isVoice ? 2 ** (pitch / 12) * (mood === "舒缓" ? 0.9 : mood === "活泼" ? 1.1 : 1) : 1;
  const playbackRate = clamp(round(data.speed * toneRate), 0.5, 2);
  const baseSeconds = spokenText.replace(/\s/g, "").length / (language === "English" ? 13 : 4.3);
  const estimate = round(baseSeconds / playbackRate);
  const sampleVoice = (v: string) => Math.max(0, ch?.voices.indexOf(base(v)) ?? 0);
  const perform = async (label: string, run: () => Promise<void>) => {
    if (busy) return;
    stop();
    work(label);
    fail("");
    try {
      await run();
    } catch (e) {
      fail(e instanceof Error ? e.message : "操作失败");
    } finally {
      work("");
    }
  };
  const loadTeam = async (cursor?: string) => {
    const params = new URLSearchParams({ scope: "team", media: "audio" });
    if (cursor) params.set("cursor", cursor);
    const r = await api<{ items: AssetView[]; next: string | null }>("/api/assets?" + params);
    if (!r.ok) throw Error(r.error);
    items((old) => (cursor ? [...old, ...r.data.items] : r.data.items));
    setNextPage(r.data.next);
  };
  const preview = async (v?: string, item?: ResultView, take?: AudioData) => {
    const id = v || item?.id || "试听";
    if (playing === id) return stop();
    await perform("读取音频", async () => {
      const ac = audio();
      await ac.resume();
      let a = item ?? (!v ? asset : undefined);
      const route = v && ch?.managed?.[v] ? ch.custom : ch;
      if (v && ch && !ch.demo && route?.model) {
        if (
          !confirm("调用 " + route.model + " 生成一句试听，消耗 " + route.price + " 点，结果将保存至团队资产。继续？")
        )
          return;
        a = await speech(job, ch, v, "欢迎试听，这是一段商品介绍。", "Auto");
        const completed = pendingAudio(job);
        if (completed) finishAudio(job, completed.id);
      }
      let b = a ? await decode(a.url, ac) : v ? undefined : custom;
      if (!b) {
        if (!ch?.demo) throw Error("请先生成配音或导入音频");
        if (isVoice && !voices.includes(v || voice)) throw Error("请选择可用音色");
        b = await sample(
          ac,
          v || isVoice ? "配音" : data.role,
          sampleVoice(v || voice),
          style,
          data.length,
          v ? 0 : undefined,
        );
      }
      takePlayback();
      const n = ac.createBufferSource(),
        g = ac.createGain();
      const speed = take?.speed ?? (v || item ? 1 : playbackRate);
      n.buffer = b;
      n.playbackRate.value = speed;
      src.current = n;
      n.connect(g);
      g.connect(ac.destination);
      const t = ac.currentTime,
        start = take?.offset ?? (v || item ? 0 : data.offset),
        sourceLength = take?.length ?? (v || item ? b.duration : data.length),
        len = Math.min((b.duration - start) / speed, sourceLength),
        settings = take ?? (v || item ? undefined : data);
      if (len <= 0) throw Error("入点超出音轨，请重新选择");
      n.loop = !!settings?.loop;
      if (n.loop) {
        n.loopStart = start;
        n.loopEnd = Math.min(b.duration, start + len * speed);
      }
      const f = Math.min(settings?.fade ?? 0, len / 2),
        out = Math.min(settings?.fadeOut ?? settings?.fade ?? 0, len / 2),
        gain = settings?.gain ?? 1;
      g.gain.setValueAtTime(f ? 0 : gain, t);
      g.gain.linearRampToValueAtTime(gain, t + f);
      g.gain.setValueAtTime(gain, t + len - out);
      g.gain.linearRampToValueAtTime(0, t + len);
      n.onended = () => {
        if (src.current === n) stop();
      };
      n.start(t, start);
      n.stop(t + len);
      play(id);
    });
  };
  const create = () =>
    perform("处理中…", async () => {
      if (mode === "音色设计") {
        if (designing) {
          if (!ch?.custom || !name.trim() || !desc.trim()) throw Error("请填写音色名称与声音描述");
          if (!confirm("将描述发送至百炼创建音色，可能产生服务费用。确认使用原创描述且未模仿未经授权的真人？")) return;
          const form = new FormData();
          for (const [k, v] of Object.entries({
            canvas: canvasId,
            kind: "设计",
            model: ch.custom.model,
            endpoint: ch.custom.endpoint,
            name,
            prompt: desc,
            consent: "yes",
          }))
            form.set(k, v);
          const r = await apiForm("/api/voices", form);
          if (!r.ok) throw Error(r.error);
          switchMode("配音");
          setName("");
          describe("");
          go("真人音色授权");
          toast("音色设计已提交，生效后可在「我的」中选择");
          return;
        }
        if (!ch?.demo || !name.trim() || voices.includes(name.trim()) || !ch.voices.includes(voice))
          throw Error("请使用内置音色并填写不重复的名称");
        remember({
          custom: [{ name: name.trim(), note: desc, base: voice, speed: data.speed, pitch }, ...bank.custom],
        });
        switchMode("配音");
        setVoice(name.trim());
        setPage("音色库");
        setTab("我的");
        return;
      }
      let r = asset,
        b = custom;
      if (!r && !b) {
        if (
          isVoice &&
          (!spokenText || !voices.includes(voice) || bank.requests.some((r) => r.name === voice && r.use === "仅试听"))
        )
          throw Error("请填写口播并选择已授权的音色");
        if (ch?.demo) b = await sample(audio(), mode, sampleVoice(voice), style, data.length);
        else if (ch && activeRoute?.model && mode === "配音")
          r = await speech(job, ch, voice, spokenText, language, mode, undefined, undefined, {
            pitch: pitch || undefined,
            mood: expressive && (mood === "舒缓" || mood === "活泼") ? mood : undefined,
          });
        else if (ch && soundRoute) {
          const source = mode === "音效" ? data.referenceVideo : undefined;
          if (source && (!soundRoute.video || !videos.some((v) => v.asset.id === source)))
            throw Error("请重新选择参考视频或移除引用");
          if (
            source &&
            !confirm(
              "将视频开头最多 " +
                data.length +
                " 秒的无声画面发送给百炼生成音效，消耗 " +
                soundRoute.price +
                " 点。确认有权使用该素材？",
            )
          )
            return;
          r = await speech(
            job,
            ch,
            "",
            [style, desc.trim()].join(" · "),
            "Auto",
            mode,
            Math.max(minLength, data.length),
            undefined,
            { source },
          );
        } else throw Error("暂未配置此能力，可导入音频或使用团队资产");
      }
      if (!r && b) r = await saveAudio(b);
      if (!r) throw Error("保存失败");
      if (!alive.current) return;
      const buffer = b ?? (await decode(r.url, audio()));
      const d = round(Math.min(120, buffer.duration));
      const speed = playbackRate;
      if (data.offset >= buffer.duration) throw Error("入点超出音轨，请重新选择");
      const length = clamp(round(Math.min(imported ? data.length : 120, (d - data.offset) / speed)), 0.1, 120);
      if (!imported && isVoice)
        remember({
          recent: [voice, ...bank.recent.filter((x) => x !== voice)].slice(0, 10),
          logs: bank.requests.some((r) => r.name === voice) ? [today + " · 调用 " + voice, ...bank.logs] : bank.logs,
        });
      const versions = [...data.versions.filter((id) => id !== r.id), r.id].slice(-20);
      const history = (initial?.history ?? []).filter(
        (t) => versions.includes(t.id) && t.id !== r.id && t.id !== initial?.versions.at(-1),
      );
      if (initial?.versions.length && initial.versions.at(-1) !== r.id) {
        const { versions: old, history: _, peaks: wave, ...previous } = initial;
        history.push({ ...previous, id: old.at(-1)! });
      }
      if (!alive.current) return;
      const finished = pendingAudio(job);
      if (finished && !imported) finishAudio(job, finished.id);
      const result: AudioData = {
        ...data,
        draft: undefined,
        history,
        voice: isVoice ? voice : undefined,
        language,
        mood,
        pitch,
        style,
        description: desc,
        role: mode,
        speed,
        length,
        peaks: peaks(buffer),
        name: (data.name || (isVoice ? voiceName(voice) : desc.trim() || style) + " · " + mode).slice(0, 60),
        text: mode === "配音" ? data.text : "",
        versions,
      };
      if (sources) stage({ sound: result, asset: r, name: result.name });
      else save(result, r);
    });
  const demo = () =>
    perform("正在组装 15 秒样片…", async () => {
      if (!ch?.sample) throw Error("请先选择一条视频");
      const v = (await loadAssets("result=" + ch.sample))[0];
      if (!v) throw Error("示例视频不可用");
      const list: Source[] = [{ asset: v, name: "商品展示" }];
      for (const [i, role] of soundRoles.entries()) {
        const b = await sample(audio(), role, 0, i === 1 ? "轻盈" : "喷雾", i === 2 ? 1.6 : 15);
        const asset = await saveAudio(b),
          name = ["玫瑰与雪松 · 旁白", "午后微光 · 配乐", "香水喷雾 · 音效"][i]!;
        list.push({
          name,
          asset,
          sound: {
            ...soundData(asset, role, name),
            gain: [1, 0.32, 0.55][i]!,
            text: i ? "" : spoken.join("\n"),
            peaks: peaks(b),
            loop: i === 1,
          },
        });
      }
      if (alive.current) example?.(list);
    });
  const draft = (template?: string) => {
    const item = products.find((p) => p.id === product);
    if (!item) return fail("请先选择商品");
    const points = [...new Set(item.sellingPoints.map((t) => t.trim()).filter(Boolean))];
    const fill =
      template ??
      (tone === "轻柔推荐"
        ? "一起看看{商品}。\n{卖点}"
        : tone === "重点先行"
          ? "{卖点}\n这就是{商品}。"
          : "{商品}。\n{卖点}");
    const text = fill
      .replaceAll("{商品}", () => item.name)
      .replaceAll("{卖点}", () => points.map((t) => (/[。！？!?]$/.test(t) ? t : t + "。")).join("\n"))
      .trim();
    if (text.length > 600) return fail("口播超过 600 字，请先精简卖点或模板，原文已保留");
    patch({ text });
    shorten(undefined);
    go("");
  };
  const go = (p: string) => {
    stop();
    fail("");
    setPage(p);
    if (p !== "口播方法") shorten(undefined);
  };
  const max = custom?.duration ?? (asset?.durationMs ?? 0) / 1000;
  const soundRoute = mode === "配乐" || mode === "音效" ? ch?.sounds?.[mode] : undefined;
  const videos = (canvasSources ?? sources ?? []).filter(
    ({ asset: v }) => v.type === "video" && v.durationMs && v.durationMs <= 120000,
  );
  const minLength = soundRoute?.minSeconds ?? 0.5;
  const price = activeRoute?.model && mode === "配音" && !imported;
  const useVoice = (v: string) => {
    const preset = bank.custom.find((x) => x.name === v);
    setVoice(v);
    setPitch(preset?.pitch ?? 0);
    patch({ speed: preset?.speed ?? 1 });
    go("");
  };
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    stop();
    fail("");
    shorten(undefined);
    local.current.set(mode, { asset, custom, data });
    const old = forms.current.get(next),
      cached = local.current.get(next);
    const kind = next === "音色设计" ? "配音" : next;
    setMode(next);
    set(
      cached?.data ??
        (old
          ? { ...old, versions: [] }
          : {
              ...defaultData("audio"),
              role: kind,
              length: kind === "配乐" ? musicLength : kind === "音效" ? 1.6 : 15,
              loop: kind === "配乐",
            }),
    );
    setName(next === "音色设计" ? (old?.name ?? "") : "");
    describe(old?.description ?? "");
    setVoice(old?.voice || bank.brand || ch?.voices[0] || "");
    lang(old?.language ?? "Chinese");
    setMood(old?.mood ?? "自然");
    setPitch(old?.pitch ?? 0);
    choose(old?.style ?? (next === "音效" ? "喷雾" : "轻盈"));
    select(cached?.asset);
    importBuffer(cached?.custom);
    expand(false);
    try {
      localStorage.setItem("feiai.audio.mode." + user, next);
    } catch {
      /* 偏好仅在本次使用 */
    }
  };
  useEffect(() => {
    if (!onDraft || existing || imported || hidden) return;
    const { versions, history, draft, peaks, ...values } = data;
    const entry = {
      ...values,
      mode,
      voice,
      language,
      mood,
      pitch,
      style,
      description: desc,
      product: product || undefined,
      name: mode === "音色设计" ? name : "",
    };
    if (data.text.trim() || desc.trim() || entry.name.trim() || data.referenceVideo) forms.current.set(mode, entry);
    else forms.current.delete(mode);
    const next = { mode, forms: [...forms.current.values()] };
    if (JSON.stringify(next) !== JSON.stringify(original?.draft)) onDraft(next);
  }, [mode, data, voice, language, mood, pitch, style, desc, product, name, hidden, imported]);
  useEffect(() => {
    if (!existing || hidden || !original) return;
    const { gain, fade, fadeOut, speed, offset, length, loop } = original;
    patch({ gain, fade, fadeOut, speed, offset, length, loop });
  }, [hidden]);
  const back = () => {
    if (busy) return;
    stop();
    if (staged) stage(undefined);
    else if (page) go(page === "真人音色授权" ? "音色库" : "");
    else if (advanced) expand(false);
    else close();
  };
  useEffect(() => {
    if (hidden) return;
    const keydown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"]')) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      back();
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  });
  const sourceList = sources && !page && sourceTab !== "AI 创作" && !staged;
  const teamPage = page === "团队音频" || (sourceList && sourceTab === "团队音频");
  const tabs = sources && !page && !staged && (
    <nav>
      {["画布素材", "团队音频", "AI 创作"].map((t) => (
        <button
          key={t}
          aria-pressed={sourceTab === t}
          onClick={() => {
            stop();
            fail("");
            source(t);
            if (t === "团队音频") void perform("加载中", () => loadTeam());
          }}
        >
          {t}
        </button>
      ))}
    </nav>
  );
  const chooseSource = (s: Source) => {
    stop();
    if (!role) return;
    const sound = s.sound ?? soundData(s.asset, role, s.name);
    stage({ ...s, sound });
  };
  const matches = sources?.filter((s) => s.asset.type === "audio" && (!s.sound || s.sound.role === role));
  const header = page || (sources ? (replace ? "更换" : "添加") + role : existing ? "编辑" + mode : "音频创作");
  const productPicker = products.length > 0 && (
    <select aria-label="口播商品" value={product} onChange={(e) => pick(e.target.value)}>
      <option value="">引用商品</option>
      {products.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
  const picker = (
    <input
      hidden
      type="file"
      ref={input}
      accept="audio/*,video/webm,video/mp4"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        void perform("读取音轨", async () => {
          if (file.size > 60 * 1024 * 1024) throw Error("请选择 60 MB 内的素材");
          const b = await audio()
            .decodeAudioData(await file.arrayBuffer())
            .catch(() => {
              throw Error("未找到可解码音轨");
            });
          if (b.duration > 120 || b.duration < 0.1) throw Error("支持 0.1 到 120 秒的音轨");
          if (!alive.current) return;
          if (role) {
            const asset = await saveAudio(b);
            if (alive.current)
              chooseSource({
                asset,
                name: file.name.slice(0, 60),
                sound: { ...soundData(asset, role, file.name), peaks: peaks(b) },
              });
            return;
          }
          importBuffer(b);
          select(undefined);
          if (mode === "音色设计") setMode("配音");
          patch({ name: file.name.slice(0, 60), text: "", offset: 0, length: round(b.duration) });
        });
      }}
    />
  );
  return (
    <aside
      hidden={hidden}
      className={"fm fm-panel fm-audio glass-sm" + (sources ? " fm-embedded" : "")}
      aria-label="音频创作"
    >
      {picker}
      <header>
        {page || sources ? (
          <button aria-label="上一级" onClick={back}>
            <ArrowLeft />
          </button>
        ) : existing ? (
          <AudioLines />
        ) : null}
        {!page && !existing && !sources ? (
          <nav>
            {modes.map((m) => (
              <button key={m} disabled={!!busy} aria-pressed={mode === m} onClick={() => switchMode(m)}>
                {m === "音色设计" ? m : "AI " + m}
              </button>
            ))}
          </nav>
        ) : (
          <strong>{page === "真人音色授权" && !ch?.demo ? "我的音色与授权" : header}</strong>
        )}
        <i />
        {!!duration && sources && <small>{round(duration)} 秒</small>}
        {!page && !sources && !designing && (
          <>
            {existing && (
              <button disabled={!!busy} onClick={() => go("历史版本")}>
                历史版本
              </button>
            )}
            <button aria-label="本地导入" disabled={!!busy} onClick={() => input.current?.click()}>
              <Upload />
            </button>
            <button
              disabled={!!busy}
              aria-label="团队音频"
              onClick={() => {
                go("团队音频");
                void perform("加载中", () => loadTeam());
              }}
            >
              <AudioLines />
            </button>
          </>
        )}
        <button aria-label="关闭音频创作" onClick={close} disabled={!!busy}>
          <X />
        </button>
      </header>
      <div className="fm-scroll" inert={!!busy}>
        {tabs}
        {staged?.sound && (
          <div className="fm-check">
            <div className="fm-row">
              <button aria-label="试听待用音频" onClick={() => preview(undefined, staged.asset, staged.sound)}>
                {playing ? <Pause /> : <Play />}
              </button>
              {staged.sound.peaks?.length ? (
                <div className="fm-bars">
                  {staged.sound.peaks.map((v, i) => (
                    <b key={i} style={{ height: Math.max(4, v * 100) + "%" }} />
                  ))}
                </div>
              ) : (
                <i />
              )}
              <small>{round(staged.sound.length)}s</small>
            </div>
            <strong>{staged.name}</strong>
            <small>
              {replace ? "仅替换选中的" + role + "片段" : "确认后加入当前成片"}，保留原素材。
              {role === "配乐" && !!duration ? "自动匹配画面时长。" : ""}
            </small>
            <div className="fm-row">
              <button onClick={back}>
                <ArrowLeft />
                返回调整
              </button>
              <i />
              <button
                className="fm-main"
                onClick={() => {
                  stop();
                  save(staged.sound!, staged.asset, staged.node);
                }}
              >
                <Check />
                {replace ? "确认替换" : "确认使用"}
              </button>
            </div>
          </div>
        )}
        {sourceList && sourceTab === "画布素材" && (
          <>
            {!matches?.length && <small>当前画布暂无可用{role}</small>}
            {matches?.map((s) => (
              <div className="fm-row" key={s.node}>
                <button onClick={() => chooseSource(s)}>
                  <span>{s.name}</span>
                </button>
                <i />
                <button aria-label={"试听" + s.name} onClick={() => preview(undefined, s.asset, s.sound)}>
                  {playing === s.asset.id ? <Pause /> : <Play />}
                </button>
                <button aria-label={"选用" + s.name} onClick={() => chooseSource(s)}>
                  <Plus />
                </button>
              </div>
            ))}
          </>
        )}
        {!page && !sourceList && !staged && (
          <>
            {pending && !busy && (
              <section>
                <small>上次{pending.role}任务尚未取回</small>
                <div className="fm-row">
                  <button
                    onClick={() =>
                      void perform("恢复中", async () => {
                        const task = await runAudio(job);
                        const result = task.results[0];
                        if (!result || !task.soundRole) throw Error("未找到音频");
                        if (pending.role === "字幕") throw Error("请在成片中恢复字幕");
                        const role = pending.role;
                        setMode(role);
                        patch({
                          ...soundData(result, role, "恢复的" + role),
                          versions: data.versions,
                          text: role === "配音" ? (task.userPrompt ?? "") : "",
                        });
                        select(result);
                        importBuffer(undefined);
                        finishAudio(job, task.id);
                      })
                    }
                  >
                    恢复任务 · 不重复扣点
                  </button>
                  <button
                    onClick={() => {
                      if (confirm("解除关联不会取消任务，仍可能扣点。确认已检查任务记录？")) {
                        finishAudio(job, pending.id);
                        patch({});
                      }
                    }}
                  >
                    解除关联
                  </button>
                </div>
              </section>
            )}

            {ch?.demo && ch.sample && example && !existing && (
              <button className="fm-example" onClick={demo} disabled={!!busy}>
                夏日香氛 · 15 秒示例
                <i />
                <Plus />
                插入示例
              </button>
            )}
            {imported ? (
              <>
                <strong>{data.name || "已选音频"}</strong>
                <Range
                  label="入点"
                  value={data.offset}
                  min={0}
                  max={Math.max(0, max - 0.1 * data.speed)}
                  step={0.05}
                  unit="s"
                  change={(offset) =>
                    patch({ offset, length: clamp(round((max - offset) / data.speed), 0.1, data.length) })
                  }
                />
                <Range
                  label="截取时长"
                  value={data.length}
                  min={0.1}
                  max={Math.min(120, (max - data.offset) / data.speed)}
                  step={0.05}
                  unit="s"
                  change={(length) => patch({ length })}
                />
                <button
                  onClick={() => {
                    select(undefined);
                    importBuffer(undefined);
                    patch({
                      offset: 0,
                      name: "",
                      length: mode === "音效" ? 1.6 : mode === "配乐" ? musicLength : 15,
                      speed: 1,
                    });
                  }}
                >
                  更换为{mode}创作
                </button>
              </>
            ) : (
              <>
                {mode === "配音" ? (
                  <>
                    <div className="fm-row">
                      <small>按行分句 · 预计 {estimate} 秒</small>
                      <i />
                      {productPicker}
                      {product && <button onClick={() => draft()}>卖点起草</button>}
                    </div>
                    {advanced && (
                      <div className="fm-row">
                        <button
                          onClick={() => {
                            writeScript(anonymize(data.text, products));
                            go("口播方法");
                          }}
                        >
                          口播方法 ›
                        </button>
                        <i />
                        <button onClick={() => go("品牌声音")}>品牌声音 · {brandLabel || tone} ›</button>
                      </div>
                    )}
                    <textarea
                      aria-label="口播文案"
                      rows={3}
                      placeholder="输入口播文案，换行分句…"
                      maxLength={600}
                      value={data.text}
                      onChange={(e) => {
                        shorten(undefined);
                        patch({ text: e.target.value });
                      }}
                    />
                    {(advanced || !!duration) && (
                      <div className="fm-row">
                        <i />
                        <button
                          onClick={() => {
                            const lines = data.text
                              .split(/\n+/)
                              .map((x) => x.trim())
                              .filter(Boolean);
                            const compact = [...new Set(lines)]
                              .map(
                                (t) =>
                                  t.replace(
                                    /^(大家好[，,！!]|接下来[，,]|那么[，,]|我们一起来看看|今天给大家介绍的是)/u,
                                    "",
                                  ) || t,
                              )
                              .join("\n");
                            if (!compact || compact === data.text)
                              return fail("没有可安全省略的重复句或开场语，请手动调整");
                            fail("");
                            shorten(compact);
                          }}
                        >
                          精简
                        </button>
                        <button
                          onClick={() => {
                            const rate = baseSeconds / (duration || 15);
                            patch({ speed: clamp(Math.ceil((rate / toneRate) * 100) / 100, 0.5, 2) });
                            fail(rate > Math.min(2, 2 * toneRate) ? "仍超出画面，请精简文案，保留关键说明" : "");
                          }}
                        >
                          匹配 {duration || 15}s
                        </button>
                      </div>
                    )}
                    {shorter && (
                      <section>
                        <strong>精简预览</strong>
                        <p className="whitespace-pre-wrap">{shorter}</p>
                        <div className="fm-row">
                          <button onClick={() => shorten(undefined)}>取消</button>
                          <button
                            onClick={() => {
                              patch({ text: shorter });
                              shorten(undefined);
                            }}
                          >
                            采用精简稿
                          </button>
                        </div>
                      </section>
                    )}
                  </>
                ) : (
                  <>
                    <strong>{mode === "音色设计" ? "描述音色" : "声音描述"}</strong>
                    <textarea
                      rows={3}
                      value={desc}
                      maxLength={300}
                      onChange={(e) => describe(e.target.value)}
                      placeholder="描述希望的声音特点和使用场景"
                    />
                  </>
                )}
                {designing ? (
                  <>
                    <input
                      placeholder="音色名称"
                      value={name}
                      maxLength={28}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <button onClick={() => go("真人音色授权")}>
                      <ShieldCheck />
                      我的音色与真人授权
                    </button>
                  </>
                ) : isVoice ? (
                  <>
                    <div className="fm-row fm-voice">
                      <button onClick={() => go("音色库")}>{voiceName(voice) || "选择音色"} ›</button>
                      <i />
                      <select value={language} onChange={(e) => lang(e.target.value)}>
                        <option value="Chinese">中文</option>
                        <option value="English">英语</option>
                        <option value="Auto">自动</option>
                      </select>
                      {(ch?.demo || expressive) && (
                        <select aria-label="配音情绪" value={mood} onChange={(e) => setMood(e.target.value)}>
                          {["自然", "舒缓", "活泼"].map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      )}
                    </div>
                    {advanced && <Range label="音高" value={pitch} min={-5} max={5} change={setPitch} unit=" st" />}
                    {mode === "音色设计" && (
                      <>
                        <input
                          placeholder="音色名称"
                          value={name}
                          maxLength={28}
                          onChange={(e) => setName(e.target.value)}
                        />
                        <button onClick={() => go("真人音色授权")}>
                          <ShieldCheck />
                          真人音色授权
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <label>
                      风格
                      <select value={style} onChange={(e) => choose(e.target.value)}>
                        {(mode === "配乐" ? ["轻盈", "舒缓", "律动"] : ["喷雾", "转场", "轻铃"]).map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                    {mode === "音效" &&
                      (((ch?.demo || soundRoute?.video) && videos.length > 0) || data.referenceVideo) && (
                        <>
                          <label>
                            参考画面
                            <select
                              value={data.referenceVideo ?? ""}
                              onChange={(e) => patch({ referenceVideo: e.target.value || undefined })}
                            >
                              <option value="">仅用描述</option>
                              {data.referenceVideo && !videos.some((v) => v.asset.id === data.referenceVideo) && (
                                <option disabled value={data.referenceVideo}>
                                  视频已失效，请重新选择
                                </option>
                              )}
                              {videos.map(({ asset: v, name, node }, i) => (
                                <option key={node ?? v.id} value={v.id}>
                                  {name || "画布视频 " + (i + 1)} · {round(v.durationMs! / 1000)} 秒
                                </option>
                              ))}
                            </select>
                          </label>
                          {data.referenceVideo && (
                            <small>
                              {ch?.demo
                                ? "演示仅预览引用，音效使用预置样例"
                                : "取开头最多 " + data.length + " 秒画面，移除原声后发送 · 原文件不超过 24 MB"}
                            </small>
                          )}
                        </>
                      )}
                    <Range
                      label="时长"
                      min={minLength}
                      max={mode === "配乐" ? 30 : 6}
                      value={Math.max(minLength, data.length)}
                      step={0.1}
                      change={(length) => patch({ length })}
                      unit="s"
                    />
                  </>
                )}
              </>
            )}
            {advanced && !designing && (
              <>
                <Range
                  label="语速 / 变速"
                  min={0.5}
                  max={2}
                  step={0.01}
                  value={data.speed}
                  change={(speed) =>
                    patch(
                      imported
                        ? { speed, length: clamp(round((data.length * data.speed) / speed), 0.1, 120) }
                        : { speed },
                    )
                  }
                  unit="×"
                />
                <Range
                  label="音量"
                  min={0}
                  max={150}
                  value={data.gain * 100}
                  change={(v) => patch({ gain: v / 100 })}
                  unit="%"
                />
                <Range
                  label="淡入淡出"
                  min={0}
                  max={5}
                  step={0.1}
                  value={data.fade}
                  change={(fade) => patch({ fade, fadeOut: fade })}
                  unit="s"
                />
                <label>
                  循环
                  <input type="checkbox" checked={data.loop} onChange={(e) => patch({ loop: e.target.checked })} />
                </label>
              </>
            )}
            {mode === "配乐" && !!duration && <small>加入成片后自动匹配画面，保留完整音源。</small>}
            {mode === "配音" && !imported && selected?.brand && (
              <small>
                {selected.brand} · {selected.purpose} · 授权至 {new Date(selected.expires).toLocaleDateString()}
              </small>
            )}
            <small>
              {imported
                ? "本机处理 · 保存后团队可见"
                : !ch?.demo && mode === "音色设计"
                  ? ch?.custom
                    ? ch.custom.model + " · 描述音色、语气和节奏，生效后可试听或配音。"
                    : "请管理员在「模型渠道 → 音频模型」启用定制音色。"
                  : ch?.demo
                    ? "演示使用预置音频与本地合成音，不调用模型。"
                    : soundRoute
                      ? soundRoute.model +
                        " · 每次 " +
                        soundRoute.price +
                        " 点" +
                        (soundRoute.minSeconds ? " · 至少 10 秒，以实际生成时长为准" : "")
                      : price && mode === "配音"
                        ? activeRoute!.model +
                          " · 每 100 字 " +
                          activeRoute!.price +
                          " 点" +
                          (pitch ? " · 独立调音高" : "")
                        : "当前服务未配置，可导入音频或选择团队资产。请管理员在「模型渠道 → 音频模型」配置。"}
            </small>
          </>
        )}

        {page === "口播方法" && (
          <>
            <small>从当前商品带入名称与卖点。只保存写法，保存前请核对并移除品牌、具体参数和私人内容。</small>
            {tones.map((t) => (
              <button
                key={t}
                aria-pressed={tone === t}
                onClick={() => {
                  setTone(t);
                  labelBrand("");
                  writeScript(
                    t === "轻柔推荐"
                      ? "一起看看{商品}。\n{卖点}"
                      : t === "重点先行"
                        ? "{卖点}\n这就是{商品}。"
                        : "{商品}。\n{卖点}",
                  );
                }}
              >
                {t}
              </button>
            ))}
            {templates.map((t) => (
              <button
                key={t.prompt}
                onClick={() => {
                  writeScript(t.prompt);
                  setMethod(t.name.slice(5));
                }}
              >
                <span>{t.name}</span>
              </button>
            ))}
            <textarea
              aria-label="口播模板"
              rows={5}
              maxLength={600}
              value={script}
              onChange={(e) => writeScript(e.target.value)}
              placeholder="使用 {商品} 和 {卖点} 插入当次商品资料"
            />
            <div className="fm-row">
              {productPicker}
              <i />
              {products.length ? (
                <button className="fm-main" disabled={!script.trim() || !product} onClick={() => draft(script)}>
                  使用当前商品起草
                </button>
              ) : (
                <small>商品库暂无商品，仍可保存口播方法</small>
              )}
            </div>
            <input placeholder="给方法取名" value={method} maxLength={70} onChange={(e) => setMethod(e.target.value)} />
            <button
              disabled={!method.trim() || !script.trim()}
              onClick={async () => {
                if (!script.includes("{商品}") && !script.includes("{卖点}"))
                  return fail("请保留 {商品} 或 {卖点} 占位符");
                const prompt = anonymize(script, products);
                if (
                  await storeBook(
                    { type: "clip", clip: { name: "口播 · " + method.trim(), prompt } },
                    "已保存至技能库的提示词",
                  )
                )
                  setMethod("");
              }}
            >
              保存到技能库 · 提示词
            </button>
          </>
        )}
        {page === "品牌声音" && (
          <>
            <strong>本次口播语气</strong>
            <nav>
              {tones.map((t) => (
                <button
                  key={t}
                  aria-pressed={t === tone}
                  onClick={() => {
                    setTone(t);
                    labelBrand("");
                  }}
                >
                  {t}
                </button>
              ))}
            </nav>
            <small>用于卖点起草。选择品牌会带入团队预设的音色与语气，保留现有文案。</small>
            {library?.brandVoices?.map((p) => (
              <div key={p.owner + p.name} className="fm-row">
                <button
                  disabled={!voices.includes(p.voice)}
                  onClick={() => {
                    setTone(p.tone);
                    labelBrand(p.name);
                    useVoice(p.voice);
                  }}
                >
                  <span>
                    {p.name}
                    <small>
                      {p.voice} · {p.tone}
                      {!voices.includes(p.voice) ? " · 当前渠道不可用" : ""}
                    </small>
                  </span>
                </button>
                <i />
                {p.owner === user && (
                  <button
                    aria-label="删除品牌声音"
                    onClick={() => void storeBook({ type: "brandVoice", preset: p, remove: true })}
                  >
                    <X />
                  </button>
                )}
              </div>
            ))}
            {admin && (
              <>
                <strong>团队预设</strong>
                <input
                  placeholder="品牌名"
                  value={brandName}
                  maxLength={80}
                  onChange={(e) => setBrandName(e.target.value)}
                />
                <small>当前音色 {voiceName(voice) || "未选择"} · 仅可保存已配置的内置音色</small>
                <button
                  disabled={!brandName.trim() || !!selected || !ch?.voices.includes(voice)}
                  onClick={async () => {
                    if (
                      await storeBook(
                        { type: "brandVoice", preset: { name: brandName, voice, tone } },
                        "已保存团队品牌声音",
                      )
                    )
                      setBrandName("");
                  }}
                >
                  保存品牌声音
                </button>
              </>
            )}
          </>
        )}
        {page === "音色库" && (
          <>
            <nav>
              {["全部", "我的", "团队", "收藏", "最近"].map((t) => (
                <button aria-pressed={tab === t} onClick={() => setTab(t)} key={t}>
                  {t}
                </button>
              ))}
            </nav>
            <input placeholder="搜索音色或特点" value={query} onChange={(e) => search(e.target.value)} />
            {ch?.profiles?.length ? (
              <div className="fm-tags">
                {tags.map((k, index) => {
                  const values = [...new Set(ch.profiles?.flatMap((p) => (p[k] ? [p[k]] : [])))];
                  const label = ["性别", "年龄", "语言", "特点"][index];
                  return values.length ? (
                    <select
                      key={k}
                      aria-label={label}
                      value={filters[k] || ""}
                      onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}
                    >
                      <option value="">{label}</option>
                      {values.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  ) : null;
                })}
              </div>
            ) : null}
            {!filtered.length && <small>暂无匹配音色</small>}
            {filtered.map((v) => (
              <div className="fm-row" key={v}>
                <button onClick={() => useVoice(v)}>
                  <span>
                    <b>{voiceName(v)}</b>
                    {ch?.managed?.[v] && (
                      <small>
                        {ch.managed[v]!.brand || "我的设计"} · {ch.managed[v]!.purpose}
                      </small>
                    )}
                    {v === bank.brand && " · 默认"}
                    <small>
                      {tags
                        .map((k) => profile(v)?.[k])
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </button>
                <i />
                {(ch?.demo || ch?.model || ch?.managed?.[v]) && (
                  <button aria-label="试听音色" onClick={() => preview(v)}>
                    {playing === v ? <Pause /> : <Play />}
                  </button>
                )}
                <button
                  aria-label="收藏音色"
                  aria-pressed={bank.stars.includes(v)}
                  onClick={() =>
                    remember({ stars: bank.stars.includes(v) ? bank.stars.filter((x) => x !== v) : [v, ...bank.stars] })
                  }
                >
                  <Heart />
                </button>
                <button
                  aria-label="设为默认音色"
                  aria-pressed={bank.brand === v}
                  onClick={() => remember({ brand: v })}
                >
                  <Star />
                </button>
              </div>
            ))}
            <small>{ch?.demo ? "演示偏好仅保存在本机" : "偏好与读音词典随账号保存，正式试听将先确认费用"}</small>
            <button onClick={() => go("真人音色授权")}>
              <ShieldCheck />
              真人音色授权
            </button>
            <button onClick={() => go("读音词典")}>读音词典</button>
          </>
        )}
        {page === "读音词典" && (
          <>
            <input maxLength={60} placeholder="品牌或型号" value={word} onChange={(e) => setWord(e.target.value)} />
            <input maxLength={100} placeholder="发音替换" value={say} onChange={(e) => setSay(e.target.value)} />
            <button
              disabled={!word.trim() || !say.trim()}
              onClick={() => {
                remember({ dictionary: { ...bank.dictionary, [word.trim()]: say.trim() } });
                setWord("");
                setSay("");
              }}
            >
              添加读音
            </button>
            {Object.entries(bank.dictionary).map(([w, v]) => (
              <div className="fm-row" key={w}>
                {w} · {v}
                <i />
                <button
                  onClick={() => {
                    const dictionary = { ...bank.dictionary };
                    delete dictionary[w];
                    remember({ dictionary });
                  }}
                >
                  <X />
                </button>
              </div>
            ))}
          </>
        )}
        {page === "真人音色授权" &&
          (ch?.demo ? (
            <>
              <small>本机模拟授权 · 不接收真人录音，不创建真实音色</small>
              {(["brand", "member", "use"] as const).map((k, i) => (
                <label key={k}>
                  {["品牌", "成员", "用途"][i]}
                  <select value={req[k]} onChange={(e) => edit({ ...req, [k]: e.target.value })}>
                    {[
                      ["夏日香氛", "护理系列"],
                      ["项目成员", "仅管理员"],
                      ["商品配音", "仅试听"],
                    ][i]!.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              ))}
              <label>
                有效期至
                <input
                  type="date"
                  min={today}
                  value={req.expires}
                  onChange={(e) => edit({ ...req, expires: e.target.value })}
                />
              </label>
              <label>
                附上示例录音和授权证明
                <input type="checkbox" checked={consent} onChange={(e) => agree(e.target.checked)} />
              </label>
              <button
                disabled={!consent || req.expires < today}
                onClick={() => {
                  const name = "授权示例 " + (bank.requests.length + 1);
                  remember({
                    requests: [{ ...req, id: key(), name, status: "待审核" }, ...bank.requests],
                    logs: [today + " · 提交 " + name, ...bank.logs],
                  });
                  agree(false);
                }}
              >
                提交模拟申请
              </button>
              <strong>管理员审核 · 模拟</strong>
              {bank.requests.map((r) => (
                <section key={r.id}>
                  <b>
                    {r.name} · {r.expires < today ? "已到期" : r.status}
                  </b>
                  <small>{[r.brand, r.member, r.use, r.expires].join(" · ")}</small>
                  {r.expires >= today &&
                    (r.status === "待审核" ? ["通过", "驳回"] : r.status === "通过" ? ["撤回授权", "停用"] : []).map(
                      (status) => (
                        <button
                          key={status}
                          onClick={() => {
                            stop();
                            remember({
                              requests: bank.requests.map((x) => (x === r ? { ...r, status } : x)),
                              logs: [today + " · " + r.name + " " + status, ...bank.logs],
                              brand: r.name === bank.brand ? "" : bank.brand,
                            });
                            if (voice === r.name) setVoice(ch.voices[0]!);
                          }}
                        >
                          {status}
                        </button>
                      ),
                    )}
                </section>
              ))}
              {bank.logs.map((x, i) => (
                <small key={i}>{x}</small>
              ))}
            </>
          ) : (
            <VoiceGrants canvas={canvasId} channel={ch?.custom} onRefresh={refresh} />
          ))}
        {(teamPage || page === "历史版本") && (
          <>
            {(teamPage ? team : [...data.versions].reverse().flatMap((id) => media.get(id) ?? [])).map((v, i) => (
              <div className="fm-row" key={v.id}>
                <button
                  onClick={() => {
                    if (sources)
                      return chooseSource({
                        asset: v,
                        name: team[i]?.userPrompt?.slice(0, 60) || team[i]?.model || "团队音频",
                      });
                    select(v);
                    importBuffer(undefined);
                    if (mode === "音色设计") setMode("配音");
                    const prior =
                      page === "历史版本"
                        ? v.id === initial?.versions.at(-1)
                          ? initial
                          : data.history?.find((t) => t.id === v.id)
                        : undefined;
                    if (prior) {
                      patch(prior);
                      setMode(prior.role);
                      setVoice(prior.voice || ch?.voices[0] || "");
                      lang(prior.language || "Chinese");
                      setMood(prior.mood || "自然");
                      setPitch(prior.pitch || 0);
                      choose(prior.style || "轻盈");
                      describe(prior.description || "");
                    } else
                      patch({
                        text: "",
                        name: teamPage ? "团队音频" : data.name,
                        offset: 0,
                        length: clamp((v.durationMs ?? 5000) / 1000, 0.1, 120),
                      });
                    go("");
                  }}
                >
                  <span>
                    {teamPage
                      ? team[i]?.userName + " · " + (team[i]?.userPrompt || team[i]?.model)
                      : i
                        ? "历史版本 " + i
                        : "当前版本"}
                  </span>{" "}
                  · {round((v.durationMs || 0) / 1000)}s
                </button>
                <i />
                <button onClick={() => preview(undefined, v)}>{playing === v.id ? <Pause /> : <Play />}</button>
              </div>
            ))}
            {teamPage && nextPage && (
              <button disabled={!!busy} onClick={() => void perform("加载中", () => loadTeam(nextPage))}>
                加载更多音频
              </button>
            )}
            {teamPage && !team.length && !busy && <small>暂无团队音频</small>}
          </>
        )}
        {sourceList && (
          <button onClick={() => input.current?.click()}>
            <Upload />
            导入本地音频到资产中心
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {!page && !sourceList && !staged && (
        <footer>
          {!designing && (
            <button aria-label="更多参数" aria-pressed={advanced} onClick={() => expand(!advanced)}>
              <SlidersHorizontal />
            </button>
          )}
          {!sources && (ch?.demo || imported) && (
            <button disabled={!!busy} onClick={() => preview()}>
              {playing ? <Pause /> : <Play />}试听
            </button>
          )}
          <i />
          <button
            className="fm-main"
            disabled={
              !!busy ||
              (!!pending && !imported) ||
              (!imported &&
                !ch?.demo &&
                !soundRoute &&
                !(designing && ch?.custom) &&
                !(activeRoute?.model && mode === "配音"))
            }
            onClick={create}
          >
            <Check />
            {busy ||
              (mode === "音色设计"
                ? designing
                  ? "创建音色"
                  : "保存音色"
                : soundRoute && !imported
                  ? "生成" + mode + " · " + soundRoute.price + " 点"
                  : price
                    ? "生成配音 · " + cost + " 点"
                    : existing
                      ? "保存新版本"
                      : sources
                        ? "生成试听"
                        : imported
                          ? "使用素材"
                          : "生成" + mode)}
          </button>
        </footer>
      )}
    </aside>
  );
}
