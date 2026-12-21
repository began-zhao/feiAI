import { activeProducts, activeTemplates } from "@feiai/core";
import { SkillsScreen } from "@/components/library/skills";
import { requireUser } from "@/lib/session";
import { toProductView, toTemplateView, modelViews } from "@/lib/views";

export default async function SkillsPage() {
  await requireUser();
  const [products, templates, models] = await Promise.all([
    activeProducts(),
    activeTemplates(),
    modelViews(["scene", "white_bg", "free", "video"]),
  ]);
  return <SkillsScreen products={products.map(toProductView)} templates={templates.map(toTemplateView)} models={models} />;
}
