import { ProviderError, discoverModels } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, route } from "@/lib/http";
import { apiAdmin } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 测试连接并拉取渠道上的模型列表。供应商的错误原样告诉管理员，方便排查地址和 Key。 */
export const POST = route(async (_req: Request, { params }: Ctx) => {
  await apiAdmin();
  try {
    const models = await discoverModels(z.uuid("无效的 id").parse((await params).id));
    return NextResponse.json({ models });
  } catch (err) {
    if (err instanceof ProviderError) return jsonError(`连接失败：${err.message}`, 502);
    throw err;
  }
});
