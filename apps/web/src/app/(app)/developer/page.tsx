import { activeProducts, activeTemplates, listApiTokens, listChannels, listMembers } from "@feiai/core";
import { buildOpenApi } from "@feiai/core/openapi";
import { headers } from "next/headers";
import { DeveloperScreen } from "@/components/developer/developer-screen";
import { originFrom } from "@/lib/api-v1";
import { requireUser } from "@/lib/session";
import { modelViews, toProductView } from "@/lib/views";
import { toApiTokenView } from "@/lib/view-model";

export const metadata = { title: "管理与 API · feiAI" };

export default async function DeveloperPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const isAdmin = user.role === "admin";
  const t = (await searchParams).tab;
  const tab = t === "docs" || t === "mcp" ? t : "tokens";
  const [hdrs, tokens, adminMeta, catalog] = await Promise.all([
    headers(),
    tab === "tokens" ? listApiTokens(user.id) : Promise.resolve([]),
    isAdmin ? Promise.all([listChannels(), listMembers()]) : Promise.resolve(null),
    tab === "docs" ? Promise.all([activeProducts(), activeTemplates(), modelViews(["scene", "white_bg", "video"])]) : null,
  ]);
  const origin = originFrom(hdrs);
  return (
    <DeveloperScreen
      tab={tab}
      isAdmin={isAdmin}
      counts={adminMeta ? { channels: adminMeta[0].length, members: adminMeta[1].length } : undefined}
      adminSubtitle={adminMeta ? `${adminMeta[1].filter(m => !m.disabled).length} 位活跃成员 · ${adminMeta[0].filter(c => c.enabled).length} 条渠道 · ${adminMeta[0].reduce((n,c) => n + (c.enabled ? c.models.filter(m => m.enabled).length : 0), 0)} 个在线模型` : undefined}
      playground={catalog ? {
        products: catalog[0].map((p) => ({ id: p.id, sku: p.sku, name: p.name, imageUrl: toProductView(p).imageUrl })),
        templates: catalog[1].map(({ id, name, tool }) => ({ id, name, tool })),
        models: catalog[2],
      } : undefined}
      origin={origin}
      tokens={tokens.map(toApiTokenView)}
      spec={tab === "docs" ? buildOpenApi(origin) : null}
    />
  );
}
