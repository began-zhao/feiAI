import { listLayouts } from "@feiai/core";
import { LayoutList } from "@/components/layout/layout-list";
import { requireUser } from "@/lib/session";
import { toLayoutSummaryView } from "@/lib/views";

export default async function LayoutsPage() {
  const user = await requireUser();
  return <LayoutList layouts={(await listLayouts(user)).map(toLayoutSummaryView)} />;
}
