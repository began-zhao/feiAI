import { cutoutEnabled, listProducts, productQuerySchema, productStats } from "@feiai/core";
import { ProductsScreen, type ProductsQuery } from "@/components/products/products-screen";
import { requireUser } from "@/lib/session";
import { toProductView } from "@/lib/views";

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  await requireUser();
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const schema = productQuerySchema.pick({ q: true, category: true, filter: true });
  const parsed = schema.safeParse(raw);
  const p = parsed.success ? parsed.data : schema.parse({});
  const query: ProductsQuery = { q: p.q ?? "", category: p.category ?? "", filter: p.filter };

  const [page, stats] = await Promise.all([listProducts(p), productStats()]);
  return (
    <ProductsScreen
      key={JSON.stringify(query)}
      query={query}
      initialItems={page.items.map(toProductView)}
      initialNext={page.next}
      stats={stats}
      cutoutEnabled={cutoutEnabled()}
    />
  );
}
