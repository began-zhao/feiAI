import { clearTemplateCover, setTemplateCover } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { formImage } from "@/lib/form";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTemplateView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };
const idOf = async (params: Ctx["params"]) => z.uuid("无效的 id").parse((await params).id);

/** 上传封面（multipart：image），裁成 3:4 */
export const PUT = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const image = (await formImage(await req.formData(), "image", true))!;
  return NextResponse.json({ template: toTemplateView(await setTemplateCover(user, await idOf(params), image)) });
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  return NextResponse.json({ template: toTemplateView(await clearTemplateCover(user, await idOf(params))) });
});
