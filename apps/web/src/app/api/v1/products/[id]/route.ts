import { getProduct } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { v1 } from "@/lib/api-v1";
import { toV1Product } from "@/lib/v1-views";

export const GET = v1<{ id: string }>(async ({ origin }, { id }) => {
  const product = await getProduct(z.uuid("商品 id 无效").parse(id));
  return NextResponse.json({ product: toV1Product(product, origin) });
});
