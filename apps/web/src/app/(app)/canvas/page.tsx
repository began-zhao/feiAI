import { listCanvases, listWorkflows } from "@feiai/core";
import { CanvasList } from "@/components/canvas/canvas-list";
import { requireUser } from "@/lib/session";
import { toWorkflowView } from "@/lib/views";

export default async function CanvasListPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const tab = (await searchParams).tab === "workflows" ? "workflows" : "mine";
  const [list, workflows] = await Promise.all([listCanvases(user.id), listWorkflows(user.id)]);
  return (
    <CanvasList
      canvases={list.map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() }))}
      workflows={workflows.map(toWorkflowView)}
      tab={tab}
      isAdmin={user.role === "admin"}
    />
  );
}
