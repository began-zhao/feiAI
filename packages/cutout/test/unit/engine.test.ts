import { existsSync } from "node:fs";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { CUTOUT_MODELS, CutoutError, configuredModel, cutoutImage, mockSegmenter, modelUrl, onnxSegmenter } from "../../src";

/** 浅色背景上一个深色矩形（可选 EXIF 方向） */
async function photo(opts: { w?: number; h?: number; orientation?: number } = {}) {
  const w = opts.w ?? 300;
  const h = opts.h ?? 200;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#f4f1ea"/><rect x="${w * 0.6}" y="${h * 0.25}" width="${w * 0.3}" height="${h * 0.5}" fill="#204060"/></svg>`;
  const img = sharp(Buffer.from(svg)).jpeg();
  return (opts.orientation ? img.withMetadata({ orientation: opts.orientation }) : img).toBuffer();
}

describe("cutoutImage", () => {
  it("透明通道来自蒙版，按前景的范围裁剪并留边", async () => {
    const out = await cutoutImage(await photo(), mockSegmenter(100));
    expect(out.kind).toBe("cutout");
    if (out.kind !== "cutout") return;
    // 前景 90×100，四周留 300 的 2% = 6px；蒙版是 100×100 缩放来的，边缘允许几个像素误差
    expect(out.width).toBeGreaterThanOrEqual(96);
    expect(out.width).toBeLessThanOrEqual(110);
    expect(out.height).toBeGreaterThanOrEqual(106);
    expect(out.height).toBeLessThanOrEqual(120);
    const { data, info } = await sharp(out.png).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3]!;
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(Math.floor(info.width / 2), Math.floor(info.height / 2))).toBe(255);
  });

  it("先按 EXIF 方向转正", async () => {
    // 前景 90×100（竖的）；orientation 6 表示要顺时针转 90° 显示，转正后前景变成横的
    const upright = await cutoutImage(await photo(), mockSegmenter(100));
    const rotated = await cutoutImage(await photo({ orientation: 6 }), mockSegmenter(100));
    if (upright.kind !== "cutout" || rotated.kind !== "cutout") throw new Error("应该抠出来");
    expect(upright.height).toBeGreaterThan(upright.width);
    expect(rotated.width).toBeGreaterThan(rotated.height);
  });

  it("已经有大面积透明的原图不再抠", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="30" fill="#204060"/></svg>`;
    expect(await cutoutImage(await sharp(Buffer.from(svg)).png().toBuffer(), mockSegmenter())).toEqual({ kind: "already_transparent" });
  });

  it("没有前景或全是前景都算失败", async () => {
    const flat = await sharp({ create: { width: 50, height: 50, channels: 3, background: "#ffffff" } }).png().toBuffer();
    await expect(cutoutImage(flat, mockSegmenter())).rejects.toThrow(CutoutError);
    const all = { size: 8, segment: async () => Buffer.alloc(64, 255), release: async () => {} };
    await expect(cutoutImage(flat, all)).rejects.toThrow(/整张图都被识别成了商品/);
  });

  it("蒙版大片半透明（模型没把握）算失败，不交出发虚的图", async () => {
    // 中间一块 alpha≈150：前景面积够，但几乎没有实像素
    const hazy = {
      size: 10,
      segment: async () => Buffer.from(Array.from({ length: 100 }, (_, i) => (i % 10 > 2 && i % 10 < 7 && i > 20 && i < 80 ? 150 : 0))),
      release: async () => {},
    };
    await expect(cutoutImage(await photo(), hazy)).rejects.toThrow(/半透明/);
  });
});

describe("模型配置", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it("默认 u2net，不认识的值报错", () => {
    delete process.env.CUTOUT_MODEL;
    expect(configuredModel()).toBe("u2net");
    process.env.CUTOUT_MODEL = " BiRefNet-Lite ";
    expect(configuredModel()).toBe("birefnet-lite");
    process.env.CUTOUT_MODEL = "u2-net";
    expect(() => configuredModel()).toThrow(/不认识/);
  });

  it("下载地址：CUTOUT_MODEL_URL 优先，HF_ENDPOINT 替换 Hugging Face 域名", () => {
    delete process.env.CUTOUT_MODEL_URL;
    process.env.HF_ENDPOINT = "https://hf-mirror.com/";
    expect(modelUrl(CUTOUT_MODELS["birefnet-lite"]!)).toBe("https://hf-mirror.com/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx");
    expect(modelUrl(CUTOUT_MODELS.u2net!)).toBe(CUTOUT_MODELS.u2net!.url);
    process.env.CUTOUT_MODEL_URL = "http://intranet/u2net.onnx";
    expect(modelUrl(CUTOUT_MODELS.u2net!)).toBe("http://intranet/u2net.onnx");
  });
});

// 真实模型：设置 CUTOUT_TEST_MODEL 为 u2netp.onnx 的路径时运行（CI 会下载这个 4.6MB 的模型）
const realModel = process.env.CUTOUT_TEST_MODEL;
describe.skipIf(!realModel || !existsSync(realModel))("真实模型 u2netp", () => {
  it("抠出主体，背景透明", async () => {
    const seg = await onnxSegmenter(CUTOUT_MODELS.u2netp!, realModel!);
    try {
      const out = await cutoutImage(await photo({ w: 400, h: 300 }), seg);
      if (out.kind !== "cutout") throw new Error("应该抠出来");
      const { data, info } = await sharp(out.png).raw().toBuffer({ resolveWithObject: true });
      expect(data[3]).toBeLessThan(40);
      expect(data[(Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * 4 + 3]).toBeGreaterThan(200);
    } finally {
      await seg.release();
    }
  }, 60_000);
});
