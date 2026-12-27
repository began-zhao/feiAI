import { eq, getDb, products, results, tasks } from "@feiai/db";
import { resolveEditSource, saveLocalImages } from "@feiai/core";
import { localBody, localSpec } from "@/lib/local-edit";
import { HttpError } from "@/lib/http";

export async function saveImages(req: Request, userId: string, apiTokenId?: string) {
  const form = await req.formData();
  const body = localBody.parse(JSON.parse(String(form.get("body"))));
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (!files.length || files.length > 36) throw new HttpError(400, "请选择 1–36 张图片");
  const original = await resolveEditSource(userId, body.source, true);
  if (body.step.tool === "replace" && body.replacement) {
    const [product] = await getDb()
      .select()
      .from(products)
      .where(eq(products.cutoutImageKey, body.replacement.slice("/api/files/".length)));
    if (!product || product.archivedAt) throw new HttpError(400, "替换商品已变更，请重新选择");
    original.productId = product.id;
  }
  const saved = await saveLocalImages(userId, files, !!original.generated);
  const task = await getDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(tasks)
      .values({ ...localSpec(body, original, saved), userId, apiTokenId, status: "succeeded", finishedAt: new Date() })
      .returning();
    const output = await tx
      .insert(results)
      .values(saved.map((file, index) => ({ ...file, taskId: row!.id, index, type: "image" as const })))
      .returning();
    return { ...row!, results: output.sort((a, b) => a.index - b.index) };
  });
  return task;
}
