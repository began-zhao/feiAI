import type { TaskInput } from "@feiai/db";
import { describe, expect, it } from "vitest";
import { EXPORT_PRESETS, EXPORT_PRESET_IDS, batchColumns, cellKeyOf, fileUrl, latestPerCell, presetFolder, taskCost } from "../../src/shared";

const input = (over: Partial<TaskInput>): TaskInput => ({ prompt: "x", aspectRatio: "1:1", count: 1, ...over });

describe("shared", () => {
  it("fileUrl", () => {
    expect(fileUrl("results/a.jpg")).toBe("/api/files/results/a.jpg");
    expect(fileUrl(null)).toBeNull();
    expect(fileUrl("")).toBeNull();
  });

  it("taskCost：图片按张，视频按秒（默认 5 秒）", () => {
    expect(taskCost({ creditsPerImage: 8 }, "scene", 3)).toBe(24);
    expect(taskCost({ creditsPerImage: 2 }, "video", 2, 10)).toBe(40);
    expect(taskCost({ creditsPerImage: 2 }, "video", 1)).toBe(10);
  });

  it("导出尺寸 id 唯一，目录名不含斜杠", () => {
    expect(new Set(EXPORT_PRESET_IDS).size).toBe(EXPORT_PRESET_IDS.length);
    for (const p of EXPORT_PRESETS) expect(presetFolder(p)).not.toContain("/");
    expect(presetFolder(EXPORT_PRESETS[0]!)).toBe("淘宝-天猫 主图 1:1 800x800");
  });

  describe("批量审核矩阵", () => {
    const matrix = { kind: "matrix" as const, templateIds: ["t1", "t2"], workflow: null };
    const wf = {
      kind: "workflow" as const,
      templateIds: [],
      workflow: {
        id: "w",
        name: "w",
        version: 1,
        graph: { nodes: [], edges: [] },
        form: { outputs: [{ node: "g1", label: "场景图" }], fields: [] },
        values: {},
      },
    };

    it("列：模板，或工作流的输出节点", () => {
      expect(batchColumns(matrix)).toEqual(["t1", "t2"]);
      expect(batchColumns(wf as never)).toEqual(["g1"]);
    });

    it("格子 key；工作流的中间步骤和不在列里的任务不算", () => {
      expect(cellKeyOf(matrix, input({ productId: "p", templateId: "t2" }))).toBe("p|t2");
      expect(cellKeyOf(matrix, input({ productId: "p", templateId: "t9" }))).toBeNull();
      expect(cellKeyOf(matrix, input({ templateId: "t1" }))).toBeNull();
      expect(cellKeyOf(wf as never, input({ productId: "p", nodeId: "g1" }))).toBe("p|g1");
      expect(cellKeyOf(wf as never, input({ productId: "p", nodeId: "g0" }))).toBeNull();
    });

    it("每格取最新的任务", () => {
      const t = (id: string, templateId: string, day: number) => ({ id, input: input({ productId: "p", templateId }), createdAt: new Date(2026, 0, day) });
      const map = latestPerCell(matrix, [t("a", "t1", 1), t("b", "t1", 3), t("c", "t1", 2), t("d", "t2", 1), t("e", "zz", 9)]);
      expect([...map.entries()].map(([k, v]) => [k, v.id])).toEqual([
        ["p|t1", "b"],
        ["p|t2", "d"],
      ]);
    });
  });
});
