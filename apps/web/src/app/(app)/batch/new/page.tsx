import { MAX_BATCH_IMAGES, modelsForTool } from "@feiai/core";
import { asc, desc, getDb, inArray, products, templates } from "@feiai/db";
import { NewBatchForm } from "@/components/batch/new-batch-form";
import { requireUser } from "@/lib/session";
import type { ModelView } from "@/lib/types";
import { toProductView, toTemplateView } from "@/lib/views";

export default async function NewBatchPage() {
  const user = await requireUser();
  const db = getDb();
  const [productRows, templateRows] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    db
      .select()
      .from(templates)
      .where(inArray(templates.tool, ["scene", "white_bg"]))
      .orderBy(asc(templates.sortOrder)),
  ]);

  const models = new Map<string, ModelView>();
  for (const tool of ["scene", "white_bg"] as const) {
    for (const m of modelsForTool(tool)) {
      models.set(`${m.providerId}::${m.id}`, {
        providerId: m.providerId,
        providerName: m.providerName,
        id: m.id,
        name: m.name,
        tools: m.tools,
        creditsPerImage: m.creditsPerImage,
      });
    }
  }

  return (
    <NewBatchForm
      products={productRows.map(toProductView)}
      templates={templateRows.map(toTemplateView)}
      models={[...models.values()]}
      balance={user.creditBalance}
      maxImages={MAX_BATCH_IMAGES}
    />
  );
}
