import { activeProducts, activeTemplates, listTasks } from "@feiai/core";
import { Studio } from "@/components/studio/studio";
import { requireUser } from "@/lib/session";
import { toProductView, toTaskView, toTemplateView, modelViews } from "@/lib/views";

export default async function StudioPage() {
  const user = await requireUser();
  const [productRows, templateRows, taskRows] = await Promise.all([activeProducts(), activeTemplates(), listTasks(user.id, 30)]);

  return (
    <Studio
      products={productRows.map(toProductView)}
      templates={templateRows.map(toTemplateView)}
      models={await modelViews(["scene", "white_bg", "free", "video"])}
      initialTasks={taskRows.map(toTaskView)}
    />
  );
}
