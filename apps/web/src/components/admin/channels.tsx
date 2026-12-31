"use client";

import { useConsole } from "./console-state";

import * as Popover from "@radix-ui/react-popover";
import { EDIT_META, editOpsFor } from "@feiai/core/edit-ops";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  Server,
  Trash2,
  XCircle,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AudioSettings } from "./audio-settings";
import {Vision} from "../edit/vision";
import { api } from "@/lib/client";
import { toast } from "../toast";
import { ConfirmDialog, ErrorNote, Field, SlideDrawer, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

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
const defaultTools = (media: Media[]): Tool[] => (media.includes("image") ? IMAGE_TOOLS : ["video"]);
const isVideoModel = (tools: string[]) => tools.includes("video");
const toolLabel = (t: string) => TOOLS.find((x) => x.id === t)?.label ?? t;
const editOpsText = (protocol: string, model: string) =>
  editOpsFor(protocol, model)
    .map((op) => EDIT_META[op].label)
    .join("、");

type Drawer =
  | { kind: "channel"; channel?: ChannelRow }
  | { kind: "model"; channel: ChannelRow; model?: ModelRow }
  | { kind: "discover"; channel: ChannelRow }
  | null;

type ConfirmAction = {
  title: string;
  description: string;
  url: string;
  successMsg: string;
} | null;

/** 全宽 Master–Detail 模型渠道工作台（右侧 SlideDrawer 修改渠道与模型，无 window.confirm） */
export function Channels({
  channels,
  stats,
  protocols,
  secretReady,
  envChannel,
  mockVisible,
  initialChannelId,
  createSignal,
  hideAddButton,
}: {
  channels: ChannelRow[];
  stats: ModelStatsRow[];
  protocols: ProtocolOption[];
  secretReady: boolean;
  envChannel: { model: string } | null;
  mockVisible: boolean;
  initialChannelId?: string;
  createSignal?: number;
  hideAddButton?: boolean;
}) {
  const router = useRouter();
  const { channel: selectedId, setChannel: setSelectedId } = useConsole();
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [confirmDel, setConfirmDel] = useState<ConfirmAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult | "busy">>({});

  useEffect(() => {
    if (initialChannelId) setSelectedId(initialChannelId);
  }, [initialChannelId, setSelectedId]);

  useEffect(() => {
    if (createSignal && createSignal > 0) {
      setDrawer({ kind: "channel" });
    }
  }, [createSignal]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedId) ?? channels[0] ?? null,
    [channels, selectedId],
  );

  const protocolName = (id: string) => {
    const p = protocols.find((x) => x.id === id);
    return p?.name || id;
  };
  const mediaOf = (ch: ChannelRow): Media[] => protocols.find((p) => p.id === ch.protocol)?.media ?? ["image"];

  async function act(url: string, method: "PATCH" | "DELETE", body?: unknown, successMsg?: string) {
    setError(null);
    const res = await api(url, { method, body });
    if (!res.ok) return setError(res.error);
    if (successMsg) toast.success(successMsg);
    router.refresh();
  }

  async function test(ch: ChannelRow) {
    setTests((t) => ({ ...t, [ch.id]: "busy" }));
    const res = await api<TestResult>(`/api/admin/channels/${ch.id}/test`, { method: "POST" });
    const outcome: TestResult = res.ok ? res.data : { ok: false, message: res.error };
    setTests((t) => ({ ...t, [ch.id]: outcome }));
    if (outcome.ok) toast.success(`渠道「${ch.name}」连通正常`);
  }

  const statOf = (chId: string, model: string) => stats.find((x) => x.provider === chId && x.model === model);

  return (
    <div className="space-y-4">
      <Vision/>
      <AudioSettings channels={channels}/>
      {!secretReady && (
        <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-danger-line bg-danger-soft px-4 py-3 text-xs text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>
            尚未设置 <code className="font-mono font-semibold">FEIAI_SECRET</code>。API Key 需要加密存储：请在 `.env` 中填入至少 16 位随机字符串后重启服务。
          </span>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>

      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        {/* 左栏 Master：渠道列表 */}
        <aside className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg-2">已接入渠道 ({channels.length})</span>
            {!hideAddButton && (
              <button
                type="button"
                onClick={() => setDrawer({ kind: "channel" })}
                className="inline-flex h-7.5 items-center gap-1 rounded-full bg-cta-bg px-3 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
              >
                <Plus className="size-3.5" strokeWidth={2.2} />
                添加渠道
              </button>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {channels.map((ch) => {
              const selected = activeChannel?.id === ch.id;
              const statusDot = ch.keyBroken
                ? "bg-danger"
                : !ch.enabled
                  ? "bg-fg-3/50"
                  : ch.hasKey
                    ? "bg-success-text"
                    : "bg-amber-400";
              return (
                <button
                  key={ch.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSelectedId(ch.id)}
                  className={`flex w-full flex-col gap-1.5 rounded-2xl border p-3.5 text-left transition-all ${
                    selected
                      ? "border-cta-bg bg-panel ring-1 ring-cta-bg/40"
                      : "border-border bg-panel/60 hover:border-border-strong hover:bg-panel"
                  } ${ch.enabled ? "" : "opacity-65"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`size-2 shrink-0 rounded-full ${statusDot}`} />
                      <span className="truncate text-[13px] font-semibold text-fg">{ch.name}</span>
                    </div>
                    <span className="shrink-0 rounded-full bg-pill px-2 py-0.5 text-[10.5px] text-fg-2 tabular-nums">
                      {ch.models.length} 模型
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-fg-3">
                    <span className="truncate">{protocolName(ch.protocol)}</span>
                    <span className="shrink-0">{ch.enabled ? "已启用" : "已停用"}</span>
                  </div>
                </button>
              );
            })}

            {envChannel && (
              <div className="rounded-2xl border border-dashed border-border-strong bg-panel/50 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-fg">火山方舟</span>
                  <span className="rounded-full bg-pill px-2 py-0.5 text-[10.5px] text-fg-2">.env 只读</span>
                </div>
                <p className="mt-1.5 leading-relaxed text-fg-3">
                  模型 {envChannel.model}（8 点/张）。如需在后台管理，请移除环境变量后手动添加渠道。
                </p>
              </div>
            )}

            {channels.length === 0 && !envChannel && (
              <div className="rounded-2xl border border-dashed border-border-strong p-6 text-center text-xs text-fg-3">
                尚未接入真实渠道，点击上方「添加渠道」开始配置。
              </div>
            )}
          </div>

          <p className="px-1 text-[11.5px] leading-relaxed text-fg-3">
            支持官方直连或公司内部 new-api / one-api 网关。Mock 演示模型当前{mockVisible ? "显示" : "隐藏"}。
          </p>
        </aside>

        {/* 右栏 Detail：选中渠道的模型定价、能力与健康度工作台 */}
        <section className="min-w-0">
          {activeChannel ? (
            (() => {
              const ch = activeChannel;
              const protocol = protocols.find((p) => p.id === ch.protocol);
              const t = tests[ch.id];
              const result = t && t !== "busy" ? t : null;
              const failures = ch.models.flatMap((m) => (statOf(ch.id, m.model)?.errors ?? []).map((e) => ({ ...e, name: m.name })));

              return (
                <div className="overflow-hidden rounded-2xl border border-border bg-panel">
                  {/* 渠道详情顶栏 */}
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-5">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Server className="size-4 text-fg-2" strokeWidth={1.75} />
                        <h2 className="text-base font-semibold text-fg">{ch.name}</h2>
                        <span className="rounded-full bg-pill px-2.5 py-0.5 text-[11px] font-medium text-fg-2">
                          {protocolName(ch.protocol)}
                        </span>
                        {!ch.enabled && (
                          <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] text-danger">已停用</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
                        <span className="truncate font-mono">{ch.baseUrl}</span>
                        <span>·</span>
                        <span className={ch.keyBroken ? "text-danger" : ""}>
                          {ch.keyBroken ? "Key 无法解密，请重新填写" : ch.hasKey ? `API Key ${ch.apiKeyHint ?? "已加密"}` : "未配置 API Key"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className={btnSmall}
                        disabled={t === "busy"}
                        onClick={() => void test(ch)}
                        title="免费调用供应商模型列表接口验证地址与 Key"
                      >
                        <Activity className="size-3.5" />
                        {t === "busy" ? "测试中…" : "测试连通"}
                      </button>
                      <button type="button" className={btnSmall} onClick={() => setDrawer({ kind: "channel", channel: ch })}>
                        <Pencil className="size-3.5" />
                        编辑渠道
                      </button>
                      <button
                        type="button"
                        className={btnSmall}
                        onClick={() =>
                          void act(
                            `/api/admin/channels/${ch.id}`,
                            "PATCH",
                            { enabled: !ch.enabled },
                            ch.enabled ? `已停用渠道「${ch.name}」` : `已启用渠道「${ch.name}」`,
                          )
                        }
                      >
                        <Power className="size-3.5" />
                        {ch.enabled ? "停用" : "启用"}
                      </button>
                      <button
                        type="button"
                        aria-label={`删除渠道 ${ch.name}`}
                        className={`${btnSmall} text-danger hover:bg-danger-soft`}
                        onClick={() =>
                          setConfirmDel({
                            title: `删除渠道「${ch.name}」？`,
                            description: `将同时移除该渠道下的 ${ch.models.length} 个模型配置。已经生成的历史资产不受影响。`,
                            url: `/api/admin/channels/${ch.id}`,
                            successMsg: `已删除渠道「${ch.name}」`,
                          })
                        }
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 连通测试反馈条 */}
                  {result && (
                    <div
                      role="status"
                      className={`flex items-start gap-2 border-b border-line px-5 py-2.5 text-xs ${
                        result.ok === false ? "bg-danger-soft text-danger" : "bg-sidebar text-fg-2"
                      }`}
                    >
                      {result.ok === false ? (
                        <XCircle className="mt-0.5 size-3.5 shrink-0" />
                      ) : (
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success-text" />
                      )}
                      <div className="min-w-0">
                        <span>{result.message}</span>
                        {result.latencyMs !== undefined && <span className="ml-1.5 text-fg-3 tabular-nums">({result.latencyMs} ms)</span>}
                        {result.models?.some((m) => !m.listed) && (
                          <div className="mt-1 text-fg-3">
                            未在远端列表中找到：
                            <span className="font-mono text-[11px]">
                              {result.models
                                .filter((m) => !m.listed)
                                .map((m) => m.model)
                                .join("、")}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 模型列表表头操作区 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sidebar/60 px-5 py-3">
                    <div className="flex items-center gap-2 text-xs font-medium text-fg">
                      <Cpu className="size-3.5 text-fg-3" />
                      <span>已挂载模型 ({ch.models.length})</span>
                    </div>
                    <div className="flex items-center gap-2">
                      {protocol?.canDiscover && (
                        <button type="button" className={btnSmall} onClick={() => setDrawer({ kind: "discover", channel: ch })}>
                          <RefreshCw className="size-3" />
                          自动拉取模型
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDrawer({ kind: "model", channel: ch })}
                        className="inline-flex h-7 items-center gap-1 rounded-full bg-cta-bg px-3 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
                      >
                        <Plus className="size-3" strokeWidth={2.2} />
                        添加模型
                      </button>
                    </div>
                  </div>

                  {/* 模型路由与定价表 */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-line text-[11px] font-medium whitespace-nowrap text-fg-3">
                          <th className="py-2.5 pr-3 pl-5">显示名称 / 模型 ID</th>
                          <th className="px-3 py-2.5">适用场景</th>
                          <th className="px-3 py-2.5 text-right">单价</th>
                          <th className="px-3 py-2.5">近 7 天</th>
                          <th className="py-2.5 pr-5 pl-3 text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {ch.models.map((m) => (
                          <tr key={m.id} className={`transition-colors hover:bg-hover ${m.enabled ? "" : "opacity-55"}`}>
                            <td className="py-3 pr-3 pl-5">
                              <div className="flex items-center gap-1.5 font-medium whitespace-nowrap text-fg">
                                <span>{m.name}</span>
                                {!m.enabled && <span className="rounded-full bg-pill px-1.5 py-0.5 text-[10px] text-fg-3">已停用</span>}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-fg-3">
                                <span className="max-w-[190px] truncate">{m.model}</span>
                                {m.supportsReference && (
                                  <span className="shrink-0 rounded bg-pill px-1.5 py-px font-sans text-[10px] text-fg-2">支持参考图</span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-wrap gap-1">
                                {m.tools.map((t) => {
                                  const ops = t === "edit" ? editOpsText(ch.protocol, m.model) : null;
                                  return (
                                    <span
                                      key={t}
                                      title={ops === null ? undefined : ops ? `支持：${ops}` : "此模型不支持精修操作"}
                                      className={`rounded-full px-2 py-0.5 text-[10.5px] whitespace-nowrap ${
                                        ops === "" ? "bg-danger-soft text-danger" : "bg-pill text-fg-2"
                                      }`}
                                    >
                                      {toolLabel(t)}
                                    </span>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right whitespace-nowrap tabular-nums">
                              <span className="font-semibold text-fg">{m.creditsPerImage}</span>
                              <span className="text-fg-3"> 点/{isVideoModel(m.tools) ? "秒" : "张"}</span>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <StatCell stat={statOf(ch.id, m.model)} />
                            </td>
                            <td className="py-3 pr-5 pl-3 whitespace-nowrap">
                              <div className="flex justify-end gap-1.5">
                                <button type="button" className={`${btnSmall} whitespace-nowrap`} onClick={() => setDrawer({ kind: "model", channel: ch, model: m })}>
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  className={`${btnSmall} whitespace-nowrap`}
                                  onClick={() =>
                                    void act(
                                      `/api/admin/channels/${ch.id}/models/${m.id}`,
                                      "PATCH",
                                      { enabled: !m.enabled },
                                      m.enabled ? `已停用模型「${m.name}」` : `已启用模型「${m.name}」`,
                                    )
                                  }
                                >
                                  {m.enabled ? "停用" : "启用"}
                                </button>
                                <button
                                  type="button"
                                  aria-label={`删除模型 ${m.name}`}
                                  className={`${btnSmall} text-danger hover:bg-danger-soft`}
                                  onClick={() =>
                                    setConfirmDel({
                                      title: `删除模型「${m.name}」？`,
                                      description: "删除后将立即从前台模型选择器中移除，历史作品不受影响。",
                                      url: `/api/admin/channels/${ch.id}/models/${m.id}`,
                                      successMsg: `已删除模型「${m.name}」`,
                                    })
                                  }
                                >
                                  <Trash2 className="size-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {ch.models.length === 0 && (
                          <tr>
                            <td colSpan={5} className="px-5 py-10 text-center text-fg-3">
                              该渠道还没有配置模型。{protocol?.canDiscover ? "可点击右上角「自动拉取模型」或手动添加。" : "点击右上角「添加模型」配置。"}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {failures.length > 0 && (
                    <div className="border-t border-line bg-sidebar/40 px-5 py-3 text-xs">
                      <div className="mb-1.5 font-medium text-fg-2">近 7 天失败诊断</div>
                      <ul className="space-y-1">
                        {failures.slice(0, 5).map((f, i) => (
                          <li key={i} className="flex gap-2 text-fg-2">
                            <span className="shrink-0 font-mono text-danger tabular-nums">×{f.count}</span>
                            <span className="shrink-0 font-medium">{f.name}</span>
                            <span className="min-w-0 truncate text-fg-3" title={f.message}>
                              {f.message || f.code || "未知错误"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border-strong py-24 text-center">
              <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
                <Server className="size-5" strokeWidth={1.75} />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-medium text-fg">尚未配置任何模型渠道</div>
                <p className="text-xs text-fg-3">添加官方接口或内部网关后，即可在全站启用真实的图/视频生成模型。</p>
              </div>
              <button type="button" onClick={() => setDrawer({ kind: "channel" })} className={`${btnPrimary} mt-2`}>
                <Plus className="size-3.5" strokeWidth={2.2} />
                添加第一个渠道
              </button>
            </div>
          )}
        </section>
      </div>

      {drawer?.kind === "channel" && (
        <ChannelDrawer
          protocols={protocols}
          channel={drawer.channel}
          onClose={() => setDrawer(null)}
          onSaved={(newId) => {
            if (newId) setSelectedId(newId);
            setDrawer(null);
            router.refresh();
          }}
        />
      )}
      {drawer?.kind === "model" && (
        <ModelDrawer channel={drawer.channel} model={drawer.model} media={mediaOf(drawer.channel)} onClose={() => setDrawer(null)} />
      )}
      {drawer?.kind === "discover" && (
        <DiscoverDrawer channel={drawer.channel} media={mediaOf(drawer.channel)} onClose={() => setDrawer(null)} />
      )}

      <ConfirmDialog
        open={!!confirmDel}
        onClose={() => setConfirmDel(null)}
        onConfirm={async () => {
          if (!confirmDel) return;
          const target = confirmDel;
          setConfirmDel(null);
          await act(target.url, "DELETE", undefined, target.successMsg);
        }}
        title={confirmDel?.title ?? ""}
        description={confirmDel?.description ?? ""}
        confirmLabel="确认删除"
      />
    </div>
  );
}

function StatCell({ stat }: { stat: ModelStatsRow | undefined }) {
  if (!stat || stat.total === 0) return <span className="text-fg-3">—</span>;
  const done = stat.succeeded + stat.failed;
  const rate = done ? Math.round((stat.succeeded / done) * 100) : null;
  return (
    <span className="whitespace-nowrap tabular-nums" title={`${stat.total} 次调用：成功 ${stat.succeeded}，失败 ${stat.failed}`}>
      <span className={rate !== null && rate < 80 ? "font-semibold text-danger" : "font-medium text-fg"}>
        {rate === null ? "进行中" : `${rate}%`}
      </span>
      <span className="text-fg-3">
        {" "}
        · {stat.total} 次
        {stat.avgSeconds !== null ? ` · ${stat.avgSeconds < 60 ? `${Math.round(stat.avgSeconds)}s` : `${Math.round(stat.avgSeconds / 60)}m`}` : ""}
      </span>
    </span>
  );
}

function ChannelDrawer({
  protocols,
  channel,
  onClose,
  onSaved,
}: {
  protocols: ProtocolOption[];
  channel?: ChannelRow;
  onClose: () => void;
  onSaved: (id?: string) => void;
}) {
  const [protocol, setProtocol] = useState(channel?.protocol ?? protocols[0]!.id);
  const [protoOpen, setProtoOpen] = useState(false);
  const [baseUrl, setBaseUrl] = useState(channel?.baseUrl ?? protocols[0]!.defaultBaseUrl);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const current = protocols.find((p) => p.id === protocol);

  function selectProtocol(nextId: string) {
    const next = protocols.find((p) => p.id === nextId);
    if (next && (!baseUrl || protocols.some((p) => p.defaultBaseUrl === baseUrl))) setBaseUrl(next.defaultBaseUrl);
    setProtocol(nextId);
    setProtoOpen(false);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const apiKey = String(f.get("apiKey") ?? "");
    const body = { name: String(f.get("name")), protocol, baseUrl, ...(apiKey || !channel ? { apiKey } : {}) };
    setBusy(true);
    setError(null);
    const res = channel
      ? await api<{ channel?: { id: string } }>(`/api/admin/channels/${channel.id}`, { method: "PATCH", body })
      : await api<{ channel?: { id: string } }>("/api/admin/channels", { body });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    toast.success(channel ? "已更新渠道配置" : "已添加新渠道");
    onSaved(res.data?.channel?.id);
  }

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title={channel ? `编辑渠道 · ${channel.name}` : "添加模型渠道"}
      subtitle="配置上游协议、服务地址与加密 API Key"
      width={460}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="渠道名称" hint="例如：火山方舟、阿里百炼、公司聚合网关">
          <input name="name" required maxLength={40} defaultValue={channel?.name} className={inputCls} autoFocus />
        </Field>
        <Field label="调用协议">
          <Popover.Root open={protoOpen} onOpenChange={setProtoOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className={`${inputCls} flex items-center justify-between gap-2 text-left`}
              >
                <span className="truncate font-medium text-fg">{current ? current.name || current.id : protocol}</span>
                <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="start"
                sideOffset={6}
                className="fade-in z-[70] w-[var(--radix-popover-trigger-width)] rounded-2xl border border-border-strong bg-panel p-1.5 shadow-float outline-none"
              >
                <div className="flex flex-col gap-0.5">
                  {!protocols.some((p) => p.id === protocol) && (
                    <button
                      type="button"
                      onClick={() => selectProtocol(protocol)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl bg-pill-active px-3 py-2 text-left text-xs font-medium text-fg"
                    >
                      <span className="font-mono">{protocol}</span>
                      <Check className="size-3.5 shrink-0 text-fg" />
                    </button>
                  )}
                  {protocols.map((p) => {
                    const active = p.id === protocol;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => selectProtocol(p.id)}
                        className={`flex w-full items-start justify-between gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                          active ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium">{p.name || p.id}</div>
                          {p.hint && <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-fg-3">{p.hint}</div>}
                        </div>
                        {active && <Check className="mt-0.5 size-3.5 shrink-0 text-fg" />}
                      </button>
                    );
                  })}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </Field>
        {current && <p className="-mt-2 text-[11.5px] leading-relaxed text-fg-3">{current.hint}</p>}
        <Field label="服务地址 (Base URL)">
          <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required maxLength={300} className={`${inputCls} font-mono text-xs`} />
        </Field>
        <Field label="API Key" hint={channel?.hasKey ? `已保存 ${channel.apiKeyHint ?? ""}，留空不修改` : "加密保存，保存后不再明文显示"}>
          <input name="apiKey" type="password" autoComplete="off" maxLength={500} className={`${inputCls} font-mono text-xs`} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "保存中…" : "保存渠道"}
          </button>
        </div>
      </form>
    </SlideDrawer>
  );
}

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
  model?: string;
}) {
  const shown = TOOLS.filter((t) => media.includes(t.id === "video" ? "video" : "image"));
  const toggle = (t: Tool, on: boolean) => {
    if (!on) return onChange(value.filter((x) => x !== t));
    if (t === "video") return onChange(["video"]);
    return onChange([...value.filter((x) => x !== "video"), t]);
  };
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="可用于">
      {shown.map((t) => {
        const active = value.includes(t.id);
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => toggle(t.id, !active)}
            className={`h-7.5 rounded-full border px-3 text-xs font-medium transition-colors ${
              active ? "border-cta-bg bg-pill-active text-fg" : "border-border text-fg-2 hover:bg-hover hover:text-fg"
            }`}
          >
            {t.label}
          </button>
        );
      })}
      {value.includes("edit") && <EditOpsHint protocol={protocol} model={model} />}
    </div>
  );
}

function EditOpsHint({ protocol, model }: { protocol: string; model?: string }) {
  if (protocol === "dashscope" && !model) {
    return <p className="basis-full text-[11.5px] text-fg-3">百炼仅 wanx2.1-imageedit 等编辑模型可用于图片精修。</p>;
  }
  const ops = editOpsText(protocol, model ?? "");
  return (
    <p className={`basis-full text-[11.5px] ${ops ? "text-fg-3" : "text-danger"}`}>
      {ops
        ? `精修台支持能力：${ops}${protocol === "openai-images" && !model ? "（gpt-image 另支持消除、重绘、扩图）" : ""}`
        : "当前模型不支持图片精修操作，精修页不会展示它。"}
    </p>
  );
}

function ModelDrawer({ channel, model, media, onClose }: { channel: ChannelRow; model?: ModelRow; media: Media[]; onClose: () => void }) {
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
    toast.success(model ? "已更新模型配置" : "已添加模型");
    router.refresh();
    onClose();
  }

  return (
    <SlideDrawer
      open
      onClose={onClose}
      title={model ? `编辑模型 · ${model.name}` : `添加模型 · ${channel.name}`}
      subtitle="修改显示名称、适用工具、参考图支持与点数单价"
      width={460}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="远端模型 ID" hint={media.includes("image") ? "例如 gpt-image-1 / doubao-seedream" : "例如 wan2.6-i2v"}>
          <input
            name="model"
            required
            maxLength={200}
            value={modelName}
            onChange={(e) => setModelName(e.target.value)}
            disabled={!!model}
            className={`${inputCls} font-mono text-xs disabled:opacity-60`}
          />
        </Field>
        <Field label="前台显示名称" hint="成员在创作框中看到的名称">
          <input name="name" required maxLength={40} defaultValue={model?.name} className={inputCls} />
        </Field>
        <Field label="适用场景">
          <ToolChecks value={tools} onChange={setTools} media={media} protocol={channel.protocol} model={modelName.trim()} />
        </Field>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label={video ? "每秒消耗（点）" : "每张消耗（点）"} hint={video ? "5 秒视频按 5 倍扣" : ""}>
            <input name="credits" type="number" required min={0} max={10000} step={1} defaultValue={model?.creditsPerImage ?? 8} className={inputCls} />
          </Field>
          {video ? (
            <input type="hidden" name="ref" value="on" />
          ) : (
            <label className="mb-2 inline-flex cursor-pointer items-center gap-2 text-xs text-fg">
              <input name="ref" type="checkbox" defaultChecked={model?.supportsReference ?? true} className="size-4 accent-[var(--cta-bg)]" />
              支持参考图 / 商品图
            </label>
          )}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy || tools.length === 0} className={btnPrimary}>
            {busy ? "保存中…" : "保存模型"}
          </button>
        </div>
      </form>
    </SlideDrawer>
  );
}

const MEDIA_MODEL = /image|seedream|seedance|flux|dall|banana|imagen|video|veo|kling|wan2|hailuo|vidu/i;

function DiscoverDrawer({ channel, media, onClose }: { channel: ChannelRow; media: Media[]; onClose: () => void }) {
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
    toast.success(`已从「${channel.name}」导入 ${models.length} 个模型`);
    router.refresh();
    onClose();
  }

  return (
    <SlideDrawer open onClose={onClose} title={`拉取远端模型 · ${channel.name}`} subtitle="自动发现并批量挂载可用图片/视频模型" width={480}>
      <div className="flex flex-col gap-4">
        {remote === null && !error && <p className="py-10 text-center text-xs text-fg-3">正在连接上游渠道获取模型列表…</p>}
        {remote && (
          <>
            <p className="text-xs text-fg-3">
              发现 {remote.length} 个模型{existing.size ? `（其中 ${existing.size} 个已挂载）` : ""}，勾选要接入的模型：
            </p>
            <label className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 size-3.5 text-fg-3" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜索模型 ID…" aria-label="搜索模型名" className={`${inputCls} pl-8`} />
            </label>
            <ul className="thin-scroll max-h-64 overflow-y-auto rounded-2xl border border-line bg-sidebar">
              {list.map((m) => (
                <li key={m} className="border-b border-line last:border-0">
                  <label className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 font-mono text-xs hover:bg-hover">
                    <input
                      type="checkbox"
                      checked={picked.has(m)}
                      onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(m);
                        else next.delete(m);
                        setPicked(next);
                      }}
                      className="size-4 accent-[var(--cta-bg)]"
                    />
                    <span className="truncate">{m}</span>
                  </label>
                </li>
              ))}
              {list.length === 0 && <li className="px-4 py-8 text-center text-xs text-fg-3">没有可新增的模型</li>}
            </ul>
            <Field label="默认适用场景">
              <ToolChecks value={tools} onChange={setTools} media={media} protocol={channel.protocol} />
            </Field>
            <Field label={isVideoModel(tools) ? "默认每秒消耗（点）" : "默认每张消耗（点）"}>
              <input
                type="number"
                min={0}
                max={10000}
                value={credits}
                onChange={(e) => setCredits(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                className={inputCls}
              />
            </Field>
          </>
        )}
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            关闭
          </button>
          {remote && (
            <button type="button" disabled={busy || picked.size === 0 || tools.length === 0} onClick={add} className={btnPrimary}>
              {busy ? "添加中…" : `导入已选 (${picked.size})`}
            </button>
          )}
        </div>
      </div>
    </SlideDrawer>
  );
}
