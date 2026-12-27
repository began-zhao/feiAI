import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { alphaMask, fitScale, imageSize, outpaintCanvas, prepareEdit } from "../../src/edit/image";
import { EDIT_META, editOpsFor, editOutputSize, editPrompt, expandToRatio, expandedSize, nearestRatio } from "../../src/edit/ops";
import { renderMockEdit } from "../../src/providers/mock";
import { buildEditSpec } from "../../src/task-spec";
import type { ModelOption } from "../../src/providers/registry";

/** 左半红、右半蓝的图 */
async function halves(w: number, h: number, opts: { alpha?: boolean; orientation?: number } = {}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w / 2}" height="${h}" fill="#ff0000"/><rect x="${w / 2}" width="${w / 2}" height="${h}" fill="#0000ff"${opts.alpha ? ' fill-opacity="0"' : ""}/></svg>`;
  const img = sharp(Buffer.from(svg));
  if (opts.alpha) return img.png().toBuffer();
  return (opts.orientation ? img.jpeg().withMetadata({ orientation: opts.orientation }) : img.png()).toBuffer();
}

/** 白色矩形蒙版（其余黑色） */
async function rectMask(w: number, h: number, r: { x: number; y: number; w: number; h: number }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#000"/><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#fff"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const solid = (w: number, h: number, color: string) => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();

async function pixel(data: Buffer, x: number, y: number) {
  const { data: px, info } = await sharp(data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const o = (y * info.width + x) * 4;
  return [px[o]!, px[o + 1]!, px[o + 2]!, px[o + 3]!];
}

describe("编辑操作", () => {
  it("扩图到目标比例：只往缺的方向对称地扩，单边不超过 100%", () => {
    expect(expandToRatio(1000, 1000, 3 / 4)).toEqual({ top: 0.167, bottom: 0.167, left: 0, right: 0 });
    expect(expandToRatio(1000, 1000, 16 / 9)).toEqual({ top: 0, bottom: 0, left: 0.389, right: 0.389 });
    expect(expandToRatio(1000, 1000, 1)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(expandToRatio(100, 1000, 16 / 9).left).toBe(1);
    expect(expandedSize(800, 600, { top: 0.5, bottom: 0, left: 0.25, right: 0.25 })).toEqual({ width: 1200, height: 900, left: 200, top: 300 });
  });

  it("结果尺寸和最接近的比例", () => {
    expect(editOutputSize("upscale", 500, 400, { scale: 3 })).toEqual({ width: 1500, height: 1200 });
    expect(editOutputSize("outpaint", 1000, 1000, { expand: expandToRatio(1000, 1000, 9 / 16) })).toEqual({ width: 1000, height: 1778 });
    expect(nearestRatio(1000, 1778)).toBe("9:16");
    expect(nearestRatio(1200, 1000)).toBe("1:1");
    expect(nearestRatio(1500, 1000)).toBe("16:9");
  });

  it("各协议支持的操作", () => {
    expect(editOpsFor("dashscope", "wanx2.1-imageedit")).toContain("upscale");
    expect(editOpsFor("dashscope", "wan2.6-i2v")).toEqual([]);
    expect(editOpsFor("dashscope", "qwen-image-3.0")).toEqual(["instruct", "remove_text"]);
    expect(editOpsFor("dashscope", "wan2.7-image-pro")).toEqual(["instruct", "remove_text"]);
    expect(editOpsFor("openai-images", "gpt-image-1")).toEqual(["erase", "inpaint", "outpaint", "instruct", "remove_text"]);
    expect(editOpsFor("openai-images", "flux-kontext")).toEqual(["instruct", "remove_text"]);
    expect(editOpsFor("ark", "doubao-seedream-4-0")).toEqual(["instruct", "remove_text"]);
    expect(editOpsFor("local", "cutout")).toEqual(["cutout"]);
  });

  it("提示词：消除用固定指令；重绘、指令编辑带上用户的描述并要求其余不变", () => {
    expect(editPrompt("erase", "随便写")).not.toContain("随便写");
    expect(editPrompt("inpaint", "换成一盆绿植")).toMatch(/^换成一盆绿植。只修改涂抹的区域/);
    expect(editPrompt("instruct", "背景换成海边")).toContain("保持画面其他内容");
  });
});

describe("buildEditSpec", () => {
  const model = (over: Partial<ModelOption> = {}): ModelOption => ({
    providerId: "mock",
    providerName: "Mock",
    id: "mock-image",
    name: "Mock",
    tools: ["edit"],
    creditsPerImage: 8,
    supportsReference: true,
    editOps: editOpsFor("mock", "mock-image"),
    ...over,
  });
  const base = { providerId: "mock", modelId: "mock-image", sourceKey: "results/a.png", count: 2, width: 1000, height: 1000 };

  it("按模型支持的操作校验，消除要蒙版，重绘要描述", () => {
    expect(() => buildEditSpec({ ...base, op: "cutout" }, [model()])).toThrow("这个模型不支持「抠图」");
    expect(() => buildEditSpec({ ...base, op: "erase" }, [model()])).toThrow("先在图上涂抹");
    expect(() => buildEditSpec({ ...base, op: "inpaint", maskKey: "m.png" }, [model()])).toThrow("写上涂抹的区域要换成什么");
    expect(() => buildEditSpec({ ...base, op: "outpaint", expand: { top: 0, bottom: 0, left: 0, right: 0 } }, [model()])).toThrow("至少要往一个方向扩");
    expect(() => buildEditSpec({ ...base, op: "upscale", scale: 5 }, [model()])).toThrow("2、3、4 倍");
    expect(() => buildEditSpec({ ...base, op: "instruct", userPrompt: "换背景", modelId: "x" }, [model()])).toThrow("模型不可用");
  });

  it("额度按张数；放大和抠图只出一张；比例按结果尺寸；只保留这个操作用得到的参数", () => {
    const spec = buildEditSpec({ ...base, op: "outpaint", expand: expandToRatio(1000, 1000, 9 / 16), scale: 4, maskKey: "x" }, [model()]);
    expect(spec).toMatchObject({ tool: "edit", cost: 16, input: { aspectRatio: "9:16", count: 2, referenceImageKeys: ["results/a.png"] } });
    expect(spec.input.edit).toEqual({ op: "outpaint", expand: { top: 0.389, bottom: 0.389, left: 0, right: 0 }, width: 1000, height: 1000 });
    const up = buildEditSpec({ ...base, op: "upscale", scale: 3 }, [model()]);
    expect([up.cost, up.input.count, up.input.edit?.scale]).toEqual([8, 1, 3]);
    const cut = buildEditSpec({ ...base, op: "cutout", providerId: "local", modelId: "cutout" }, [
      model({ providerId: "local", id: "cutout", creditsPerImage: 0, editOps: ["cutout"] }),
    ]);
    expect([cut.cost, cut.input.count]).toEqual([0, 1]);
  });

  it("画布里原图来自上游时可以先不给原图", () => {
    expect(() => buildEditSpec({ ...base, sourceKey: undefined, op: "remove_text" }, [model()])).toThrow("请选择要编辑的图片");
    const spec = buildEditSpec({ ...base, sourceKey: undefined, linkedSource: true, width: undefined, height: undefined, op: "remove_text" }, [model()]);
    expect(spec.input.referenceImageKeys).toEqual([]);
  });

  it("每个操作的界面元数据齐全", () => {
    for (const meta of Object.values(EDIT_META)) expect(meta.label.length).toBeGreaterThan(0);
    expect(Object.entries(EDIT_META).filter(([, m]) => m.canvas).map(([op]) => op)).toEqual(["outpaint", "upscale", "instruct", "remove_text", "cutout"]);
  });
});

describe("编辑的图像处理", () => {
  it("fitScale：长边不超过上限，短边尽量不小于下限", () => {
    expect(fitScale(4000, 2000, 2048, 512)).toBeCloseTo(0.512);
    expect(fitScale(300, 200, 2048, 512)).toBeCloseTo(2.56);
    expect(fitScale(1000, 100, 2048, 512)).toBeCloseTo(2.048);
  });

  it("尺寸按 EXIF 转正后计算", async () => {
    expect(await imageSize(await halves(300, 200, { orientation: 6 }))).toEqual({ width: 200, height: 300 });
  });

  it("消除：蒙版外的像素保持原样，蒙版内换成模型的结果，结果是原图分辨率", async () => {
    const src = await halves(1000, 600);
    const mask = await rectMask(1000, 600, { x: 100, y: 100, w: 200, h: 200 });
    const prep = await prepareEdit({ op: "erase", maskKey: "m" }, src, mask);
    // 发给模型的图和蒙版同尺寸；蒙版二值化并外扩
    expect([prep.edit.width, prep.edit.height]).toEqual([1000, 600]);
    const m = await sharp(prep.edit.mask!).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
    expect([m.info.width, m.info.height, m.info.channels]).toEqual([1000, 600, 1]);
    expect(m.data[200 * 1000 + 95]).toBe(255); // 外扩了几像素
    expect(m.data[500 * 1000 + 800]).toBe(0);
    // 模型返回一张整张变绿、尺寸还不一样的图（像 gpt-image 那样整张重画）
    const [out] = await prep.finish([{ data: await solid(512, 300, "#00ff00"), mime: "image/png" }]);
    expect([out!.width, out!.height]).toEqual([1000, 600]);
    expect(await pixel(out!.data, 200, 200)).toEqual([0, 255, 0, 255]);
    expect(await pixel(out!.data, 50, 500)).toEqual([255, 0, 0, 255]);
    expect(await pixel(out!.data, 900, 50)).toEqual([0, 0, 255, 255]);
  });

  it("没涂抹或几乎涂满都拒绝", async () => {
    const src = await halves(400, 400);
    await expect(prepareEdit({ op: "inpaint" }, src, await solid(400, 400, "#000"))).rejects.toThrow("没有涂抹");
    await expect(prepareEdit({ op: "inpaint" }, src, await solid(400, 400, "#fff"))).rejects.toThrow("指令编辑");
  });

  it("透明原图：蒙版外保持透明", async () => {
    const src = await halves(400, 400, { alpha: true });
    const prep = await prepareEdit({ op: "inpaint" }, src, await rectMask(400, 400, { x: 20, y: 150, w: 100, h: 100 }));
    const [out] = await prep.finish([{ data: await solid(400, 400, "#00ff00"), mime: "image/png" }]);
    expect((await pixel(out!.data, 300, 50))[3]).toBe(0);
    expect(await pixel(out!.data, 70, 200)).toEqual([0, 255, 0, 255]);
  });

  it("扩图：结果按扩展后的尺寸，原图原样贴回中间", async () => {
    const src = await halves(400, 400);
    const e = { top: 0, bottom: 0, left: 0.5, right: 0.5 };
    const prep = await prepareEdit({ op: "outpaint", expand: e }, src);
    expect(prep.edit.expand).toEqual(e);
    const [out] = await prep.finish([{ data: await solid(700, 350, "#00ff00"), mime: "image/png" }]);
    expect([out!.width, out!.height]).toEqual([800, 400]);
    expect(await pixel(out!.data, 50, 200)).toEqual([0, 255, 0, 255]);
    expect(await pixel(out!.data, 300, 200)).toEqual([255, 0, 0, 255]);
    expect(await pixel(out!.data, 500, 200)).toEqual([0, 0, 255, 255]);
    // 只会局部重绘的模型：画布里原图在中间，蒙版标出新增区域
    const canvas = await outpaintCanvas(prep.edit);
    expect([canvas.width, canvas.height]).toEqual([prep.edit.width * 2, prep.edit.height]);
    const cm = await sharp(canvas.mask).extractChannel(0).raw().toBuffer();
    expect([cm[200 * canvas.width + 10], cm[200 * canvas.width + canvas.width / 2]]).toEqual([255, 0]);
  });

  it("高清放大：小图先补到 512，结果对齐到发送尺寸 × 倍数", async () => {
    const prep = await prepareEdit({ op: "upscale", scale: 2 }, await halves(300, 300));
    expect([prep.edit.width, prep.edit.height]).toEqual([512, 512]);
    const [out] = await prep.finish([{ data: await solid(1000, 1000, "#00ff00"), mime: "image/png" }]);
    expect([out!.width, out!.height]).toEqual([1024, 1024]);
  });

  it("指令编辑：发出去的图转正、铺白底，结果原样返回", async () => {
    const prep = await prepareEdit({ op: "instruct" }, await halves(300, 200, { orientation: 6 }));
    expect([prep.edit.width, prep.edit.height, prep.edit.image.mime]).toEqual([512, 768, "image/jpeg"]);
    const f = { data: await solid(10, 10, "#00ff00"), mime: "image/png" };
    expect(await prep.finish([f])).toEqual([f]);
  });

  it("抠图：原图原样（保留透明、不缩放）", async () => {
    const prep = await prepareEdit({ op: "cutout" }, await halves(300, 200, { alpha: true }));
    expect([prep.edit.width, prep.edit.height, prep.edit.image.mime]).toEqual([300, 200, "image/png"]);
    expect((await pixel(prep.edit.image.data, 250, 100))[3]).toBe(0);
  });

  it("OpenAI 的蒙版：白色（要改）变成透明", async () => {
    const m = await alphaMask(await rectMask(10, 10, { x: 0, y: 0, w: 5, h: 10 }));
    expect((await pixel(m, 1, 1))[3]).toBe(0);
    expect((await pixel(m, 8, 1))[3]).toBe(255);
  });

  it("Mock 的编辑结果：尺寸对、看得出效果", async () => {
    const src = await halves(600, 400);
    const prep = await prepareEdit({ op: "erase" }, src, await rectMask(600, 400, { x: 250, y: 150, w: 100, h: 100 }));
    const req = { model: "mock-image", prompt: "x", aspectRatio: "1:1" as const, count: 1, references: [prep.edit.image], edit: prep.edit };
    const out = await renderMockEdit(req, 0);
    expect([out.width, out.height]).toEqual([prep.edit.width, prep.edit.height]);
    const up = await prepareEdit({ op: "upscale", scale: 2 }, src);
    const big = await renderMockEdit({ ...req, edit: up.edit, references: [up.edit.image] }, 0);
    expect([big.width, big.height]).toEqual([up.edit.width * 2, up.edit.height * 2]);
    const out2 = await prepareEdit({ op: "outpaint", expand: { top: 0.5, bottom: 0, left: 0, right: 0 } }, src);
    const wide = await renderMockEdit({ ...req, edit: out2.edit, references: [out2.edit.image] }, 0);
    expect([wide.width, wide.height]).toEqual([out2.edit.width, Math.round(out2.edit.height * 1.5)]);
  });
});

it("智能打光只按指定画幅居中裁切，消除和去文字仅接收结构化保护项",async()=>{
  const src=await solid(800,600,"#805030");
  const prep=await prepareEdit({op:"instruct",studio:{tool:"light",ratio:"4:5"}},src);
  const [f]=await prep.finish([{data:src,mime:"image/png",width:800,height:600}]);
  expect(await imageSize(f!.data)).toEqual({width:480,height:600});
  expect(editPrompt("remove_text","",["包装文字与 Logo"])).toContain("保留包装");
  expect(editPrompt("erase","其他指令")).not.toContain("其他指令");
});
