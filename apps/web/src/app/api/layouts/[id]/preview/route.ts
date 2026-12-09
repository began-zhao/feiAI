import { getLayout, layoutPreview } from "@feiai/core";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

/**
 * 排版缩略图（WebP）。?v= 传 updatedAt，内容变了地址就变，所以可以放心缓存。
 * ?size= 最长边，默认 480。
 */
export const GET = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  await apiUser();
  const row = await getLayout(z.uuid("无效的 id").parse((await params).id));
  const size = z.coerce.number().int().min(64).max(1600).catch(480).parse(new URL(req.url).searchParams.get("size") ?? 480);
  const data = await layoutPreview(row, size);
  return new Response(new Uint8Array(data), {
    headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=31536000, immutable" },
  });
});
