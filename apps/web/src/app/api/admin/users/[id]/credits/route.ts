import { adjustCredits, adjustCreditsSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  const admin = await apiAdmin();
  const id = z.uuid("无效的 id").parse((await params).id);
  const body = adjustCreditsSchema.parse(await req.json());
  const balance = await adjustCredits(admin.email, id, body.delta, body.note);
  return NextResponse.json({ balance });
});
