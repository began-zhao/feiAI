import { getBatch } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { v1 } from "@/lib/api-v1";
import { isTerminal, toV1Task } from "@/lib/v1-views";

/** 批次进度和全部任务（含重跑的）。progress.done 为 true 表示所有任务都结束了。 */
export const GET = v1<{ id: string }>(async ({ user, origin }, { id }) => {
  const { batch, tasks } = await getBatch(user.id, z.uuid("批次 id 无效").parse(id));
  const count = (s: string) => tasks.filter((t) => t.status === s).length;
  return NextResponse.json({
    batch: {
      id: batch.id,
      name: batch.name,
      kind: batch.kind,
      createdAt: batch.createdAt.toISOString(),
      productIds: batch.productIds,
      progress: {
        total: tasks.length,
        waiting: count("blocked") + count("queued"),
        running: count("running"),
        succeeded: count("succeeded"),
        failed: count("failed") + count("canceled"),
        done: tasks.every((t) => isTerminal(t.status)),
      },
      tasks: tasks.map((t) => toV1Task(t, origin)),
    },
  });
});
