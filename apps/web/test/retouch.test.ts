import { expect, it } from "vitest";
import { gridRects, defaults, isLocal } from "@/components/edit/raster";
import { trace, operation } from "@/components/edit/process";
import { studioStep } from "@feiai/core/validation";
import { localBody } from "@/lib/local-edit";
import type { TaskView } from "@/lib/types";

it("宫格切分只覆盖每个像素一次，余数归入相邻格", () => {
  const pixels = new Uint8Array(101 * 77);
  for (const r of gridRects(101, 77, 9, 4))
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) pixels[y * 101 + x]!++;
  expect(pixels.every((v) => v === 1)).toBe(true);
  expect(() => gridRects(100, 100, 7, 7)).toThrow();
  expect(() => gridRects(2, 6, 3, 2)).toThrow();
});
it("精修方案只带所选分支和参数，不带商品及私人素材", () => {
  const tasks = [
    { edit: { studio: defaults("grid") }, results: [{ id: "a" }, { id: "b" }] },
    { edit: { studio: defaults("light"), sourceResultId: "a" }, results: [{ id: "c" }] },
    { edit: { studio: defaults("adjust"), sourceResultId: "b" }, results: [{ id: "d" }] },
  ] as TaskView[];
  expect(trace(tasks, "d")).toEqual([{ ...defaults("grid"), outputIndex: 1 }, defaults("adjust")]);
  expect(studioStep.parse({ tool: "match", url: "secret", product: "sku" })).toEqual({ tool: "match" });
  expect(studioStep.safeParse({ tool: "adapt", sizes: ["0:1"] }).success).toBe(false);
});
it("扩图与场景切换到模型处理，本地保存不接收 AI 操作", () => {
  for (const step of [
    { ...defaults("adapt"), fit: "扩图" as const },
    { ...defaults("background"), fill: "AI 场景" as const },
  ]) {
    expect(isLocal(step)).toBe(false);
    expect(operation(step)).toBe(step.tool === "adapt" ? "outpaint" : "instruct");
    expect(localBody.safeParse({ source: { kind: "upload", id: crypto.randomUUID() }, step }).success).toBe(false);
  }
});
