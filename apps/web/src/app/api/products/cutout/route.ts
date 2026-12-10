import { productCutoutSchema, requestCutout } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

/** 批量抠图：{ ids } 指定商品；不传 ids 时补齐透明图（抠图失败的，和有原图但从没抠过的）。 */
export const POST = route(async (req: Request) => {
  await apiUser();
  const { ids } = productCutoutSchema.parse(await req.json().catch(() => ({})));
  return NextResponse.json({ queued: await requestCutout(ids) });
});
