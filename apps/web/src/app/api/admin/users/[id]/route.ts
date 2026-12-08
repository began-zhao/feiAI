import { updateMember, updateMemberSchema } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = route(async (req: Request, { params }: Ctx) => {
  const admin = await apiAdmin();
  const id = z.uuid("无效的 id").parse((await params).id);
  await updateMember(admin.id, id, updateMemberSchema.parse(await req.json()));
  return NextResponse.json({ ok: true });
});
