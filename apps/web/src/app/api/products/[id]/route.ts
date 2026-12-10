import { getProduct, updateProduct, updateProductSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };
const idOf = async (params: Ctx["params"]) => z.uuid("无效的 id").parse((await params).id);

export const GET = route(async (_req: Request, { params }: Ctx) => {
  await apiUser();
  return NextResponse.json({ product: toProductView(await getProduct(await idOf(params))) });
});

/** JSON：sku、name、category、sellingPoints、archived 任意组合。 */
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  await apiUser();
  const patch = updateProductSchema.parse(await req.json());
  return NextResponse.json({ product: toProductView(await updateProduct(await idOf(params), patch)) });
});
