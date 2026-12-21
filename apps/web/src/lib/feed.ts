import type { TaskView } from "./types";

export type FeedTask = TaskView & { variants: TaskView[] };

export function groupFeedTasks(tasks: TaskView[]): FeedTask[] {
  const rows = tasks.filter((t) => t.status !== "canceled").map<FeedTask>((t) => ({ ...t, variants: [] }));
  const owner = new Map(rows.flatMap((t) => t.results.map((r) => [r.id, t] as const)));
  return rows.filter((t) => {
    if (t.status !== "succeeded" || !t.edit?.sourceResultId || !t.results.length) return true;
    let root = owner.get(t.edit.sourceResultId);
    if (!root) return true;
    while (root.edit?.sourceResultId && owner.has(root.edit.sourceResultId)) {
      root = owner.get(root.edit.sourceResultId)!;
    }
    root.variants.unshift(t);
    return false;
  });
}
