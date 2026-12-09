import { listChannels, listMembers, listProviders, mockProvider, protocolOptions, usageOverview } from "@feiai/core";
import Link from "next/link";
import { Channels } from "@/components/admin/channels";
import { Members } from "@/components/admin/members";
import { requireAdmin } from "@/lib/session";

const fmt = (n: number) => n.toLocaleString("zh-CN");

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const admin = await requireAdmin();
  const t = (await searchParams).tab;
  const tab = t === "members" || t === "models" ? t : "overview";
  const [usage, members, channels, providers] = await Promise.all([usageOverview(), listMembers(), listChannels(), listProviders()]);
  // 用量表里显示渠道名称；已删除的渠道只能显示 id
  const providerName = new Map<string, string>([
    ["volcengine", "火山方舟"],
    [mockProvider.id, mockProvider.name],
    ...providers.map((p) => [p.id, p.name] as [string, string]),
    ...channels.map((c) => [c.id, c.name] as [string, string]),
  ]);

  const tabCls = (active: boolean) =>
    `inline-flex h-8 items-center rounded-lg px-3 text-[13px] transition-colors duration-150 ${
      active ? "bg-selected text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
    }`;

  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <h1 className="text-[22px] font-semibold tracking-tight">管理后台</h1>
      <p className="mt-1 text-[13px] text-fg-3">
        本月（{usage.since.toLocaleDateString("zh-CN")} 起）· {members.length} 名成员
      </p>

      <nav aria-label="后台分区" className="mt-5 mb-6 flex gap-1 border-b border-line pb-3">
        <Link href="/admin" className={tabCls(tab === "overview")} aria-current={tab === "overview" ? "page" : undefined}>
          用量概览
        </Link>
        <Link href="/admin?tab=members" className={tabCls(tab === "members")} aria-current={tab === "members" ? "page" : undefined}>
          成员与额度
        </Link>
        <Link href="/admin?tab=models" className={tabCls(tab === "models")} aria-current={tab === "models" ? "page" : undefined}>
          模型渠道
        </Link>
      </nav>

      {tab === "overview" ? (
        <Overview usage={usage} members={members} providerName={providerName} />
      ) : tab === "models" ? (
        <Channels
          channels={channels.map((c) => ({
            id: c.id,
            name: c.name,
            protocol: c.protocol,
            baseUrl: c.baseUrl,
            apiKeyHint: c.apiKeyHint,
            hasKey: c.hasKey,
            keyBroken: c.keyBroken,
            enabled: c.enabled,
            models: c.models.map((m) => ({
              id: m.id,
              model: m.model,
              name: m.name,
              tools: m.tools,
              creditsPerImage: m.creditsPerImage,
              supportsReference: m.supportsReference,
              enabled: m.enabled,
            })),
          }))}
          protocols={protocolOptions()}
          secretReady={(process.env.FEIAI_SECRET ?? "").length >= 16}
          envChannel={process.env.ARK_API_KEY ? { model: process.env.ARK_IMAGE_MODEL || "doubao-seedream-4-0-250828" } : null}
          mockVisible={providers.some((p) => p.id === mockProvider.id)}
        />
      ) : (
        <Members
          selfId={admin.id}
          members={members.map((m) => ({ ...m, lastLoginAt: m.lastLoginAt?.toISOString() ?? null }))}
        />
      )}
    </main>
  );
}

function Overview({
  usage,
  members,
  providerName,
}: {
  usage: Awaited<ReturnType<typeof usageOverview>>;
  members: Awaited<ReturnType<typeof listMembers>>;
  providerName: Map<string, string>;
}) {
  const failRate = usage.tasks ? Math.round((usage.failed / usage.tasks) * 1000) / 10 : 0;
  const top = members
    .filter((m) => m.monthCredits > 0)
    .sort((a, b) => b.monthCredits - a.monthCredits)
    .slice(0, 8);
  const maxTop = top[0]?.monthCredits ?? 1;
  const remaining = members.reduce((n, m) => n + m.creditBalance, 0);

  const kpis = [
    { label: "消耗额度", value: fmt(usage.credits), unit: "点" },
    { label: "生成任务", value: fmt(usage.tasks), unit: "个" },
    { label: "产出图片", value: fmt(usage.images), unit: "张" },
    { label: "失败率", value: String(failRate), unit: "%", warn: failRate >= 10 },
    { label: "成员剩余额度", value: fmt(remaining), unit: "点" },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="本月指标" className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-xl border border-line bg-card px-4 py-3.5">
            <div className="text-xs text-fg-3">{k.label}</div>
            <div className={`mt-1.5 text-[24px] font-semibold tabular-nums tracking-tight ${k.warn ? "text-danger" : ""}`}>
              {k.value}
              <span className="ml-1 text-xs font-normal text-fg-3">{k.unit}</span>
            </div>
          </div>
        ))}
      </section>

      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <section className="min-w-0">
          <h2 className="mb-3 text-sm font-semibold">按模型</h2>
          <div className="overflow-x-auto rounded-2xl border border-line">
            <table className="w-full min-w-[520px] text-left text-[12.5px]">
              <thead className="bg-panel text-xs text-fg-2">
                <tr>
                  <th className="px-4 py-2.5 font-medium">供应商 / 模型</th>
                  <th className="px-4 py-2.5 text-right font-medium">任务</th>
                  <th className="px-4 py-2.5 text-right font-medium">失败</th>
                  <th className="px-4 py-2.5 text-right font-medium">消耗额度</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {usage.byModel.map((r) => (
                  <tr key={`${r.provider}/${r.model}`} className="border-t border-line">
                    <td className="px-4 py-3">
                      <span className="text-fg-3">{providerName.get(r.provider) ?? r.provider.slice(0, 8)} / </span>
                      {r.model}
                    </td>
                    <td className="px-4 py-3 text-right">{fmt(r.tasks)}</td>
                    <td className={`px-4 py-3 text-right ${r.failed ? "text-danger" : "text-fg-3"}`}>{fmt(r.failed)}</td>
                    <td className="px-4 py-3 text-right">{fmt(r.credits)}</td>
                  </tr>
                ))}
                {usage.byModel.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-12 text-center text-fg-3">
                      本月还没有生成任务
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="min-w-0">
          <h2 className="mb-3 text-sm font-semibold">成员用量 Top {top.length || ""}</h2>
          <div className="rounded-2xl border border-line p-4">
            {top.length === 0 ? (
              <p className="py-8 text-center text-[12.5px] text-fg-3">本月还没有消耗</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {top.map((m) => (
                  <li key={m.id} className="text-[12.5px]">
                    <div className="mb-1.5 flex items-baseline gap-2">
                      <span className="truncate">{m.name}</span>
                      <span className="flex-1" />
                      <span className="tabular-nums text-fg-2">{fmt(m.monthCredits)}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-control">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${(m.monthCredits / maxTop) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
