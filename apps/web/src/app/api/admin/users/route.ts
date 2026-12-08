import { createMember, createMemberSchema, listMembers } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

export const GET = route(async () => {
  await apiAdmin();
  return NextResponse.json({ members: await listMembers() });
});

/** 新建成员。返回的初始密码只出现这一次，由管理员转交给成员。 */
export const POST = route(async (req: Request) => {
  const admin = await apiAdmin();
  const body = createMemberSchema.parse(await req.json());
  const { user, password } = await createMember({ ...body, actorId: admin.id });
  return NextResponse.json({ id: user.id, email: user.email, password }, { status: 201 });
});
