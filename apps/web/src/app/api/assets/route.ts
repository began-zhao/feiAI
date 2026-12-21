import { z } from "zod";
import { assetsByIds, assetQuerySchema, listAssets } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toAssetView } from "@/lib/views";

/** 作品库分页：?scope=mine|team&tool=&media=image|video|all&q=&picked=1&cursor= */
export const GET = route(async (req: Request) => {
  const user = await apiUser();
  const id = new URL(req.url).searchParams.get("result");
  if (id) return NextResponse.json({ items:(await assetsByIds([z.uuid().parse(id)])).map(a => toAssetView(a,user.id)), next:null });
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
