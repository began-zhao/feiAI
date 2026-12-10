import { lookupProducts, productLookupSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

/** 批量导入预览：查哪些 SKU 已存在（不区分大小写）。 */
export const POST = route(async (req: Request) => {
  await apiUser();
  const { skus } = productLookupSchema.parse(await req.json());
  return NextResponse.json({ products: await lookupProducts(skus) });
});
