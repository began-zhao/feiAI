import { listTemplates } from "@feiai/core";
import { TemplatesScreen } from "@/components/templates/templates-screen";
import { requireUser } from "@/lib/session";
import { toTemplateRowView } from "@/lib/views";

export default async function TemplatesPage() {
  const user = await requireUser();
  const rows = await listTemplates(user);
  return <TemplatesScreen templates={rows.map(toTemplateRowView)} isAdmin={user.role === "admin"} />;
}
