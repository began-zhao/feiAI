import { duplicateLayout } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

export const POST = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const user = await apiUser();
  const row = await duplicateLayout(user.id, z.uuid("无效的 id").parse((await params).id));
  return NextResponse.json({ id: row.id }, { status: 201 });
});
