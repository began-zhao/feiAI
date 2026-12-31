"use client";
import { VoiceGrants } from "../voice-grants";
import { useState } from "react";
import { AudioLines, ChevronRight } from "lucide-react";
import { api } from "@/lib/client";
import { SlideDrawer, btnPrimary, btnSecondary, inputCls } from "../ui";
import { toast } from "../toast";
import type { ChannelRow } from "./channels";

const roles = ["配音", "配乐", "音效", "字幕", "定制音色"] as const;
type Role = (typeof roles)[number];
type FilmStats = { online: number; queued: number; running: number; failed: number };
type Route = {
  role: Role;
  channelId: string | null;
  protocol: string;
  model: string;
  voices: string[];
  price: number;
  enabled: boolean;
};
export function AudioSettings({ channels }: { channels: ChannelRow[] }) {
  const [open, show] = useState(false),
    [busy, setBusy] = useState(false);
  const [routes, set] = useState<Route[]>([]),
    [role, pick] = useState<Role>("配音");
  const [models, remember] = useState<Record<string, string>>({});
  const [dirty, mark] = useState<Role[]>([]);
  const [film, setFilm] = useState<FilmStats>();
  const [demo, mock] = useState(false);
  const talk = role === "配音",
    asr = role === "字幕",
    custom = role === "定制音色";
  const dashModel = asr
    ? "qwen-audio-3.1-asr-flash"
    : custom
      ? "qwen-audio-3.1-tts-flash"
      : role === "配乐"
        ? "happyshrimp-2.0"
        : role === "音效"
          ? "qwen-audio-3.1-tts-next"
          : "qwen3-tts-flash";
  const route = routes.find((r) => r.role === role) ?? {
    role,
    channelId: null,
    protocol: custom ? "dashscope" : talk ? "speech" : asr ? "transcription" : "sound",
    model: custom ? dashModel : "",
    voices: [],
    price: 1,
    enabled: false,
  };
  const patch = (p: Partial<Route>) => {
    set([...routes.filter((r) => r.role !== role), { ...route, ...p }]);
    if (!demo && !dirty.includes(role)) mark([...dirty, role]);
  };
  const switchProtocol = (protocol: string, channelId = route.channelId) => {
    remember({ ...models, [role + route.protocol]: route.model });
    patch({
      protocol,
      channelId,
      model:
        protocol === route.protocol
          ? route.model
          : (models[role + protocol] ?? (protocol === "dashscope" ? dashModel : "")),
    });
  };
  const load = async () => {
    setBusy(true);
    const r = await api<{ routes: Route[]; demo?: boolean; film?: FilmStats }>("/api/admin/audio");
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    mark([]);
    remember({});
    set(r.data.routes);
    setFilm(r.data.film);
    mock(!!r.data.demo);
    show(true);
  };
  const save = async () => {
    if (demo) return;
    setBusy(true);
    const r = await api("/api/admin/audio", {
      method: "PUT",
      body: routes
        .filter((r) => dirty.includes(r.role))
        .map((r) => ({
          ...r,
          voices: r.role === "配音" ? [...new Set(r.voices.map((v) => v.trim()).filter(Boolean))] : [],
        })),
    });
    setBusy(false);
    if (!r.ok) return toast.error(r.error);
    toast.success("已保存" + dirty.join("、") + "配置");
    show(false);
  };
  return (
    <>
      <button
        className="flex w-full items-center gap-2 rounded-2xl border border-border bg-panel px-4 py-3 text-left text-sm hover:bg-pill"
        onClick={load}
        disabled={busy}
      >
        <AudioLines size={16} />
        音频模型<span className="flex-1 text-xs text-fg-3">音色授权、配音、配乐、音效与字幕</span>
        <ChevronRight size={15} />
      </button>
      {open && (
        <SlideDrawer
          open
          onClose={() => {
            if (!busy && (demo || !dirty.length || confirm("还有未保存的音频设置，放弃修改？"))) show(false);
          }}
          title="音频模型"
          subtitle="复用已保存的渠道地址和密钥，按用途单独配置。"
          width={450}
        >
          <div className="space-y-5 p-5 text-sm" inert={busy}>
            <div className="flex flex-wrap gap-2" inert={busy}>
              {roles.map((r) => (
                <button
                  key={r}
                  aria-pressed={r === role}
                  className={r === role ? btnPrimary : btnSecondary}
                  onClick={() => pick(r)}
                >
                  {r}
                  {!demo && dirty.includes(r) ? " ·" : ""}
                </button>
              ))}
            </div>
            {demo && <p className="text-xs text-accent-text">演示站仅预览配置，不保存密钥或调用外部模型。</p>}
            <label className="block">
              模型渠道
              <select
                className={inputCls}
                value={route.channelId ?? ""}
                onChange={(e) => {
                  const channel = channels.find((c) => c.id === e.target.value);
                  const protocol =
                    asr && channel?.protocol !== "dashscope"
                      ? "transcription"
                      : custom || channel?.protocol === "dashscope"
                        ? "dashscope"
                        : talk
                          ? "speech"
                          : "sound";
                  switchProtocol(channel ? protocol : route.protocol, channel?.id ?? null);
                }}
              >
                <option value="">选择已有渠道</option>
                {channels.map((c) => (
                  <option
                    key={c.id}
                    value={c.id}
                    disabled={
                      (custom && c.protocol !== "dashscope") || (!demo && (!c.enabled || !c.hasKey || c.keyBroken))
                    }
                  >
                    {c.name}
                    {c.enabled ? "" : " · 停用"}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              接口协议
              <select className={inputCls} value={route.protocol} onChange={(e) => switchProtocol(e.target.value)}>
                {talk ? (
                  <>
                    <option value="speech">OpenAI 兼容 · /v1/audio/speech</option>
                    <option value="dashscope">阿里百炼 · 语音合成</option>
                  </>
                ) : asr ? (
                  <>
                    <option value="transcription">OpenAI 兼容 · /v1/audio/transcriptions</option>
                    <option value="dashscope">阿里百炼 · 语音识别</option>
                  </>
                ) : (
                  <>
                    <option value="dashscope">阿里百炼 · {role}</option>
                    {!custom && <option value="sound">中转扩展 · /v1/audio/generations</option>}
                  </>
                )}
              </select>
            </label>
            <label className="block">
              模型 ID
              <input
                className={inputCls}
                value={route.model}
                placeholder={route.protocol === "dashscope" ? dashModel : "填写渠道提供的模型 ID"}
                onChange={(e) => patch({ model: e.target.value })}
              />
            </label>
            {talk && (
              <label className="block">
                内置音色 ID · 逗号或换行分隔
                <textarea
                  rows={3}
                  className={inputCls}
                  value={route.voices.join("\n")}
                  placeholder={route.protocol === "dashscope" ? "Cherry,Ethan" : "alloy"}
                  onChange={(e) => patch({ voices: e.target.value.split(/[,，\n]/) })}
                />
                <small className="block mt-1 text-fg-3">
                  可选标签按「ID | 性别 | 年龄 | 语言 | 特点」填写，只有 ID 会发给模型。
                </small>
              </label>
            )}
            <label className="block">
              {talk || custom ? "每 100 字点数" : asr ? "每段素材点数" : "每次生成点数"}
              <input
                type="number"
                className={inputCls}
                min="1"
                max="10000"
                value={route.price}
                onChange={(e) => patch({ price: Number(e.target.value) })}
              />
            </label>
            <p className="text-xs leading-5 text-fg-3">
              {talk
                ? "仅填写获准使用的内置音色。百炼 qwen-audio-3.1-tts-flash 可配合 longanlingxin_v3.1 使用情绪指令。兼容服务须返回 PCM WAV。"
                : custom
                  ? "支持 qwen-audio-3.1-tts-flash 和 qwen-audio-3.1-tts-plus。创建音色可能产生百炼费用，平台按配音字数扣点。切换前请先清理原渠道音色。"
                  : route.protocol === "dashscope"
                    ? "使用百炼业务空间地址，模型填写 " + dashModel + "。请先确认账号已开通。"
                    : asr
                      ? "须支持 verbose_json 和分段时间戳。每次识别将提交所选视频或音频原文件。"
                      : "这是独立扩展接口。服务须接受 model、prompt、type、duration 和 response_format，直接返回 WAV。请先确认渠道支持。"}{" "}
              保存后优先使用此配置，停用后不回退到环境变量。保存不会发起计费请求。
            </p>
            <div className="flex items-center gap-2">
              <label className="flex flex-1 items-center gap-2">
                <input type="checkbox" checked={route.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
                启用{role}
              </label>
              <button className={btnPrimary} disabled={demo || busy || !dirty.length} onClick={save}>
                {dirty.length > 1 ? "保存全部修改 · " + dirty.length : "保存" + (dirty[0] ?? role) + "配置"}
              </button>
            </div>
            {custom && !demo && <VoiceGrants review />}
            {film && (
              <section className="space-y-1 border-t border-border pt-4 text-xs leading-5 text-fg-3">
                <h3 className="font-medium text-fg">
                  高清成片 · {film.online ? film.online + " 个 Worker 在线" : "服务离线"}
                </h3>
                <p>
                  排队 {film.queued} · 合成中 {film.running} · 近 24 小时失败 {film.failed}
                </p>
                {!film.online && <p>在 Worker 启用 WORKER_FILM=on，检查 FFmpeg 和 ffprobe 后重启。</p>}
              </section>
            )}
          </div>
        </SlideDrawer>
      )}
    </>
  );
}
