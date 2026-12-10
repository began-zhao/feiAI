import { listModels } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { v1 } from "@/lib/api-v1";
import { toV1Model } from "@/lib/v1-views";

const query = z.object({ tool: z.enum(["scene", "white_bg", "free", "video", "edit"]).optional() });

/** 可用的模型。tool 指定时只返回能用在这个工具上的模型。 */
export const GET = v1(async ({ req }) => {
  const { tool } = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const models = (await listModels()).filter((m) => !tool || m.tools.includes(tool));
  return NextResponse.json({ models: models.map(toV1Model) });
});
