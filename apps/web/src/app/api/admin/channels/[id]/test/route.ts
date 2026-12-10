import { testChannel } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 测试渠道：调用供应商免费的模型列表接口（不出图、不花钱），核对地址、Key 和已配置的模型名。 */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  await apiAdmin();
  return NextResponse.json(await testChannel(z.uuid("无效的 id").parse((await params).id)));
});
