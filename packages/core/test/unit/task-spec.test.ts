import { describe, expect, it } from "vitest";
import { buildPrompt } from "../../src/prompt";
import { AppError, MAX_REFERENCES, buildSpec, type TaskSpecArgs } from "../../src/task-spec";
import { lookup, model, product, template } from "../fixtures";

const scene = (over: Partial<TaskSpecArgs> = {}): TaskSpecArgs => ({
  tool: "scene",
  providerId: "mock",
  modelId: "mock-image",
  productId: "p1",
  templateId: "t1",
  aspectRatio: "1:1",
  count: 2,
  ...over,
});

const video = (over: Partial<TaskSpecArgs> = {}): TaskSpecArgs =>
  scene({ tool: "video", modelId: "mock-video", templateId: "tv", aspectRatio: "3:4", count: 1, ...over });

function rejects(fn: () => unknown, code: AppError["code"], message?: RegExp) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe(code);
    if (message) expect((e as AppError).message).toMatch(message);
    return;
  }
  throw new Error("应该抛出 AppError");
}

describe("buildPrompt", () => {
  const p = product();
  const t = template();

  it("场景图：模板 + 商品和卖点 + 补充描述 + 保持商品不变", () => {
    const text = buildPrompt({ tool: "scene", template: t, product: p, userPrompt: "  旁边放一本书 " });
    expect(text).toBe(
      "北欧风格的木质桌面，柔和的自然光。画面主体是参考图中的商品「保温杯」（卖点：316 不锈钢、12 小时保温）。旁边放一本书。" +
        "保持商品本身的外形、颜色、材质、Logo 和印刷文字完全不变，不要改动商品，不要在画面中添加任何文字或水印。",
    );
  });

  it("没有卖点时不输出空括号", () => {
    expect(buildPrompt({ tool: "white_bg", product: product({ sellingPoints: [] }) })).toContain("商品「保温杯」。");
  });

  it("没有商品时不加「保持商品不变」", () => {
    expect(buildPrompt({ tool: "scene", template: t })).toBe(t.prompt);
  });

  it("自由生成只用补充描述", () => {
    expect(buildPrompt({ tool: "free", template: t, product: p, userPrompt: " 一只猫 " })).toBe("一只猫");
    expect(buildPrompt({ tool: "free" })).toBe("");
  });

  it("视频：只描述运动，带视频专用的约束", () => {
    const text = buildPrompt({ tool: "video", template: template({ prompt: "镜头缓慢推近" }), product: p });
    expect(text.startsWith("镜头缓慢推近。画面中的商品是「保温杯」。")).toBe(true);
    expect(text).toContain("不要变形或融化");
    expect(text).not.toContain("卖点");
  });

  it("模板本身以句号结尾时不出现连续句号", () => {
    expect(buildPrompt({ tool: "scene", template: template({ prompt: "木质桌面。" }), product: p })).not.toMatch(/。。/);
  });
});

describe("buildSpec：出图", () => {
  it("商品抠图排在参考图第一位，额度按张计算", () => {
    const spec = buildSpec(scene({ referenceKeys: ["uploads/a.png"] }), lookup());
    expect(spec).toMatchObject({ tool: "scene", provider: "mock", model: "mock-image", cost: 16 });
    expect(spec.input.referenceImageKeys).toEqual(["products/p1/cutout.png", "uploads/a.png"]);
    expect(spec.input).toMatchObject({ productId: "p1", templateId: "t1", aspectRatio: "1:1", count: 2 });
  });

  it("没有抠图时用商品原图", () => {
    const l = lookup({ products: [product({ cutoutImageKey: null })] });
    expect(buildSpec(scene(), l).input.referenceImageKeys).toEqual(["products/p1/original.jpg"]);
  });

  it(`参考图最多 ${MAX_REFERENCES} 张（含商品图）`, () => {
    const keys = Array.from({ length: 8 }, (_, i) => `uploads/${i}.png`);
    expect(buildSpec(scene({ referenceKeys: keys }), lookup()).input.referenceImageKeys).toHaveLength(MAX_REFERENCES);
  });

  it("模型不支持参考图：不带商品图；额外传参考图则报错", () => {
    const l = lookup({ models: [model({ supportsReference: false })] });
    expect(buildSpec(scene(), l).input.referenceImageKeys).toEqual([]);
    rejects(() => buildSpec(scene({ referenceKeys: ["uploads/a.png"] }), l), "invalid", /不支持参考图/);
  });

  it("补充描述去掉首尾空白，空字符串不保存", () => {
    expect(buildSpec(scene({ userPrompt: "  加点花  " }), lookup()).input.userPrompt).toBe("加点花");
    expect(buildSpec(scene({ userPrompt: "   " }), lookup()).input.userPrompt).toBeUndefined();
  });

  it("校验模型、工具、商品、模板", () => {
    rejects(() => buildSpec(scene({ modelId: "nope" }), lookup()), "invalid", /模型不可用/);
    rejects(() => buildSpec(scene({ tool: "video" }), lookup()), "invalid", /不支持这个工具/);
    rejects(() => buildSpec(scene({ productId: "missing" }), lookup()), "not_found", /商品不存在/);
    rejects(() => buildSpec(scene({ templateId: "missing" }), lookup()), "not_found", /模板不存在/);
    rejects(() => buildSpec(scene({ tool: "white_bg" }), lookup()), "invalid", /模板和工具不匹配/);
  });

  it("自由生成必须有描述", () => {
    rejects(() => buildSpec(scene({ tool: "free", productId: undefined, templateId: undefined }), lookup()), "invalid", /请填写描述/);
    const spec = buildSpec(scene({ tool: "free", productId: undefined, templateId: undefined, userPrompt: "极简背景" }), lookup());
    expect(spec.input.prompt).toBe("极简背景");
    expect(spec.input.referenceImageKeys).toEqual([]);
  });
});

describe("buildSpec：视频", () => {
  it("首帧默认用商品原图，额度按秒计算", () => {
    const spec = buildSpec(video({ duration: 10 }), lookup());
    expect(spec.cost).toBe(2 * 1 * 10);
    expect(spec.input).toMatchObject({ duration: 10, audio: false, referenceImageKeys: ["products/p1/original.jpg"] });
  });

  it("指定的首帧优先，只保留一张", () => {
    const spec = buildSpec(video({ referenceKeys: ["results/x.jpg", "results/y.jpg"], audio: true }), lookup());
    expect(spec.input.referenceImageKeys).toEqual(["results/x.jpg"]);
    expect(spec.input.audio).toBe(true);
  });

  it("没有原图时用抠图", () => {
    const l = lookup({ products: [product({ originalImageKey: null })] });
    expect(buildSpec(video(), l).input.referenceImageKeys).toEqual(["products/p1/cutout.png"]);
  });

  it("校验时长、条数和首帧", () => {
    rejects(() => buildSpec(video({ duration: 7 }), lookup()), "invalid", /5 秒或 10 秒/);
    rejects(() => buildSpec(video({ count: 3 }), lookup()), "invalid", /最多生成 2 条/);
    const noImage = lookup({ products: [product({ originalImageKey: null, cutoutImageKey: null })] });
    rejects(() => buildSpec(video(), noImage), "invalid", /请选择首帧/);
  });

  it("画布里首帧由上游节点提供时可以先不给", () => {
    const noImage = lookup({ products: [product({ originalImageKey: null, cutoutImageKey: null })] });
    expect(buildSpec(video({ linkedFrame: true }), noImage).input.referenceImageKeys).toEqual([]);
  });

  it("首尾帧模式同时保留首帧与尾帧", () => {
    const spec = buildSpec(video({ videoMode: "first_last", referenceKeys: ["results/a.jpg"], lastFrameKey: "results/b.jpg" }), lookup());
    expect(spec.input.videoMode).toBe("first_last");
    expect(spec.input.referenceImageKeys).toEqual(["results/a.jpg", "results/b.jpg"]);
  });

  it("文生视频无需首帧，但必须有描述或运镜模板", () => {
    const spec = buildSpec(video({ videoMode: "text_to_video", productId: undefined, templateId: undefined, userPrompt: "清晨阳光穿过百叶窗" }), lookup());
    expect(spec.input.videoMode).toBe("text_to_video");
    expect(spec.input.referenceImageKeys).toEqual([]);
    expect(spec.input.productId).toBeUndefined();
    rejects(() => buildSpec(video({ videoMode: "text_to_video", productId: undefined, templateId: undefined, userPrompt: "   " }), lookup()), "invalid", /请填写描述/);
  });

  it("全能参考模式最多保留 4 张参考素材", () => {
    const spec = buildSpec(
      video({ videoMode: "omni_ref", referenceKeys: ["r/1.jpg", "r/2.jpg", "r/3.jpg", "r/4.jpg", "r/5.jpg"] }),
      lookup(),
    );
    expect(spec.input.videoMode).toBe("omni_ref");
    expect(spec.input.referenceImageKeys).toEqual(["r/1.jpg", "r/2.jpg", "r/3.jpg", "r/4.jpg"]);
  });
});
