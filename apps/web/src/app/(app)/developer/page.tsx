import { listApiTokens, listChannels, listMembers } from "@feiai/core";
import { buildOpenApi } from "@feiai/core/openapi";
import { headers } from "next/headers";
import { DeveloperScreen } from "@/components/developer/developer-screen";
import { originFrom } from "@/lib/api-v1";
import { requireUser } from "@/lib/session";
import { toApiTokenView } from "@/lib/view-model";

export const metadata = { title: "管理与 API · feiAI" };

export default async function DeveloperPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const isAdmin = user.role === "admin";
  const t = (await searchParams).tab;
  const tab = t === "docs" || t === "mcp" ? t : "tokens";
  const [hdrs, tokens, adminMeta] = await Promise.all([
    headers(),
    tab === "tokens" ? listApiTokens(user.id) : Promise.resolve([]),
    isAdmin ? Promise.all([listChannels(), listMembers()]) : Promise.resolve(null),
  ]);
  const origin = originFrom(hdrs);
  return (
    <DeveloperScreen
      tab={tab}
      isAdmin={isAdmin}
      counts={adminMeta ? { channels: adminMeta[0].length, members: adminMeta[1].length } : undefined}
      origin={origin}
      tokens={tokens.map(toApiTokenView)}
      spec={tab === "docs" ? buildOpenApi(origin) : null}
    />
  );
}
