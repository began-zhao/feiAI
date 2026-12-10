import { tasksByIds } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { V1Error, v1 } from "@/lib/api-v1";
import { isTerminal, toV1Task } from "@/lib/v1-views";

const MAX_WAIT_S = 30;
const POLL_MS = 1000;
const waitParam = z.coerce.number().int().min(0).max(MAX_WAIT_S, `wait 最多 ${MAX_WAIT_S} 秒`).default(0);

/**
 * 查任务。wait=N（秒，最多 30）：任务还没结束时最多等 N 秒，结束了立即返回（长轮询），
 * 这样不用自己频繁轮询。返回时任务可能仍在进行，看 status 判断。
 */
export const GET = v1<{ id: string }>(async ({ user, req, origin }, { id }) => {
  const taskId = z.uuid("任务 id 无效").parse(id);
  const wait = waitParam.parse(new URL(req.url).searchParams.get("wait") ?? undefined);
  const deadline = Date.now() + wait * 1000;
  for (;;) {
    const [task] = await tasksByIds(user.id, [taskId]);
    if (!task) throw new V1Error(404, "not_found", "任务不存在");
    if (isTerminal(task.status) || Date.now() + POLL_MS > deadline || req.signal.aborted) {
      return NextResponse.json({ task: toV1Task(task, origin) });
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
});
