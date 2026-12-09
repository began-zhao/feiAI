import { duplicateCanvas } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const canvas = await duplicateCanvas(user.id, z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ id: canvas.id }, { status: 201 });
});
