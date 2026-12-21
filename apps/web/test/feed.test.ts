import { expect, it } from "vitest";
import { groupFeedTasks } from "../src/lib/feed";
import type { TaskView } from "../src/lib/types";

const task = (id: string, source?: string) =>
  ({
    id,
    status: "succeeded",
    results: [{ id }],
    edit: source ? { sourceResultId: source } : null,
  }) as TaskView;

it("连续精修回到原生成组，按先后显示，不影响同组其他成片", () => {
  const origin = task("a");
  origin.results.push(task("b").results[0]!);
  const rows = groupFeedTasks([task("d", "c"), task("c", "b"), origin]);
  expect(rows.map((r) => r.id)).toEqual(["a"]);
  expect(rows[0]!.variants.map((t) => t.id)).toEqual(["c", "d"]);
  expect(origin.results).toHaveLength(2);
});

it("旧原图不在本页时保留精修结果，失败和进行中可见，取消的任务不占位", () => {
  const rows = groupFeedTasks([
    { ...task("stop"), status: "canceled" },
    { ...task("bad"), status: "failed", results: [] },
    { ...task("new"), status: "running", results: [] },
    task("edit", "old"),
  ]);
  expect(rows.map((r) => r.id)).toEqual(["bad", "new", "edit"]);
});
