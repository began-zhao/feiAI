import { createCanvas, createCanvasSchema, listCanvases } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

export const GET = route(async () => {
  const user = await apiUser();
  return NextResponse.json({ canvases: await listCanvases(user.id) });
});

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = createCanvasSchema.parse(await req.json().catch(() => ({})));
  const canvas = await createCanvas(user.id, body.name);
  return NextResponse.json({ id: canvas.id }, { status: 201 });
});
