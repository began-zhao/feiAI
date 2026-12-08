import { desc, getDb, products } from "@feiai/db";
import { NewProductButton } from "@/components/products/new-product";
import { ProductThumb } from "@/components/product-thumb";
import { toProductView } from "@/lib/views";

export default async function ProductsPage() {
  const rows = (await getDb().select().from(products).orderBy(desc(products.createdAt))).map(toProductView);
  const withoutImage = rows.filter((p) => !p.imageUrl).length;

  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">商品库</h1>
          <p className="mt-1 text-[13px] text-fg-3">
            {rows.length} 个商品{withoutImage ? ` · ${withoutImage} 个未上传商品图` : ""}
          </p>
        </div>
        <NewProductButton />
      </div>

      {rows.length === 0 ? (
        <div className="grid place-items-center rounded-2xl border border-dashed border-border py-24 text-[13px] text-fg-2">
          还没有商品，点右上角「新建商品」
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-4">
          {rows.map((p) => (
            <li key={p.id} className="rounded-xl border border-line bg-card p-1.5">
              <ProductThumb product={p} className="aspect-square w-full rounded-[10px]" />
              <div className="px-1 pt-2.5 pb-1">
                <div className="truncate text-[13px] font-medium">{p.name}</div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <span className="text-[11.5px] text-fg-3">{p.sku}</span>
                  <span className="flex-1" />
                  <span
                    className={`inline-flex h-[22px] items-center rounded-md px-1.5 text-[11px] ${
                      p.imageUrl ? "bg-success-soft text-success-text" : "bg-accent-soft text-accent-text"
                    }`}
                  >
                    {p.imageUrl ? "有商品图" : "缺商品图"}
                  </span>
                </div>
                {p.sellingPoints.length > 0 && (
                  <div className="mt-2 truncate text-[11.5px] text-fg-2">{p.sellingPoints.join(" · ")}</div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
