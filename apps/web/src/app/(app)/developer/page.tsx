import { listApiTokens } from "@feiai/core";
import { buildOpenApi } from "@feiai/core/openapi";
import { headers } from "next/headers";
import { DeveloperScreen } from "@/components/developer/developer-screen";
import { originFrom } from "@/lib/api-v1";
import { requireUser } from "@/lib/session";
import { toApiTokenView } from "@/lib/view-model";

export const metadata = { title: "API 与 MCP · feiAI" };

export default async function DeveloperPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const t = (await searchParams).tab;
  const tab = t === "docs" || t === "mcp" ? t : "tokens";
  const origin = originFrom(await headers());
  const tokens = tab === "tokens" ? (await listApiTokens(user.id)).map(toApiTokenView) : [];
  return <DeveloperScreen tab={tab} origin={origin} tokens={tokens} spec={tab === "docs" ? buildOpenApi(origin) : null} />;
}
