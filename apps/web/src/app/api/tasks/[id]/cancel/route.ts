import { cancelStudioTask } from "@feiai/core";
import { z } from "zod";
import { apiUser } from "@/lib/session";
import { HttpError, route } from "@/lib/http";

export const POST = route(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const user = await apiUser();
  const id = z.uuid().parse((await ctx.params).id);
  const refunded = await cancelStudioTask(user.id, id);
  if (refunded === null) throw new HttpError(409, "任务已开始处理或已结束，无法取消");
  return Response.json({ refunded });
});
