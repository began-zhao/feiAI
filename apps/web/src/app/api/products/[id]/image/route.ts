import { setProductImage } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { formImage } from "@/lib/form";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };

/** 换商品原图（multipart：image）。开了自动抠图会重新抠。 */
export const PUT = route(async (req: Request, { params }: Ctx) => {
  await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const image = (await formImage(await req.formData(), "image", true))!;
  return NextResponse.json({ product: toProductView(await setProductImage(id, image)) });
});
