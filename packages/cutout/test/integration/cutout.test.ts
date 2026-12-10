import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { claimCutout, getProduct, getStorage, setProductImage } from "@feiai/core";
import { processCutout } from "../../src";
import { productImage, seed, type Seed } from "../../../core/test/integration/helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

async function claim() {
  const p = await claimCutout();
  expect(p).not.toBeNull();
  return p!;
}

describe("processCutout（测试引擎）", () => {
  it("抠出透明 PNG，裁掉四周的背景", async () => {
    await setProductImage(s.p1.id, { data: await productImage("#3d6b8c", false) });
    expect(await processCutout(await claim())).toBe("done");
    const p = await getProduct(s.p1.id);
    expect(p.cutoutStatus).toBe("done");
    expect(p.cutoutImageKey).toMatch(/cutout-[0-9a-f]{8}\.png$/);
    const out = await sharp((await getStorage().get(p.cutoutImageKey!))!.data).metadata();
    // 原图 256×256，商品是中间 80×160 的圆角矩形，四周各留长边 2% 的边
    expect(out.hasAlpha).toBe(true);
    expect(out.width).toBeLessThan(110);
    expect(out.height).toBeLessThan(180);
  });

  it("原图已经是透明底：直接用原图", async () => {
    await setProductImage(s.p1.id, { data: await productImage("#3d6b8c", true) });
    expect(await processCutout(await claim())).toBe("done");
    const p = await getProduct(s.p1.id);
    expect(p.cutoutImageKey).toBe(p.originalImageKey);
  });

  it("纯色图识别不出主体：记为失败并写明原因", async () => {
    const flat = await sharp({ create: { width: 200, height: 200, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
    await setProductImage(s.p1.id, { data: flat });
    expect(await processCutout(await claim())).toBe("failed");
    expect((await getProduct(s.p1.id)).cutoutError).toMatch(/没有识别出商品主体/);
  });

  it("处理期间换了原图：结果作废，新图重新排队", async () => {
    await setProductImage(s.p1.id, { data: await productImage("#3d6b8c", false) });
    const claimed = await claim();
    await setProductImage(s.p1.id, { data: await productImage("#aa4422", false) });
    expect(await processCutout(claimed)).toBe("stale");
    expect((await getProduct(s.p1.id)).cutoutStatus).toBe("pending");
  });
});
