import { deleteCanvas, getCanvas, updateCanvas, updateCanvasSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };
const MAX_GRAPH_BYTES = 1024 * 1024;

export const GET = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const canvas = await getCanvas(user.id, z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ canvas });
});

/** 自动保存：名称和/或整张图。图结构限制在 1MB 以内。 */
export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const text = await req.text();
  if (text.length > MAX_GRAPH_BYTES) throw new HttpError(413, "画布内容太大，请拆分成多个画布");
  const updatedAt = await updateCanvas(user.id, id, updateCanvasSchema.parse(JSON.parse(text)));
  return NextResponse.json({ updatedAt });
});

export const DELETE = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  await deleteCanvas(user.id, z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ ok: true });
});
