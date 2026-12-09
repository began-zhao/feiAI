import { EXPORT_PRESETS, assetQuerySchema, listAssets } from "@feiai/core";
import { AssetLibrary, type AssetFilters } from "@/components/assets/asset-library";
import { requireUser } from "@/lib/session";
import { toAssetView } from "@/lib/views";

export default async function AssetsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[]>> }) {
  const user = await requireUser();
  const raw = Object.fromEntries(Object.entries(await searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
  const parsed = assetQuerySchema.omit({ cursor: true }).safeParse(raw);
  const p = parsed.success ? parsed.data : assetQuerySchema.omit({ cursor: true }).parse({});

  const { items, next } = await listAssets({
    userId: p.scope === "mine" ? user.id : undefined,
    tool: p.tool,
    media: "all",
    q: p.q,
    pickedOnly: p.picked === "1",
  });
  const filters: AssetFilters = { scope: p.scope, tool: p.tool ?? "", q: p.q ?? "", picked: p.picked === "1" };

  return (
    <AssetLibrary
      key={JSON.stringify(filters)}
      filters={filters}
      initialItems={items.map((a) => toAssetView(a, user.id))}
      initialNext={next}
      presets={EXPORT_PRESETS}
    />
  );
}
