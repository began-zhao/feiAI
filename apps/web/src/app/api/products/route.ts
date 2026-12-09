import { createProductSchema, extForMime, getStorage, isAllowedUploadMime } from "@feiai/core";
import { desc, eq, getDb, products } from "@feiai/db";
import { NextResponse } from "next/server";
import { handleError, jsonError } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export async function GET() {
  try {
    await apiUser();
    const rows = await getDb().select().from(products).orderBy(desc(products.createdAt));
    return NextResponse.json({ products: rows.map(toProductView) });
  } catch (err) {
    return handleError(err);
  }
}

/** multipart/form-data：sku、name、category、sellingPoints（逗号或换行分隔）、image（可选）。 */
export async function POST(req: Request) {
  try {
    const user = await apiUser();
    const form = await req.formData();
    const str = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : undefined;
    };
    const body = createProductSchema.parse({
      sku: str("sku"),
      name: str("name"),
      category: str("category") || undefined,
      sellingPoints: (str("sellingPoints") ?? "")
        .split(/[,，、\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    });

    const image = form.get("image");
    const file = image instanceof File && image.size > 0 ? image : null;
    if (file) {
      if (!isAllowedUploadMime(file.type)) return jsonError("图片只支持 PNG、JPG、WebP", 400);
      if (file.size > MAX_IMAGE_BYTES) return jsonError("图片不能超过 10MB", 400);
    }

    const db = getDb();
    const [dup] = await db.select({ id: products.id }).from(products).where(eq(products.sku, body.sku));
    if (dup) return jsonError(`SKU ${body.sku} 已存在`, 409);

    const [product] = await db.insert(products).values({ ...body, createdBy: user.id }).returning();
    if (file) {
      const key = `products/${product!.id}/original.${extForMime(file.type)}`;
      await getStorage().put(key, Buffer.from(await file.arrayBuffer()), file.type);
      await db.update(products).set({ originalImageKey: key, updatedAt: new Date() }).where(eq(products.id, product!.id));
      product!.originalImageKey = key;
    }
    return NextResponse.json({ product: toProductView(product!) }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
