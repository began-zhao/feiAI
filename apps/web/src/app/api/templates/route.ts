import { createTemplate, createTemplateSchema, listTemplates } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTemplateRowView, toTemplateView } from "@/lib/views";

/** 全部模板（包括已归档的），带作者和能否编辑。 */
export const GET = route(async () => {
  const user = await apiUser();
  return NextResponse.json({ templates: (await listTemplates(user)).map(toTemplateRowView) });
});

/** JSON：tool（scene / white_bg / video）、name、prompt、swatch（可选，两个 #RRGGBB） */
export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const row = await createTemplate(user, createTemplateSchema.parse(await req.json()));
  return NextResponse.json({ template: toTemplateView(row) }, { status: 201 });
});
