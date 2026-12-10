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

describe("图片编辑里的抠图（本机供应商）", () => {
  it("注册后 worker 领取抠图任务，输出和原图一样大的透明 PNG；只支持抠图", async () => {
    const { createEditTask, registerLocalProvider, saveUpload } = await import("@feiai/core");
    const { cutoutSubmit } = await import("../../src");
    const { drain } = await import("../../../core/test/integration/helpers");
    const { eq, getDb, results } = await import("@feiai/db");
    registerLocalProvider((req) => cutoutSubmit(req));
    const up = await saveUpload(s.member.id, await productImage("#3d6b8c", false), "image/jpeg");
    const t = await createEditTask(s.member.id, { source: { kind: "upload", id: up.id }, op: "cutout", providerId: "local", modelId: "cutout", count: 1 });
    await drain();
    const [r] = await getDb().select().from(results).where(eq(results.taskId, t.id));
    expect(r).toBeDefined();
    const png = (await getStorage().get(r!.storageKey!))!.data;
    const meta = await sharp(png).metadata();
    expect([meta.format, meta.hasAlpha]).toEqual(["png", true]);
    // 编辑里的抠图保持原图尺寸（商品透明图才裁到主体），背景变透明
    expect([meta.width, meta.height]).toEqual([up.width, up.height]);
    const { data: px } = await sharp(png).extractChannel(3).raw().toBuffer({ resolveWithObject: true });
    expect(px[0]).toBeLessThan(16);
    await expect(cutoutSubmit({ model: "cutout", prompt: "", aspectRatio: "1:1", count: 1, references: [] })).rejects.toThrow("本机只支持抠图");
  });
});
