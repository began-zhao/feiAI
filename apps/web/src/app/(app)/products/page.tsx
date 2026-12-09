import { desc, getDb, products } from "@feiai/db";
import { ProductsScreen } from "@/components/products/products-screen";
import { toProductView } from "@/lib/views";

export default async function ProductsPage() {
  const rows = await getDb().select().from(products).orderBy(desc(products.createdAt));
  return <ProductsScreen products={rows.map(toProductView)} />;
}
