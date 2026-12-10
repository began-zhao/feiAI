import { listProducts, productQuerySchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { v1 } from "@/lib/api-v1";
import { toV1Product } from "@/lib/v1-views";

/** 搜索商品库（团队共享）。q 匹配 SKU 和名称；next 不为空时用 cursor=next 取下一页。 */
export const GET = v1(async ({ req, origin }) => {
  const sp = new URL(req.url).searchParams;
  const q = productQuerySchema.parse({
    q: sp.get("q") ?? undefined,
    category: sp.get("category") ?? undefined,
    filter: sp.get("archived") === "true" ? "archived" : "all",
    cursor: sp.get("cursor") ?? undefined,
    limit: sp.get("limit") ?? 50,
  });
  const page = await listProducts(q);
  return NextResponse.json({ products: page.items.map((p) => toV1Product(p, origin)), next: page.next });
});
