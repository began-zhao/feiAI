import { listCanvases } from "@feiai/core";
import { CanvasList } from "@/components/canvas/canvas-list";
import { requireUser } from "@/lib/session";

export default async function CanvasListPage() {
  const user = await requireUser();
  const list = await listCanvases(user.id);
  return <CanvasList canvases={list.map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() }))} />;
}
