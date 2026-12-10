import { MAX_SIDE, MIN_SIDE, defaultLayoutDoc } from "@feiai/core/layout";
import { layoutDocSchema } from "@feiai/core/validation";
import { describe, expect, it } from "vitest";
import { ELEMENT_PRESETS, SIZE_PRESETS } from "@/components/layout/presets";

describe("排版编辑器的预设", () => {
  it("画板尺寸都在允许范围内，id 不重复", () => {
    for (const p of SIZE_PRESETS) {
      expect(p.width).toBeGreaterThanOrEqual(MIN_SIDE);
      expect(p.height).toBeLessThanOrEqual(MAX_SIDE);
    }
    expect(new Set(SIZE_PRESETS.map((p) => p.id)).size).toBe(SIZE_PRESETS.length);
  });

  it.each(SIZE_PRESETS.map((p) => [p.label, p.width, p.height] as const))("每个元素预设加到「%s」画板后都能保存", (_, w, h) => {
    const doc = defaultLayoutDoc(w, h);
    const k = Math.min(w, h) / 800;
    for (const preset of ELEMENT_PRESETS) doc.layers.push(...preset.make(doc, k));
    const r = layoutDocSchema.safeParse(doc);
    expect(r.error?.issues).toBeUndefined();
  });
});
