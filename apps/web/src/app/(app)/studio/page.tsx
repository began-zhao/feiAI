import { listTasks, modelsForTool } from "@feiai/core";
import { asc, desc, getDb, products, templates } from "@feiai/db";
import { Studio } from "@/components/studio/studio";
import { getCurrentUser } from "@/lib/session";
import type { ModelView } from "@/lib/types";
import { toProductView, toTaskView, toTemplateView } from "@/lib/views";

export default async function StudioPage() {
  const user = await getCurrentUser();
  const db = getDb();
  const [productRows, templateRows, taskRows] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    db.select().from(templates).orderBy(asc(templates.sortOrder)),
    listTasks(user.id, 30),
  ]);

  // 每个模型只出现一次，tools 字段记录它支持哪些工具
  const models = new Map<string, ModelView>();
  for (const tool of ["scene", "white_bg", "free"] as const) {
    for (const m of modelsForTool(tool)) {
      const key = `${m.providerId}::${m.id}`;
      models.set(key, {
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
    <Studio
      products={productRows.map(toProductView)}
      templates={templateRows.map(toTemplateView)}
      models={[...models.values()]}
      initialTasks={taskRows.map(toTaskView)}
    />
  );
}
