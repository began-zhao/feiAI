import { duplicateTemplate } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTemplateView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const row = await duplicateTemplate(user, z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ template: toTemplateView(row) }, { status: 201 });
});
