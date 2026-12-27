import { AppError, EXPORT_PRESETS, canvasTaskIds, getCanvas, workflowsForCanvas } from "@feiai/core";
import { MAX_HISTORY, isGenKind } from "@feiai/core/canvas-graph";
import { asc, desc, getDb, products, templates } from "@feiai/db";
import { notFound } from "next/navigation";
import { CanvasEditor } from "@/components/canvas/editor";
import { requireUser } from "@/lib/session";
import { modelViews, toProductView, toTemplateView } from "@/lib/views";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CanvasPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  let canvas;
  try {
    canvas = await getCanvas(user.id, id);
  } catch (err) {
    if (err instanceof AppError && err.code === "not_found") notFound();
    throw err;
  }

  const db = getDb();
  const [productRows, templateRows, history, flows] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    // 包括已归档的商品和模板：节点可能引用着，选择器里只列没归档的
    db.select().from(templates).orderBy(asc(templates.sortOrder), asc(templates.createdAt)),
    canvasTaskIds(user.id, id),
    workflowsForCanvas(user.id, id),
  ]);

  // 运行后没来得及保存就关掉页面时，节点会漏掉最近的任务；以任务表为准补回来
  const nodes = canvas.graph.nodes.map((n) => {
    const ran = history.get(n.id);
    if (!isGenKind(n.type) || !ran) return n;
    const own = Array.isArray(n.data.taskIds) ? (n.data.taskIds as string[]) : [];
    const missing = ran.filter((t) => !own.includes(t));
    if (missing.length === 0) return n;
    return { ...n, data: { ...n.data, taskIds: [...own, ...missing].slice(-MAX_HISTORY), cursor: undefined } };
  });

  const workflow = flows.find(w => !w.scope) ?? null;
  return (
    <CanvasEditor
      groupWorkflows={flows.filter(w => w.scope).map(({scope, id, name, description, version, form, graph}) => ({scope, id, name, description, version, form, graph}))}
      canvas={{ id: canvas.id, name: canvas.name, graph: { ...canvas.graph, nodes } }}
      products={productRows.map(toProductView)}
      templates={templateRows.map((t) => ({ ...toTemplateView(t), prompt: t.prompt }))}
      models={await modelViews(["scene", "white_bg", "free", "edit", "video"])}
      presets={EXPORT_PRESETS}
      workflow={
        workflow && {
          id: workflow.id,
          name: workflow.name,
          description: workflow.description,
          version: workflow.version,
          form: workflow.form,
          graph: workflow.graph,
        }
      }
    />
  );
}
