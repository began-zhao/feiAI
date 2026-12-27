import { AppError, EXPORT_PRESETS } from "@feiai/core";
import { notFound } from "next/navigation";
import { BatchReview } from "@/components/batch/batch-review";
import { requireUser } from "@/lib/session";
import { loadBatchView } from "@/lib/views";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BatchPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  try {
    return <BatchReview key={id} initial={await loadBatchView(user.id, id)} presets={EXPORT_PRESETS} />;
  } catch (err) {
    if (err instanceof AppError && err.code === "not_found") notFound();
    throw err;
  }
}
