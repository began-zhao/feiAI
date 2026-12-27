import { expect, it } from "vitest";
import type { FlowNode } from "@/components/canvas/graph";
import { collectWorks } from "@/components/canvas/results";
import type { TaskView } from "@/lib/types";

it("500 项历史中每个节点默认只展示当前成功版本，失败和重复引用不丢图", () => {
  const tasks = new Map<string, TaskView>();
  const nodes: FlowNode[] = Array.from({ length: 25 }, (_, i) => {
    const taskIds = Array.from({ length: 5 }, (_, version) => {
      const id = i + "-" + version;
      const results = Array.from({ length: 4 }, (_, j) => ({ id: id + "-" + j, type: "image", picked: j === 1 }));
      tasks.set(id, { id, status: "succeeded", results } as TaskView);
      return id;
    });
    return {
      type: "generate",
      id: "n" + i,
      position: { x: i * 300, y: 0 },
      data: { count: 4, ratio: "1:1", taskIds, cursor: i === 0 ? 1 : undefined },
    };
  });
  const first = nodes[0]!;
  nodes.push({ ...first, id: "copy" });
  const list = () => collectWorks(nodes, tasks, new Map(nodes.map((n) => [n.id, n.id])), new Map(), new Map());
  const all = list();
  expect(all).toHaveLength(500);
  expect(all.filter((r) => !r.history)).toHaveLength(100);
  expect(all.filter((r) => !r.history && r.picked)).toHaveLength(25);
  expect(all[0]?.id).toBe("0-1-0");
  tasks.get("1-4")!.status = "failed";
  expect(list().find((r) => r.nodeId === "n1" && !r.history)?.id).toBe("1-3-0");
});
