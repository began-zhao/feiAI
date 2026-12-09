import { deleteModel, updateModel, updateModelSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string; modelId: string }> };
const ids = async (params: Ctx["params"]) => {
  const p = await params;
  return [z.uuid("无效的 id").parse(p.id), z.uuid("无效的 id").parse(p.modelId)] as const;
};

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  await apiAdmin();
  const [id, modelId] = await ids(params);
  await updateModel(id, modelId, updateModelSchema.parse(await req.json()));
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  await apiAdmin();
  const [id, modelId] = await ids(params);
  await deleteModel(id, modelId);
  return NextResponse.json({ ok: true });
});
