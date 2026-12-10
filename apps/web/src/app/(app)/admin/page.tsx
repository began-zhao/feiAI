import { channelStats, listAllApiTokens, listChannels, listMembers, listProviders, mockProvider, protocolOptions, usageOverview } from "@feiai/core";
import { AdminScreen } from "@/components/admin/admin-screen";
import { requireAdmin } from "@/lib/session";
import { toAdminApiTokenView } from "@/lib/view-model";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const admin = await requireAdmin();
  const t = (await searchParams).tab;
  const tab = t === "members" || t === "models" || t === "tokens" ? t : "overview";
  const [usage, members, channels, providers, tokens, stats] = await Promise.all([
    usageOverview(),
    listMembers(),
    listChannels(),
    listProviders(),
    tab === "tokens" ? listAllApiTokens() : Promise.resolve([]),
    tab === "models" ? channelStats() : Promise.resolve([]),
  ]);
  const providerName: Record<string, string> = Object.fromEntries([
    ["volcengine", "火山方舟"],
    [mockProvider.id, mockProvider.name],
    ...providers.map((p) => [p.id, p.name]),
    ...channels.map((c) => [c.id, c.name]),
  ]);

  return (
    <AdminScreen
      tab={tab}
      selfId={admin.id}
      usage={{ ...usage, since: usage.since.toISOString() }}
      members={members.map((m) => ({ ...m, lastLoginAt: m.lastLoginAt?.toISOString() ?? null }))}
      providerName={providerName}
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
      stats={stats}
      protocols={protocolOptions()}
      secretReady={(process.env.FEIAI_SECRET ?? "").length >= 16}
      envChannel={process.env.ARK_API_KEY ? { model: process.env.ARK_IMAGE_MODEL || "doubao-seedream-4-0-250828" } : null}
      mockVisible={providers.some((p) => p.id === mockProvider.id)}
      tokens={tokens.map(toAdminApiTokenView)}
    />
  );
}
