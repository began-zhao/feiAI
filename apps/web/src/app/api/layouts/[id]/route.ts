import { deleteLayout, getLayout, updateLayout, updateLayoutSchema } from "@feiai/core";
import type { LayoutDoc } from "@feiai/core/layout";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };
const idOf = async (params: Ctx["params"]) => z.uuid("无效的 id").parse((await params).id);

export const GET = route(async (_req: Request, { params }: Ctx) => {
  await apiUser();
  const row = await getLayout(await idOf(params));
  return NextResponse.json({ id: row.id, name: row.name, doc: row.doc, sample: row.sample, updatedAt: row.updatedAt });
});

/** 自动保存：name、doc、sample 任意组合。 */
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const body = updateLayoutSchema.parse(await req.json());
  const row = await updateLayout(user, await idOf(params), { ...body, doc: body.doc as LayoutDoc | undefined });
  return NextResponse.json({ updatedAt: row.updatedAt });
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  await deleteLayout(user, await idOf(params));
  return NextResponse.json({ ok: true });
});
