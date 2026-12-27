import { and, eq, getDb, products, productReferences, results, tasks } from "@feiai/db";
import { fileUrl, inspectImage, getStorage } from "@feiai/core";
import { referenceSchema } from "@feiai/core/validation";
import { z } from "zod";
import { formImage } from "@/lib/form";
import { HttpError } from "@/lib/http";

export async function readReferences(id: string, origin?: string) {
  const rows = await getDb()
    .select()
    .from(productReferences)
    .where(eq(productReferences.productId, id))
    .orderBy(productReferences.createdAt, productReferences.id);
  return Response.json({
    items: rows.map((r) => ({
      id: r.id,
      angle: r.angle,
      url: origin ? origin + "/api/v1/files/" + r.storageKey : fileUrl(r.storageKey),
      result: r.resultId ?? undefined,
    })),
  });
}
export async function addReference(req: Request, productId: string, userId: string) {
  const db = getDb();
  const [product] = await db.select().from(products).where(eq(products.id, productId));
  if (!product || product.archivedAt) throw new HttpError(404, "商品不可用");
  const form = await req.formData();
  const body = referenceSchema.parse(Object.fromEntries(form));
  let storageKey: string;
  if (body.result) {
    const [r] = await db
      .select({ input: tasks.input, key: results.storageKey, type: results.type })
      .from(results)
      .innerJoin(tasks, eq(tasks.id, results.taskId))
      .where(eq(results.id, body.result));
    if (!r?.key || r.type !== "image" || r.input.productId !== productId) throw new HttpError(400, "请选择当前商品的图片");
    storageKey = r.key;
  } else {
    const file = (await formImage(form, "image", true))!;
    const info = await inspectImage(file.data);
    storageKey = "products/" + productId + "/refs/" + crypto.randomUUID() + "." + info.ext;
    await getStorage().put(storageKey, file.data, info.mime);
  }
  await db
    .insert(productReferences)
    .values({ productId, angle: body.angle, storageKey, resultId: body.result, addedBy: userId })
    .onConflictDoNothing();
  return Response.json({ ok: true }, { status: 201 });
}
export async function removeReference(req: Request, pid: string) {
  const id = z.uuid().parse(new URL(req.url).searchParams.get("ref"));
  await getDb()
    .delete(productReferences)
    .where(and(eq(productReferences.id, id), eq(productReferences.productId, pid)));
  return Response.json({ ok: true });
}
