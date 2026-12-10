import { createApiToken, createApiTokenSchema, listApiTokens } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toApiTokenView } from "@/lib/view-model";

/** 自己的 API Token。 */
export const GET = route(async () => {
  const user = await apiUser();
  return NextResponse.json({ tokens: (await listApiTokens(user.id)).map(toApiTokenView) });
});

/** 新建 token。明文只在这次返回。 */
export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = createApiTokenSchema.parse(await req.json());
  const { token, row } = await createApiToken(user.id, body);
  return NextResponse.json({ token, row: toApiTokenView(row) }, { status: 201 });
});
