import { MAX_BATCH_IMAGES, listWorkflows } from "@feiai/core";
import { asc, desc, getDb, inArray, products, templates } from "@feiai/db";
import { NewBatchForm } from "@/components/batch/new-batch-form";
import { requireUser } from "@/lib/session";
import { modelViews, toProductView, toTemplateView, toWorkflowView } from "@/lib/views";

export default async function NewBatchPage({ searchParams }: { searchParams: Promise<{ workflow?: string }> }) {
  const user = await requireUser();
  const { workflow } = await searchParams;
  const db = getDb();
  const [productRows, templateRows, workflowRows, models] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    db
      .select()
      .from(templates)
      .where(inArray(templates.tool, ["scene", "white_bg"]))
      .orderBy(asc(templates.sortOrder)),
    listWorkflows(user.id),
    // 工作流里的生成节点可能是自由生成，模型列表要全
    modelViews(["scene", "white_bg", "free"]),
  ]);

  return (
    <NewBatchForm
      products={productRows.map(toProductView)}
      templates={templateRows.map(toTemplateView)}
      models={models}
      workflows={workflowRows.map(toWorkflowView)}
      initialWorkflowId={typeof workflow === "string" ? workflow : undefined}
      balance={user.creditBalance}
      maxImages={MAX_BATCH_IMAGES}
    />
  );
}
