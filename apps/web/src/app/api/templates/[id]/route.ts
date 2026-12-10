import { updateTemplate, updateTemplateSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTemplateView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };

/** JSON：name、prompt、swatch、archived、move（up / down，只有管理员）任意组合。 */
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const row = await updateTemplate(user, id, updateTemplateSchema.parse(await req.json()));
  return NextResponse.json({ template: toTemplateView(row) });
});
