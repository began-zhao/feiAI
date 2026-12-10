import { activeTemplates } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { v1 } from "@/lib/api-v1";
import { toV1Template } from "@/lib/v1-views";

const query = z.object({ tool: z.enum(["scene", "white_bg"]).optional() });

/** 团队的场景模板（不含已归档的）。生成场景图、白底图时用 templateId 引用。 */
export const GET = v1(async ({ req, origin }) => {
  const { tool } = query.parse(Object.fromEntries(new URL(req.url).searchParams));
  const list = (await activeTemplates()).filter((t) => !tool || t.tool === tool);
  return NextResponse.json({ templates: list.map((t) => toV1Template(t, origin)) });
});
