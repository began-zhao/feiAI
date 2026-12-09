import { createChannel, createChannelSchema, listChannels, protocolOptions } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

export const GET = route(async () => {
  await apiAdmin();
  return NextResponse.json({ channels: await listChannels(), protocols: protocolOptions() });
});

export const POST = route(async (req: Request) => {
  await apiAdmin();
  const channel = await createChannel(createChannelSchema.parse(await req.json()));
  return NextResponse.json({ id: channel.id }, { status: 201 });
});
