/** 任务视图：和正式版同一个映射，再加上演示站特有的失败说明。 */
import { toTaskView } from "@/lib/view-model";
import type { TaskView } from "@/lib/types";
import { NO_PRESET, type TaskWithResults } from "./sim";

export function taskView(t: TaskWithResults): TaskView {
  const v = toTaskView(t);
  if (t.status === "running" && !t.batchId && !t.canvasId && !t.apiTokenId) v.canCancel = true;
  if (t.status === "failed" && t.errorCode === NO_PRESET) v.errorLabel = "演示站没有这个组合的预置结果";
  return v;
}
