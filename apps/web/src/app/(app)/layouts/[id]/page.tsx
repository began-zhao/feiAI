import { AppError, canEditLayout, fileUrl, getLayout } from "@feiai/core";
import { desc, eq, getDb, products, results, users } from "@feiai/db";
import { docFonts } from "@feiai/core/layout";
import { notFound } from "next/navigation";
import { LayoutEditor } from "@/components/layout/editor";
import { requireUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LayoutPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let layout;
  try {
    layout = await getLayout(id);
  } catch (err) {
    if (err instanceof AppError && err.code === "not_found") notFound();
    throw err;
  }
  const db = getDb();
  const [productRows, [author], sampleResult] = await Promise.all([
    db.select().from(products).orderBy(desc(products.createdAt)),
    db.select({ name: users.name }).from(users).where(eq(users.id, layout.userId)),
    layout.sample.resultId
      ? db.select({ key: results.storageKey }).from(results).where(eq(results.id, layout.sample.resultId)).then((r) => r[0])
      : Promise.resolve(undefined),
  ]);
  return (
    <>
      {/* 字体文件较大（每个约 1.5MB），和页面一起开始下载，不等前端代码加载完 */}
      {docFonts(layout.doc).map((f) => (
        <link key={f} rel="preload" href={`/api/fonts/${f}`} as="fetch" crossOrigin="anonymous" />
      ))}
      <LayoutEditor
        layout={{
          id: layout.id,
          name: layout.name,
          doc: layout.doc,
          sample: layout.sample,
          sampleMainUrl: fileUrl(sampleResult?.key),
          canEdit: canEditLayout(user, layout),
          author: author?.name ?? "",
        }}
        products={productRows.map(toProductView)}
      />
    </>
  );
}
