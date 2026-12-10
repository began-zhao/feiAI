import { MAX_BATCH_IMAGES, activeProducts, listWorkflows } from "@feiai/core";
import { asc, getDb, templates } from "@feiai/db";
import { NewBatchForm } from "@/components/batch/new-batch-form";
import { requireUser } from "@/lib/session";
import { modelViews, toProductView, toTemplateView, toWorkflowView } from "@/lib/views";

export default async function NewBatchPage({ searchParams }: { searchParams: Promise<{ workflow?: string }> }) {
  const user = await requireUser();
  const { workflow } = await searchParams;
  const db = getDb();
  const [productRows, templateRows, workflowRows, models] = await Promise.all([
    activeProducts(),
    // 模板矩阵按工具筛选；工作流里的视频节点要用镜头模板，这里全部带上（包括已归档的：工作流的默认值可能是它）
    db.select().from(templates).orderBy(asc(templates.sortOrder), asc(templates.createdAt)),
    listWorkflows(user.id),
    // 工作流里的生成节点可能是自由生成，模型列表要全
    modelViews(["scene", "white_bg", "free", "video"]),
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
