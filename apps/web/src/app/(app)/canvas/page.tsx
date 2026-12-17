import { redirect } from "next/navigation";

/** 画布与团队工作流已统一收口至「资产中心 → 画布项目」，保留 /canvas 路由重定向兼容旧书签。 */
export default async function CanvasListPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab = (await searchParams).tab === "workflows" ? "workflows" : "mine";
  redirect(tab === "workflows" ? "/assets?tab=canvases&sub=workflows" : "/assets?tab=canvases");
}
