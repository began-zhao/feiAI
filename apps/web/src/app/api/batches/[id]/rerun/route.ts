import { rerunCell, rerunCellSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const body = rerunCellSchema.parse(await req.json());
  const task = await rerunCell(user.id, id, body.productId, body.templateId);
  return NextResponse.json({ id: task.id }, { status: 201 });
});
