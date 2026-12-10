"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { EDIT_META, editOpsFor } from "@feiai/core/edit-ops";
import { api } from "@/lib/client";
import { Icon } from "../icon";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

export type Tool = "scene" | "white_bg" | "free" | "edit" | "video";
type Media = "image" | "video";
export interface ModelRow {
  id: string;
  model: string;
  name: string;
  tools: string[];
  creditsPerImage: number;
  supportsReference: boolean;
  enabled: boolean;
}
export interface ChannelRow {
  id: string;
  name: string;
  protocol: string;
  baseUrl: string;
  apiKeyHint: string | null;
  hasKey: boolean;
  keyBroken: boolean;
  enabled: boolean;
  models: ModelRow[];
}
export interface ModelStatsRow {
  provider: string;
  model: string;
  total: number;
  succeeded: number;
  failed: number;
  avgSeconds: number | null;
  errors: { code: string | null; message: string; count: number }[];
}
interface TestResult {
  ok: boolean | null;
  message: string;
  latencyMs?: number;
  models?: { model: string; listed: boolean }[];
}
export interface ProtocolOption {
  id: string;
  name: string;
  defaultBaseUrl: string;
  hint: string;
  canDiscover: boolean;
  media: Media[];
}

const TOOLS: { id: Tool; label: string }[] = [
  { id: "scene", label: "场景图" },
  { id: "white_bg", label: "白底图" },
  { id: "free", label: "自由生成" },
  { id: "edit", label: "图片编辑" },
  { id: "video", label: "商品视频" },
];
const IMAGE_TOOLS: Tool[] = ["scene", "white_bg", "free"];
/** 新模型默认勾选的工具：能出图的协议默认图片工具，只能出视频的默认「商品视频」 */
const defaultTools = (media: Media[]): Tool[] => (media.includes("image") ? IMAGE_TOOLS : ["video"]);
const isVideoModel = (tools: string[]) => tools.includes("video");
const toolLabel = (t: string) => TOOLS.find((x) => x.id === t)?.label ?? t;
/** 勾了「图片编辑」时这个模型实际能做的操作（由协议和模型名决定） */
const editOpsText = (protocol: string, model: string) =>
  editOpsFor(protocol, model)
    .map((op) => EDIT_META[op].label)
    .join("、");

type Modal =
  | { kind: "channel"; channel?: ChannelRow }
  | { kind: "model"; channel: ChannelRow; model?: ModelRow }
  | { kind: "discover"; channel: ChannelRow }
  | null;

export function Channels({
  channels,
  stats,
  protocols,
  secretReady,
  envChannel,
  mockVisible,
}: {
  channels: ChannelRow[];
  stats: ModelStatsRow[];
  protocols: ProtocolOption[];
  secretReady: boolean;
  envChannel: { model: string } | null;
  mockVisible: boolean;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult | "busy">>({});
  const protocolName = (id: string) => protocols.find((p) => p.id === id)?.name ?? id;
  const mediaOf = (ch: ChannelRow): Media[] => protocols.find((p) => p.id === ch.protocol)?.media ?? ["image"];

  async function act(url: string, method: "PATCH" | "DELETE", body?: unknown, confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setError(null);
    const res = await api(url, { method, body });
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  async function test(ch: ChannelRow) {
    setTests((t) => ({ ...t, [ch.id]: "busy" }));
    const res = await api<TestResult>(`/api/admin/channels/${ch.id}/test`, { method: "POST" });
    setTests((t) => ({ ...t, [ch.id]: res.ok ? res.data : { ok: false, message: res.error } }));
  }

  return (
    <>
      <div className="mb-4 flex items-start gap-3">
        <p className="flex-1 text-[12.5px] leading-relaxed text-fg-3">
          每个渠道是一个服务地址 + API Key。可以直接接供应商官方接口，也可以接公司内部的 new-api / one-api 网关（选「OpenAI 兼容」协议）。
          模型的价格、能用在哪些工具由这里决定，修改后几秒内生效。
        </p>
        <button type="button" onClick={() => setModal({ kind: "channel" })} className={`${btnPrimary} h-8 shrink-0 px-3 text-[12.5px]`}>
          <Icon name="plus" size={14} strokeWidth={2.2} />
          添加渠道
        </button>
      </div>

      {!secretReady && (
        <div role="alert" className="mb-4 rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-[12.5px] text-danger">
          还没有设置 <code className="font-mono">FEIAI_SECRET</code>。API Key 需要用它加密保存：在 .env 里填一个至少 16 位的随机字符串，然后重启服务。
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-col gap-4">
        {envChannel && (
          <section className="rounded-2xl border border-line bg-panel px-5 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold">火山方舟</h2>
              <span className="rounded bg-chip px-1.5 py-0.5 text-[11px] text-fg-2">来自 .env</span>
            </div>
            <p className="mt-1.5 text-[12px] text-fg-3">
              模型 {envChannel.model}，8 点/张。通过 ARK_API_KEY 等环境变量配置，这里只读；想在后台管理，可以去掉环境变量后在这里添加「火山方舟」渠道。
            </p>
          </section>
        )}

        {channels.map((ch) => {
          const protocol = protocols.find((p) => p.id === ch.protocol);
          const t = tests[ch.id];
          const result = t && t !== "busy" ? t : null;
          const statOf = (model: string) => stats.find((x) => x.provider === ch.id && x.model === model);
          const failures = ch.models.flatMap((m) => (statOf(m.model)?.errors ?? []).map((e) => ({ ...e, name: m.name })));
          return (
            <section key={ch.id} className={`rounded-2xl border border-line bg-panel ${ch.enabled ? "" : "opacity-70"}`}>
              <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-5 py-3.5">
                <h2 className="text-[14px] font-semibold">{ch.name}</h2>
                <span className="rounded bg-chip px-1.5 py-0.5 text-[11px] text-fg-2">{protocolName(ch.protocol)}</span>
                {!ch.enabled && <span className="text-[11px] text-fg-3">已停用</span>}
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-fg-3">{ch.baseUrl}</span>
                <span className={`text-[11.5px] ${ch.keyBroken ? "text-danger" : "text-fg-3"}`}>
                  {ch.keyBroken ? "Key 无法解密，请重新填写" : ch.hasKey ? `Key ${ch.apiKeyHint ?? ""}` : "未填写 Key"}
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className={btnSmall}
                    disabled={t === "busy"}
                    title="调用供应商免费的模型列表接口，检查地址和 Key，不出图、不花钱"
                    onClick={() => test(ch)}
                  >
                    {t === "busy" ? "测试中…" : "测试连接"}
                  </button>
                  <button type="button" className={btnSmall} onClick={() => setModal({ kind: "channel", channel: ch })}>
                    编辑
                  </button>
                  <button type="button" className={btnSmall} onClick={() => act(`/api/admin/channels/${ch.id}`, "PATCH", { enabled: !ch.enabled })}>
                    {ch.enabled ? "停用" : "启用"}
                  </button>
                  <button
                    type="button"
                    aria-label={`删除渠道 ${ch.name}`}
                    className={`${btnSmall} text-danger`}
                    onClick={() =>
                      act(`/api/admin/channels/${ch.id}`, "DELETE", undefined, `删除渠道「${ch.name}」和它的 ${ch.models.length} 个模型？已经生成的作品不受影响。`)
                    }
                  >
                    <Icon name="trash" size={12} />
                  </button>
                </div>
              </header>
              {result && (
                <div
                  role="status"
                  className={`border-b border-line px-5 py-2.5 text-[12px] ${result.ok === false ? "bg-danger-soft text-danger" : result.ok ? "text-fg-2" : "text-fg-3"}`}
                >
                  <span className="font-medium">{result.ok === false ? "✕ " : result.ok ? "✓ " : ""}</span>
                  {result.message}
                  {result.latencyMs !== undefined && <span className="text-fg-3">（{result.latencyMs} ms）</span>}
                  {result.models?.some((m) => !m.listed) && (
                    <span className="mt-1 block text-fg-3">
                      不在列表里：
                      <span className="font-mono text-[11.5px]">
                        {result.models
                          .filter((m) => !m.listed)
                          .map((m) => m.model)
                          .join("、")}
                      </span>
                    </span>
                  )}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-[12.5px]">
                  <thead className="text-xs text-fg-3">
                    <tr>
                      <th className="px-5 py-2.5 font-medium">显示名称</th>
                      <th className="px-3 py-2.5 font-medium">模型名</th>
                      <th className="px-3 py-2.5 font-medium">可用于</th>
                      <th className="px-3 py-2.5 text-right font-medium">价格（点）</th>
                      <th className="px-3 py-2.5 font-medium">参考图</th>
                      <th className="px-3 py-2.5 font-medium" title="最近 7 天的任务数、成功率和成功任务的平均耗时">
                        近 7 天
                      </th>
                      <th className="px-5 py-2.5 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ch.models.map((m) => (
                      <tr key={m.id} className={`border-t border-line ${m.enabled ? "" : "text-fg-3"}`}>
                        <td className="px-5 py-2.5 font-medium">
                          {m.name}
                          {!m.enabled && <span className="ml-1.5 text-[11px] font-normal">已停用</span>}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11.5px] text-fg-2">{m.model}</td>
                        <td className="px-3 py-2.5">
                          <span className="flex flex-wrap gap-1">
                            {m.tools.map((t) => {
                              const ops = t === "edit" ? editOpsText(ch.protocol, m.model) : null;
                              return (
                                <span
                                  key={t}
                                  title={ops === null ? undefined : ops ? `可用：${ops}` : "这个模型不支持图片编辑，编辑页不会列出它"}
                                  className={`rounded px-1.5 py-0.5 text-[11px] ${ops === "" ? "bg-danger-soft text-danger" : "bg-chip text-fg-2"}`}
                                >
                                  {toolLabel(t)}
                                </span>
                              );
                            })}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {m.creditsPerImage}
                          <span className="text-fg-3"> / {isVideoModel(m.tools) ? "秒" : "张"}</span>
                        </td>
                        <td className="px-3 py-2.5 text-fg-2">{m.supportsReference ? "支持" : "不支持"}</td>
                        <td className="px-3 py-2.5">
                          <StatCell stat={statOf(m.model)} />
                        </td>
                        <td className="px-5 py-2.5">
                          <div className="flex justify-end gap-1.5">
                            <button type="button" className={btnSmall} onClick={() => setModal({ kind: "model", channel: ch, model: m })}>
                              编辑
                            </button>
                            <button
                              type="button"
                              className={btnSmall}
                              onClick={() => act(`/api/admin/channels/${ch.id}/models/${m.id}`, "PATCH", { enabled: !m.enabled })}
                            >
                              {m.enabled ? "停用" : "启用"}
                            </button>
                            <button
                              type="button"
                              aria-label={`删除模型 ${m.name}`}
                              className={`${btnSmall} text-danger`}
                              onClick={() => act(`/api/admin/channels/${ch.id}/models/${m.id}`, "DELETE", undefined, `删除模型「${m.name}」？`)}
                            >
                              <Icon name="trash" size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {ch.models.length === 0 && (
                      <tr className="border-t border-line">
                        <td colSpan={7} className="px-5 py-6 text-center text-fg-3">
                          还没有模型。{protocol?.canDiscover ? "可以从渠道拉取模型列表，或者手动添加。" : "请手动添加。"}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {failures.length > 0 && (
                <div className="border-t border-line px-5 py-3 text-[12px]">
                  <p className="mb-1 text-fg-3">近 7 天的失败原因</p>
                  <ul className="flex flex-col gap-0.5">
                    {failures.slice(0, 5).map((f, i) => (
                      <li key={i} className="flex gap-2 text-fg-2">
                        <span className="shrink-0 tabular-nums text-fg-3">×{f.count}</span>
                        <span className="shrink-0">{f.name}</span>
                        <span className="min-w-0 truncate text-fg-3" title={f.message}>
                          {f.message || f.code || "未知错误"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <footer className="flex gap-2 border-t border-line px-5 py-3">
                <button type="button" className={btnSmall} onClick={() => setModal({ kind: "model", channel: ch })}>
                  <Icon name="plus" size={12} />
                  添加模型
                </button>
                {protocol?.canDiscover && (
                  <button type="button" className={btnSmall} onClick={() => setModal({ kind: "discover", channel: ch })}>
                    <Icon name="refresh" size={12} />
                    拉取模型列表
                  </button>
                )}
              </footer>
            </section>
          );
        })}

        {channels.length === 0 && !envChannel && (
          <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
            <p className="text-[13px] text-fg-2">还没有接入任何模型</p>
            <p className="mt-1 text-[12px] text-fg-3">现在可以用 Mock 演示模型体验完整流程；接入真实模型后 Mock 会自动隐藏。</p>
          </div>
        )}

        <p className="text-[12px] text-fg-3">
          Mock 演示模型当前{mockVisible ? "显示" : "隐藏"}。默认在接入真实模型后自动隐藏，可以用环境变量 MOCK_PROVIDER=on / off 固定。
        </p>
      </div>

      {modal?.kind === "channel" && <ChannelDialog protocols={protocols} channel={modal.channel} onClose={() => setModal(null)} />}
      {modal?.kind === "model" && (
        <ModelDialog channel={modal.channel} model={modal.model} media={mediaOf(modal.channel)} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "discover" && <DiscoverDialog channel={modal.channel} media={mediaOf(modal.channel)} onClose={() => setModal(null)} />}
    </>
  );
}

function StatCell({ stat }: { stat: ModelStatsRow | undefined }) {
  if (!stat || stat.total === 0) return <span className="text-fg-3">—</span>;
  const done = stat.succeeded + stat.failed;
  const rate = done ? Math.round((stat.succeeded / done) * 100) : null;
  return (
    <span className="whitespace-nowrap tabular-nums" title={`${stat.total} 个任务：成功 ${stat.succeeded}，失败 ${stat.failed}`}>
      <span className={rate !== null && rate < 80 ? "text-danger" : "text-fg"}>{rate === null ? "进行中" : `${rate}%`}</span>
      <span className="text-fg-3">
        {" "}
        · {stat.total} 次{stat.avgSeconds !== null ? ` · ${stat.avgSeconds < 60 ? `${Math.round(stat.avgSeconds)} 秒` : `${Math.round(stat.avgSeconds / 60)} 分`}` : ""}
      </span>
    </span>
  );
}

function ChannelDialog({ protocols, channel, onClose }: { protocols: ProtocolOption[]; channel?: ChannelRow; onClose: () => void }) {
  const router = useRouter();
  const [protocol, setProtocol] = useState(channel?.protocol ?? protocols[0]!.id);
  const [baseUrl, setBaseUrl] = useState(channel?.baseUrl ?? protocols[0]!.defaultBaseUrl);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = protocols.find((p) => p.id === protocol);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const apiKey = String(f.get("apiKey") ?? "");
    const body = { name: String(f.get("name")), protocol, baseUrl, ...(apiKey || !channel ? { apiKey } : {}) };
    setBusy(true);
    setError(null);
    const res = channel
      ? await api(`/api/admin/channels/${channel.id}`, { method: "PATCH", body })
      : await api("/api/admin/channels", { body });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.refresh();
    onClose();
  }

  return (
    <Dialog open onClose={onClose} title={channel ? `编辑渠道 · ${channel.name}` : "添加渠道"} width={480}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="名称" hint="例如：官方 OpenAI、公司网关">
          <input name="name" required maxLength={40} defaultValue={channel?.name} className={inputCls} />
        </Field>
        <Field label="调用协议">
          <select
            value={protocol}
            onChange={(e) => {
              const next = protocols.find((p) => p.id === e.target.value)!;
              // 地址还是上一个协议的默认值时，跟着换成新协议的默认地址
              if (!baseUrl || protocols.some((p) => p.defaultBaseUrl === baseUrl)) setBaseUrl(next.defaultBaseUrl);
              setProtocol(next.id);
            }}
            className={inputCls}
          >
            {protocols.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        {current && <p className="-mt-2 text-[11.5px] leading-relaxed text-fg-3">{current.hint}</p>}
        <Field label="服务地址">
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required maxLength={300} className={`${inputCls} font-mono text-[12px]`} />
        </Field>
        <Field label="API Key" hint={channel?.hasKey ? `已保存 ${channel.apiKeyHint ?? ""}，留空表示不修改` : "加密保存，不会再显示"}>
          <input name="apiKey" type="password" autoComplete="off" maxLength={500} className={`${inputCls} font-mono text-[12px]`} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** 视频和图片工具互斥：视频模型按秒计费。只显示协议支持的工具。 */
function ToolChecks({
  value,
  onChange,
  media,
  protocol,
  model,
}: {
  value: Tool[];
  onChange: (v: Tool[]) => void;
  media: Media[];
  protocol: string;
  /** 模型名；批量添加时为空，提示按协议给出 */
  model?: string;
}) {
  const shown = TOOLS.filter((t) => media.includes(t.id === "video" ? "video" : "image"));
  const toggle = (t: Tool, on: boolean) => {
    if (!on) return onChange(value.filter((x) => x !== t));
    if (t === "video") return onChange(["video"]);
    return onChange([...value.filter((x) => x !== "video"), t]);
  };
  return (
    <div className="flex flex-wrap gap-3" role="group" aria-label="可用于">
      {shown.map((t) => (
        <label key={t.id} className="inline-flex items-center gap-1.5 text-[13px] text-fg">
          <input
            type="checkbox"
            checked={value.includes(t.id)}
            onChange={(e) => toggle(t.id, e.target.checked)}
            className="size-4 accent-[var(--accent)]"
          />
          {t.label}
        </label>
      ))}
      {value.includes("edit") && <EditOpsHint protocol={protocol} model={model} />}
    </div>
  );
}

function EditOpsHint({ protocol, model }: { protocol: string; model?: string }) {
  if (protocol === "dashscope" && !model) return <p className="basis-full text-[11.5px] text-fg-3">百炼只有 wanx2.1-imageedit 这类编辑模型能用于图片编辑。</p>;
  const ops = editOpsText(protocol, model ?? "");
  return (
    <p className={`basis-full text-[11.5px] ${ops ? "text-fg-3" : "text-danger"}`}>
      {ops ? `图片编辑里可用：${ops}${protocol === "openai-images" && !model ? "（gpt-image 还能消除、局部重绘、扩图）" : ""}` : "这个模型不支持图片编辑，编辑页不会列出它。百炼请用 wanx2.1-imageedit。"}
    </p>
  );
}

function ModelDialog({ channel, model, media, onClose }: { channel: ChannelRow; model?: ModelRow; media: Media[]; onClose: () => void }) {
  const router = useRouter();
  const [tools, setTools] = useState<Tool[]>((model?.tools as Tool[]) ?? defaultTools(media));
  const [modelName, setModelName] = useState(model?.model ?? "");
  const video = isVideoModel(tools);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fields = {
      name: String(f.get("name")),
      tools,
      creditsPerImage: Number(f.get("credits")),
      supportsReference: f.get("ref") === "on",
    };
    setBusy(true);
    setError(null);
    const res = model
      ? await api(`/api/admin/channels/${channel.id}/models/${model.id}`, { method: "PATCH", body: fields })
      : await api(`/api/admin/channels/${channel.id}/models`, { body: { models: [{ ...fields, model: String(f.get("model")) }] } });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.refresh();
    onClose();
  }

  return (
    <Dialog open onClose={onClose} title={model ? `编辑模型 · ${model.name}` : `添加模型 · ${channel.name}`} width={460}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="模型名" hint={media.includes("image") ? "调用时传给供应商，例如 gpt-image-1" : "调用时传给供应商，例如 wan2.6-i2v"}>
          <input name="model" required maxLength={200} value={modelName} onChange={(e) => setModelName(e.target.value)} disabled={!!model} className={`${inputCls} font-mono text-[12px] disabled:opacity-60`} />
        </Field>
        <Field label="显示名称" hint="成员在模型下拉框里看到的名字">
          <input name="name" required maxLength={40} defaultValue={model?.name} className={inputCls} />
        </Field>
        <Field label="可用于">
          <ToolChecks value={tools} onChange={setTools} media={media} protocol={channel.protocol} model={modelName.trim()} />
        </Field>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label={video ? "每秒消耗" : "每张消耗"} hint={video ? "点，5 秒视频按 5 倍扣" : "点"}>
            <input name="credits" type="number" required min={0} max={10000} step={1} defaultValue={model?.creditsPerImage ?? 8} className={inputCls} />
          </Field>
          {video ? (
            <input type="hidden" name="ref" value="on" />
          ) : (
            <label className="mb-2.5 inline-flex items-center gap-1.5 text-[13px]">
              <input name="ref" type="checkbox" defaultChecked={model?.supportsReference ?? true} className="size-4 accent-[var(--accent)]" />
              支持参考图（商品图）
            </label>
          )}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy || tools.length === 0} className={btnPrimary}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const MEDIA_MODEL = /image|seedream|seedance|flux|dall|banana|imagen|video|veo|kling|wan2|hailuo|vidu/i;

function DiscoverDialog({ channel, media, onClose }: { channel: ChannelRow; media: Media[]; onClose: () => void }) {
  const router = useRouter();
  const [remote, setRemote] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tools, setTools] = useState<Tool[]>(defaultTools(media));
  const [credits, setCredits] = useState(8);
  const [busy, setBusy] = useState(false);
  const existing = useMemo(() => new Set(channel.models.map((m) => m.model)), [channel.models]);

  useEffect(() => {
    let alive = true;
    void api<{ models: string[] }>(`/api/admin/channels/${channel.id}/discover`, { body: {} }).then((r) => {
      if (!alive) return;
      if (r.ok) setRemote(r.data.models);
      else setError(r.error);
    });
    return () => {
      alive = false;
    };
  }, [channel.id]);

  // 图片模型排前面，其余的（聊天、嵌入模型）也能搜到
  const list = (remote ?? [])
    .filter((m) => !existing.has(m) && m.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(MEDIA_MODEL.test(b)) - Number(MEDIA_MODEL.test(a)));

  async function add() {
    setBusy(true);
    setError(null);
    const models = [...picked].map((model) => ({ model, name: model.slice(0, 40), tools, creditsPerImage: credits, supportsReference: true }));
    const res = await api(`/api/admin/channels/${channel.id}/models`, { body: { models } });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.refresh();
    onClose();
  }

  return (
    <Dialog open onClose={onClose} title={`拉取模型 · ${channel.name}`} width={520}>
      <div className="flex flex-col gap-3">
        {remote === null && !error && <p className="py-8 text-center text-[13px] text-fg-3">正在连接渠道…</p>}
        {remote && (
          <>
            <p className="text-[12px] text-fg-3">
              连接成功，渠道上有 {remote.length} 个模型{existing.size ? `，其中 ${existing.size} 个已添加` : ""}。勾选要添加的图片或视频模型：
            </p>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索模型名" aria-label="搜索模型名" className={inputCls} />
            <ul className="max-h-64 overflow-y-auto rounded-xl border border-line">
              {list.map((m) => (
                <li key={m} className="border-b border-line last:border-0">
                  <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 font-mono text-[12px] hover:bg-hover">
                    <input
                      type="checkbox"
                      checked={picked.has(m)}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(m);
                        else next.delete(m);
                        setPicked(next);
                      }}
                      className="size-4 accent-[var(--accent)]"
                    />
                    {m}
                  </label>
                </li>
              ))}
              {list.length === 0 && <li className="px-3 py-6 text-center text-[12px] text-fg-3">没有可添加的模型</li>}
            </ul>
            <div className="grid grid-cols-[1fr_120px] items-end gap-3">
              <Field label="可用于">
                <ToolChecks value={tools} onChange={setTools} media={media} protocol={channel.protocol} />
              </Field>
              <Field label={isVideoModel(tools) ? "每秒消耗" : "每张消耗"} hint="点">
                <input type="number" min={0} max={10000} value={credits} onChange={(e) => setCredits(Math.max(0, Math.floor(Number(e.target.value) || 0)))} className={inputCls} />
              </Field>
            </div>
            <p className="text-[11.5px] text-fg-3">添加后可以逐个修改显示名称、价格和是否支持参考图。</p>
          </>
        )}
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnSecondary}>
            关闭
          </button>
          {remote && (
            <button type="button" disabled={busy || picked.size === 0 || tools.length === 0} onClick={add} className={btnPrimary}>
              {busy ? "添加中…" : `添加 ${picked.size || ""} 个`}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
