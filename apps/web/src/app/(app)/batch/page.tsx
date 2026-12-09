import { listBatches } from "@feiai/core";
import { BatchList } from "@/components/batch/batch-list";
import { requireUser } from "@/lib/session";
import { toBatchSummaryView } from "@/lib/views";

export default async function BatchListPage() {
  const user = await requireUser();
  return <BatchList batches={(await listBatches(user.id)).map(toBatchSummaryView)} />;
}
