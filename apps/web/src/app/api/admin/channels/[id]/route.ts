import { deleteChannel, updateChannel, updateChannelSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  await apiAdmin();
  await updateChannel(z.uuid("无效的 id").parse((await params).id), updateChannelSchema.parse(await req.json()));
  return NextResponse.json({ ok: true });
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  await apiAdmin();
  await deleteChannel(z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ ok: true });
});
