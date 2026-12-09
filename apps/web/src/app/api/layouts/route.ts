import { createLayout, createLayoutSchema, listLayouts } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toLayoutSummaryView } from "@/lib/views";

export const GET = route(async () => {
  const user = await apiUser();
  return NextResponse.json({ layouts: (await listLayouts(user)).map(toLayoutSummaryView) });
});

export const POST = route(async (req: Request) => {
  const user = await apiUser();
  const body = createLayoutSchema.parse(await req.json());
  const row = await createLayout(user.id, body);
  return NextResponse.json({ id: row.id }, { status: 201 });
});
