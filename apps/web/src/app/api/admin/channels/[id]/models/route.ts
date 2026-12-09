import { addModels, addModelsSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  await apiAdmin();
  const { models } = addModelsSchema.parse(await req.json());
  await addModels(z.uuid("无效的 id").parse((await params).id), models);
  return NextResponse.json({ ok: true }, { status: 201 });
});
