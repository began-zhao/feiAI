import { createProduct, createProductSchema, listProducts, productQuerySchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { formImage, formText, splitPoints } from "@/lib/form";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

/** ?q=&category=&filter=all|no_image|cutout_failed|archived&cursor=&limit= */
export const GET = route(async (req: Request) => {
  await apiUser();
  const query = productQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const page = await listProducts(query);
  return NextResponse.json({ products: page.items.map(toProductView), next: page.next });
});

/** multipart/form-data：sku、name、category、sellingPoints（逗号或换行分隔）、image（可选）。 */
export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const form = await req.formData();
  const body = createProductSchema.parse({
    sku: formText(form, "sku"),
    name: formText(form, "name"),
    category: formText(form, "category") || undefined,
    sellingPoints: splitPoints(formText(form, "sellingPoints")),
  });
  const product = await createProduct(user.id, body, await formImage(form, "image"));
  return NextResponse.json({ product: toProductView(product) }, { status: 201 });
});
