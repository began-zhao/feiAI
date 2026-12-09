import { listTasks } from "@feiai/core";
import { asc, desc, getDb, products, templates } from "@feiai/db";
import { Studio } from "@/components/studio/studio";
import { requireUser } from "@/lib/session";
import { toProductView, toTaskView, toTemplateView, modelViews } from "@/lib/views";

export default async function StudioPage() {
  const user = await requireUser();
  const db = getDb();
  const [productRows, templateRows, taskRows] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    db.select().from(templates).orderBy(asc(templates.sortOrder)),
    listTasks(user.id, 30),
  ]);

  return (
    <Studio
      products={productRows.map(toProductView)}
      templates={templateRows.map(toTemplateView)}
      models={await modelViews(["scene", "white_bg", "free", "video"])}
      initialTasks={taskRows.map(toTaskView)}
    />
  );
}
