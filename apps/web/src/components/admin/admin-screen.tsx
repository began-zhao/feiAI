"use client";

import { useConsole } from "./console-state";

import { ArrowUpRight, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { AdminApiTokenView, ApiTokenView } from "@/lib/types";
import { AdminTokenList, TokenList } from "../developer/token-list";
import { Channels, type ChannelRow, type ModelStatsRow, type ProtocolOption } from "./channels";
import { ConsoleHeader } from "./console-header";
import { Members, type MemberView } from "./members";

const fmt = (n: number) => n.toLocaleString("zh-CN");

export type AdminTab = "overview" | "members" | "models" | "tokens";

export interface UsageView {
  since: string;
  credits: number;
  tasks: number;
  failed: number;
  images: number;
  byModel: { provider: string; model: string; tasks: number; failed: number; credits: number }[];
}

export interface AdminData {
  tab: AdminTab;
  initialChannelId?: string;
  selfId: string;
  origin: string;
  usage: UsageView;
  members: MemberView[];
  /** 用量表里的渠道名称（已删除的渠道只能显示 id） */
  providerName: Record<string, string>;
  channels: ChannelRow[];
  stats: ModelStatsRow[];
  protocols: ProtocolOption[];
  secretReady: boolean;
  envChannel: { model: string } | null;
  mockVisible: boolean;
  /** 只在 API Token 分区加载 */
  tokens: AdminApiTokenView[];
  /** 管理员自己的个人 Token，用于「我的 | 全团队」就地切换与创建 */
  myTokens: ApiTokenView[];
  /** 演示站提示 */
  demo?: boolean;
}

/** 统一「管理与 API」控制台（管理员视角：全宽双行顶栏 + 上下文主 CTA + 角色自适应标签） */
export function AdminScreen({
  tab,
  initialChannelId,
  selfId,
  origin,
  usage,
  members,
  providerName,
  channels,
  stats,
  protocols,
  secretReady,
  envChannel,
  mockVisible,
  tokens,
  myTokens,
  demo,
}: AdminData) {
  const [channelAddTick, setChannelAddTick] = useState(0);
  const [memberAddTick, setMemberAddTick] = useState(0);
  const [tokenCreateOpen, setTokenCreateOpen] = useState(false);
  const { scope: tokenScope, setScope: setTokenScope } = useConsole();

  const activeMembers = members.filter((m) => !m.disabled).length;
  const enabledChannels = channels.filter((c) => c.enabled).length;
  const enabledModels = channels.reduce((s, c) => s + (c.enabled ? c.models.filter((m) => m.enabled).length : 0), 0);
  const myActiveCount = myTokens.filter((t) => t.status === "active").length;
  const teamActiveCount = tokens.filter((t) => t.status === "active").length;

  const primaryAction =
    tab === "models" ? (
      <button
        type="button"
        onClick={() => setChannelAddTick((n) => n + 1)}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
      >
        <Plus className="size-3.5" strokeWidth={2.2} />
        <span>添加渠道</span>
      </button>
    ) : tab === "members" ? (
      <button
        type="button"
        onClick={() => setMemberAddTick((n) => n + 1)}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
      >
        <Plus className="size-3.5" strokeWidth={2.2} />
        <span>添加成员</span>
      </button>
    ) : tab === "tokens" ? (
      <button
        type="button"
        onClick={() => {
          setTokenScope("mine");
          setTokenCreateOpen(true);
        }}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
      >
        <Plus className="size-3.5" strokeWidth={2.2} />
        <span>新建 Token</span>
      </button>
    ) : null;

  const row2Right =
    tab === "overview" ? (
      <span className="hidden text-fg-3 md:inline">
        统计周期：{new Date(usage.since).toLocaleDateString("zh-CN")} 起
      </span>
    ) : tab === "tokens" ? (
      <div className="inline-flex items-center rounded-full border border-border bg-pill p-0.5 text-xs">
        <button
          type="button"
          onClick={() => setTokenScope("mine")}
          className={`h-6 rounded-full px-2.5 font-medium transition-colors ${
            tokenScope === "mine" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg-2"
          }`}
        >
          我的 <span className="tabular-nums opacity-75">{myActiveCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setTokenScope("team")}
          className={`h-6 rounded-full px-2.5 font-medium transition-colors ${
            tokenScope === "team" ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg-2"
          }`}
        >
          全团队 <span className="tabular-nums opacity-75">{teamActiveCount}</span>
        </button>
      </div>
    ) : null;

  return (
    <main className="flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      <ConsoleHeader
        activeTab={tab}
        isAdmin
        subtitle={`${activeMembers} 位活跃成员 · ${enabledChannels} 条渠道 · ${enabledModels} 个在线模型`}
        counts={{ channels: channels.length, members: members.length }}
        primaryAction={primaryAction}
        row2Right={row2Right}
      />

      <div className="min-w-0 flex-1 px-4 pt-5 md:px-10">
        {tab === "overview" ? (
          <Overview usage={usage} members={members} channels={channels} providerName={providerName} />
        ) : tab === "tokens" ? (
          <div className="space-y-4">
            {demo && (
              <p className="text-xs text-fg-3">
                演示模式仅供预览，API 和 MCP 需在私有部署后接入。
              </p>
            )}
            {tokenScope === "mine" ? (
              <TokenList
                tokens={myTokens}
                origin={origin}
                hideCreateButton
                createOpen={tokenCreateOpen}
                onCreateOpenChange={setTokenCreateOpen}
              />
            ) : (
              <AdminTokenList tokens={tokens} />
            )}
          </div>
        ) : tab === "models" ? (
          <Channels
            channels={channels}
            stats={stats}
            protocols={protocols}
            secretReady={secretReady}
            envChannel={envChannel}
            mockVisible={mockVisible}
            initialChannelId={initialChannelId}
            createSignal={channelAddTick}
            hideAddButton
          />
        ) : (
          <Members selfId={selfId} members={members} createSignal={memberAddTick} hideAddButton />
        )}
      </div>
    </main>
  );
}

function Overview({
  usage,
  members,
  channels,
  providerName,
}: {
  usage: UsageView;
  members: MemberView[];
  channels: ChannelRow[];
  providerName: Record<string, string>;
}) {
  const failRate = usage.tasks ? Math.round((usage.failed / usage.tasks) * 1000) / 10 : 0;
  const top = members
    .filter((m) => m.monthCredits > 0)
    .sort((a, b) => b.monthCredits - a.monthCredits)
    .slice(0, 8);
  const maxTop = top[0]?.monthCredits ?? 1;
  const remaining = members.reduce((n, m) => n + m.creditBalance, 0);
  const channelIdSet = new Set(channels.map((c) => c.id));

  const kpis = [
    { label: "本月消耗额度", value: fmt(usage.credits), unit: "点" },
    { label: "累计生成任务", value: fmt(usage.tasks), unit: "次" },
    { label: "产出成片数量", value: fmt(usage.images), unit: "件" },
    { label: "任务失败率", value: String(failRate), unit: "%", warn: failRate >= 10 },
    { label: "团队剩余总额度", value: fmt(remaining), unit: "点" },
  ];

  return (
    <div className="flex flex-col gap-6">
      {/* 5-KPI 统一指标条（全宽无碎片感） */}
      <section
        aria-label="本月核心指标"
        className="grid grid-cols-2 divide-y divide-line overflow-hidden rounded-2xl border border-border bg-panel sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0"
      >
        {kpis.map((k) => (
          <div key={k.label} className="px-5 py-4">
            <div className="text-xs text-fg-3">{k.label}</div>
            <div className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${k.warn ? "text-danger" : "text-fg"}`}>
              {k.value}
              <span className="ml-1 text-xs font-normal text-fg-3">{k.unit}</span>
            </div>
          </div>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-[1.55fr_1fr]">
        <section className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-fg">按模型消耗分布</h2>
            <span className="text-xs text-fg-3 tabular-nums">{usage.byModel.length} 个模型</span>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-border bg-panel">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium text-fg-3">
                  <th className="px-5 py-3">渠道 / 模型</th>
                  <th className="px-4 py-3 text-right">任务数</th>
                  <th className="px-4 py-3 text-right">失败数 / 失败率</th>
                  <th className="px-5 py-3 text-right">消耗额度</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line tabular-nums">
                {usage.byModel.map((r) => {
                  const hasChannel = channelIdSet.has(r.provider);
                  return (
                    <tr key={`${r.provider}/${r.model}`} className="transition-colors hover:bg-hover">
                      <td className="px-5 py-3">
                        {hasChannel ? (
                          <Link href={`/admin?tab=models&channel=${r.provider}`} className="group inline-flex items-center gap-1">
                            <span className="text-fg-3">{providerName[r.provider] ?? r.provider.slice(0, 8)} / </span>
                            <span className="font-mono font-medium text-fg group-hover:underline">{r.model}</span>
                          </Link>
                        ) : (
                          <>
                            <span className="text-fg-3">{providerName[r.provider] ?? r.provider.slice(0, 8)} / </span>
                            <span className="font-mono font-medium text-fg">{r.model}</span>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right text-fg-2">{fmt(r.tasks)}</td>
                      <td className={`px-4 py-3 text-right ${r.failed ? "text-danger" : "text-fg-3"}`}>{fmt(r.failed)} / {r.tasks ? Math.round(r.failed * 1000 / r.tasks) / 10 : 0}%</td>
                      <td className="px-5 py-3 text-right font-semibold text-fg">{fmt(r.credits)}</td>
                    </tr>
                  );
                })}
                {usage.byModel.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-12 text-center text-fg-3">
                      本月还没有生成任务记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          {/* 真实模型渠道状态速览（直达 /admin?tab=models&channel=<id>） */}
          <section className="min-w-0">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">模型渠道状态</h2>
              <Link href="/admin?tab=models" className="inline-flex items-center gap-0.5 text-xs text-fg-3 transition-colors hover:text-fg">
                <span>全部配置</span>
                <ArrowUpRight className="size-3.5" />
              </Link>
            </div>
            <div className="rounded-2xl border border-border bg-panel p-2.5">
              {channels.length === 0 ? (
                <div className="py-8 text-center text-xs text-fg-3">尚未配置自定义模型渠道</div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {channels.map((ch) => {
                    const enabledCount = ch.models.filter((m) => m.enabled).length;
                    const dot = ch.keyBroken
                      ? "bg-danger"
                      : !ch.enabled
                        ? "bg-fg-3/50"
                        : ch.hasKey
                          ? "bg-success-text"
                          : "bg-amber-400";
                    return (
                      <Link
                        key={ch.id}
                        href={`/admin?tab=models&channel=${ch.id}`}
                        className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-xs transition-colors hover:bg-hover"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className={`size-2 shrink-0 rounded-full ${dot}`} />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-fg">{ch.name}</div>
                            <div className="mt-0.5 text-[11px] text-fg-3 tabular-nums">
                              {enabledCount}/{ch.models.length} 模型在线
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 rounded-full bg-pill px-2 py-0.5 text-[10.5px] text-fg-2">
                          {ch.keyBroken ? "Key 异常" : !ch.enabled ? "已停用" : ch.hasKey ? "运行中" : "待配 Key"}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <section className="min-w-0">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-fg">成员消耗排行</h2>
              <Link href="/admin?tab=members" className="inline-flex items-center gap-0.5 text-xs text-fg-3 transition-colors hover:text-fg">
                <span>管理额度</span>
                <ArrowUpRight className="size-3.5" />
              </Link>
            </div>
            <div className="rounded-2xl border border-border bg-panel p-5">
              {top.length === 0 ? (
                <p className="py-8 text-center text-xs text-fg-3">本月还没有成员消耗记录</p>
              ) : (
                <ul className="flex flex-col gap-3.5">
                  {top.map((m) => (
                    <li key={m.id} className="text-xs">
                      <div className="mb-1.5 flex items-center gap-2">
                        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-pill-active text-[10.5px] font-semibold text-fg">
                          {m.name.slice(0, 1)}
                        </span>
                        <span className="truncate font-medium text-fg">{m.name}</span>
                        <span className="flex-1" />
                        <span className="tabular-nums text-fg-2">{fmt(m.monthCredits)} 点</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-pill">
                        <div className="h-full rounded-full bg-cta-bg transition-[width]" style={{ width: `${Math.max(6, (m.monthCredits / maxTop) * 100)}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
