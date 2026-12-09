import { MAX_BATCH_IMAGES } from "@feiai/core";
import { asc, desc, getDb, inArray, products, templates } from "@feiai/db";
import { NewBatchForm } from "@/components/batch/new-batch-form";
import { requireUser } from "@/lib/session";
import { toProductView, toTemplateView, modelViews } from "@/lib/views";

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

  return (
    <NewBatchForm
      products={productRows.map(toProductView)}
      templates={templateRows.map(toTemplateView)}
      models={await modelViews(["scene", "white_bg"])}
      balance={user.creditBalance}
      maxImages={MAX_BATCH_IMAGES}
    />
  );
}
