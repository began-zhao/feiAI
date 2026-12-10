import { clearProductCutout, getProduct, requestCutout, setProductCutout } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { formImage } from "@/lib/form";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };
const idOf = async (params: Ctx["params"]) => z.uuid("无效的 id").parse((await params).id);

/** 重新自动抠图 */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  await apiUser();
  const id = await idOf(params);
  await requestCutout([id]);
  return NextResponse.json({ product: toProductView(await getProduct(id)) });
});

/** 上传自己做好的透明图（multipart：image，PNG / WebP 带透明通道） */
export const PUT = route(async (req: Request, { params }: Ctx) => {
  await apiUser();
  const id = await idOf(params);
  const image = (await formImage(await req.formData(), "image", true))!;
  return NextResponse.json({ product: toProductView(await setProductCutout(id, image)) });
});

/** 不用透明图，改用原图 */
export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  await apiUser();
  return NextResponse.json({ product: toProductView(await clearProductCutout(await idOf(params))) });
});
