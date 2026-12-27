import { z } from "zod";
import { assetsByIds, assetQuerySchema, listAssets } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toAssetView } from "@/lib/views";

/** 作品库分页：?scope=mine|team&tool=&media=image|video|audio|all&q=&picked=1&cursor= */
export const GET = route(async (req: Request) => {
  const user = await apiUser();
  const ids = new URL(req.url).searchParams.getAll("result");
  if (ids.length) {
    const assets = await assetsByIds(z.array(z.uuid()).max(100).parse(ids));
    return NextResponse.json({items: assets.map(a => toAssetView(a,user.id)), next:null});
  }
  const p = assetQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
  const { items, next } = await listAssets({
    userId: p.scope === "mine" ? user.id : undefined,
    tool: p.tool,
    media: p.media,
    q: p.q,
    pickedOnly: p.picked === "1",
    cursor: p.cursor,
  });
  return NextResponse.json({ items: items.map((a) => toAssetView(a, user.id)), next });
});
