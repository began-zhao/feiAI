import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { eq, getDb, products, sql } from "@feiai/db";
import {
  AppError,
  claimCutout,
  clearProductCutout,
  createBatch,
  createProduct,
  finishCutout,
  getProduct,
  getStorage,
  importProducts,
  listProducts,
  lookupProducts,
  productStats,
  requestCutout,
  setProductCutout,
  setProductImage,
  updateProduct,
} from "../../src";
import { productImage, seed, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

const jpeg = (color = "#3d6b8c") => productImage(color, false).then((data) => ({ data }));
const png = (color = "#3d6b8c") => productImage(color, true).then((data) => ({ data }));

describe("新建和编辑", () => {
  it("新建带图的商品：key 带随机后缀，开了自动抠图就排队", async () => {
    const p = await createProduct(s.admin.id, { sku: "NEW-1", name: "新品", sellingPoints: [] }, await jpeg());
    expect(p.originalImageKey).toMatch(new RegExp(`^products/${p.id}/original-[0-9a-f]{8}\\.jpg$`));
    expect(p.cutoutStatus).toBe("pending");
    const noImage = await createProduct(s.admin.id, { sku: "NEW-2", name: "无图", sellingPoints: [] });
    expect(noImage.cutoutStatus).toBe("none");
  });

  it("关闭自动抠图时不排队", async () => {
    process.env.CUTOUT_MODEL = "off";
    try {
      const p = await createProduct(s.admin.id, { sku: "OFF-1", name: "x", sellingPoints: [] }, await jpeg());
      expect(p.cutoutStatus).toBe("none");
      await expect(requestCutout([p.id])).rejects.toThrow(/没有开启/);
    } finally {
      process.env.CUTOUT_MODEL = "mock";
    }
  });

  it("SKU 不区分大小写去重", async () => {
    await expect(createProduct(s.admin.id, { sku: "cup-1", name: "x", sellingPoints: [] })).rejects.toThrow("SKU cup-1 已存在");
    await expect(updateProduct(s.p2.id, { sku: "Cup-1" })).rejects.toThrow(/已存在/);
    const same = await updateProduct(s.p1.id, { sku: "cup-1" });
    expect(same.sku).toBe("cup-1");
  });

  it("按文件内容校验图片，不认文件名", async () => {
    await expect(createProduct(s.admin.id, { sku: "BAD-1", name: "x", sellingPoints: [] }, { data: Buffer.from("not an image") })).rejects.toThrow(
      "图片读不出来，可能已损坏",
    );
    const gif = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).gif().toBuffer();
    await expect(setProductImage(s.p1.id, { data: gif })).rejects.toThrow("图片只支持 PNG、JPG、WebP");
    // 校验失败时不会留下半个商品
    expect(await lookupProducts(["BAD-1"])).toEqual([]);
  });

  it("编辑信息、清空类目、归档和恢复", async () => {
    const p = await updateProduct(s.p1.id, { name: "新名字", category: null, sellingPoints: ["a"] });
    expect([p.name, p.category, p.sellingPoints]).toEqual(["新名字", null, ["a"]]);
    expect((await updateProduct(s.p1.id, { archived: true })).archivedAt).toBeInstanceOf(Date);
    expect((await updateProduct(s.p1.id, { archived: false })).archivedAt).toBeNull();
    await expect(updateProduct("00000000-0000-0000-0000-000000000000", { name: "x" })).rejects.toThrow("商品不存在");
  });

  it("换原图：透明图作废并重新排队（包括手动上传的）", async () => {
    expect(s.p1.cutoutStatus).toBe("manual");
    const p = await setProductImage(s.p1.id, await jpeg("#aa3333"));
    expect(p.originalImageKey).not.toBe(s.p1.originalImageKey);
    expect([p.cutoutImageKey, p.cutoutStatus]).toEqual([null, "pending"]);
  });

  it("手动透明图必须有透明通道；改用原图清空透明图", async () => {
    await expect(setProductCutout(s.p1.id, await jpeg())).rejects.toThrow(/透明通道/);
    const p = await setProductCutout(s.p1.id, await png());
    expect(p.cutoutStatus).toBe("manual");
    expect(p.cutoutImageKey).toMatch(/cutout-[0-9a-f]{8}\.png$/);
    const cleared = await clearProductCutout(s.p1.id);
    expect([cleared.cutoutImageKey, cleared.cutoutStatus]).toEqual([null, "none"]);
  });
});

describe("列表和统计", () => {
  beforeEach(async () => {
    await createProduct(s.admin.id, { sku: "TEA-9", name: "白茶礼盒", category: "茶叶", sellingPoints: ["明前采摘"] });
    await createProduct(s.admin.id, { sku: "TEA-10", name: "红茶", category: "茶叶", sellingPoints: [] });
    await updateProduct(s.p2.id, { archived: true });
  });

  it("搜索 SKU、名称、卖点（% _ 按字面匹配）", async () => {
    const skus = async (q: string) => (await listProducts({ q, filter: "all" })).items.map((p) => p.sku).sort();
    expect(await skus("tea")).toEqual(["TEA-10", "TEA-9"]);
    expect(await skus("礼盒")).toEqual(["TEA-9"]);
    expect(await skus("明前")).toEqual(["TEA-9"]);
    expect(await skus("%")).toEqual([]);
  });

  it("类目、缺图、已归档、抠图失败", async () => {
    const skus = async (q: Parameters<typeof listProducts>[0]) => (await listProducts(q)).items.map((p) => p.sku).sort();
    expect(await skus({ filter: "all", category: "茶叶" })).toEqual(["TEA-10", "TEA-9"]);
    expect(await skus({ filter: "no_image" })).toEqual(["TEA-10", "TEA-9"]);
    expect(await skus({ filter: "archived" })).toEqual(["BAG-2"]);
    expect(await skus({ filter: "all" })).toEqual(["CUP-1", "TEA-10", "TEA-9"]);
    await getDb().update(products).set({ cutoutStatus: "failed", cutoutError: "x" }).where(eq(products.id, s.p1.id));
    expect(await skus({ filter: "cutout_failed" })).toEqual(["CUP-1"]);
  });

  it("按创建时间倒序翻页，同一时刻创建的也不重复不遗漏", async () => {
    await getDb().update(products).set({ createdAt: sql`'2026-01-01T00:00:00Z'::timestamptz` });
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listProducts({ filter: "all", limit: 2, cursor });
      seen.push(...page.items.map((p) => p.sku));
      cursor = page.next ?? undefined;
    } while (cursor);
    expect(seen.sort()).toEqual(["CUP-1", "TEA-10", "TEA-9"]);
  });

  it("ids 只返回指定的商品（包括已归档的）", async () => {
    const page = await listProducts({ filter: "all", ids: [s.p2.id] });
    expect(page.items.map((p) => p.sku)).toEqual(["BAG-2"]);
    expect((await listProducts({ filter: "all", ids: [] })).items).toEqual([]);
  });

  it("统计数字和类目（只算没归档的）", async () => {
    expect(await productStats()).toEqual({
      active: 3,
      archived: 1,
      noImage: 2,
      cutoutFailed: 0,
      cutoutActive: 0,
      cutoutMissing: 0,
      categories: [
        { name: "茶叶", count: 2 },
        { name: "杯壶", count: 1 },
      ],
    });
  });

  it("批量生产不能选已归档的商品", async () => {
    await expect(
      createBatch({ userId: s.admin.id, name: "b", tool: "scene", ...s.image, productIds: [s.p2.id], templateIds: [s.scene.id], aspectRatio: "1:1", countPerItem: 1 }),
    ).rejects.toThrow("商品 BAG-2 已归档，恢复后才能用于批量生产");
  });
});

describe("批量导入", () => {
  it("新建、更新、恢复归档、逐个报错", async () => {
    await updateProduct(s.p2.id, { archived: true });
    const files = new Map([["f0", await jpeg()]]);
    const results = await importProducts(
      s.member.id,
      [
        { sku: "NEW-1", name: "新品", category: "杯壶", sellingPoints: ["轻"], image: "f0" },
        { sku: "cup-1", name: "改名" },
        { sku: "BAG-2", category: "" },
        { sku: "NO-NAME" },
        { sku: "NEW-1", name: "重复" },
        { sku: "MISS-IMG", name: "x", image: "f9" },
      ],
      files,
    );
    expect(results.map((r) => [r.sku, r.status, r.error])).toEqual([
      ["NEW-1", "created", undefined],
      ["CUP-1", "updated", undefined],
      ["BAG-2", "updated", undefined],
      ["NO-NAME", "error", "新商品要填名称"],
      ["NEW-1", "error", "同一批里 SKU 重复"],
      ["MISS-IMG", "error", "图片没有上传"],
    ]);
    const [created] = await lookupProducts(["new-1"]);
    expect(created).toMatchObject({ sku: "NEW-1", name: "新品", category: "杯壶", sellingPoints: ["轻"], hasImage: true, archived: false });
    expect((await getProduct(created!.id)).cutoutStatus).toBe("pending");
    // 只改传了的字段
    const cup = await getProduct(s.p1.id);
    expect([cup.name, cup.category, cup.sellingPoints]).toEqual(["改名", "杯壶", ["卖点一", "卖点二"]]);
    const bag = await getProduct(s.p2.id);
    expect([bag.archivedAt, bag.category]).toEqual([null, null]);
  });

  it("坏图片只让这一个商品失败", async () => {
    const results = await importProducts(s.admin.id, [{ sku: "X-1", name: "x", image: "f0" }, { sku: "X-2", name: "y" }], new Map([["f0", { data: Buffer.from("bad") }]]));
    expect(results.map((r) => r.status)).toEqual(["error", "created"]);
    expect(results[0]!.error).toBe("图片读不出来，可能已损坏");
  });
});

describe("抠图队列", () => {
  it("领取、写回，期间换了原图则结果作废", async () => {
    const p = await setProductImage(s.p1.id, await jpeg());
    const claimed = await claimCutout();
    expect([claimed?.id, claimed?.cutoutStatus]).toEqual([p.id, "running"]);
    expect(await claimCutout()).toBeNull();

    await setProductImage(p.id, await jpeg("#119944"));
    expect(await finishCutout(claimed!, { key: "products/x/cutout.png" })).toBe(false);
    expect((await getProduct(p.id)).cutoutStatus).toBe("pending");

    const again = await claimCutout();
    expect(await finishCutout(again!, { key: "products/x/cutout.png" })).toBe(true);
    expect(await getProduct(p.id)).toMatchObject({ cutoutStatus: "done", cutoutImageKey: "products/x/cutout.png", cutoutLockedAt: null });
  });

  it("worker 崩溃：锁超时的商品可以重新领取；归档的不领取", async () => {
    const p = await setProductImage(s.p1.id, await jpeg());
    await setProductImage(s.p2.id, await jpeg());
    await updateProduct(s.p2.id, { archived: true });
    await claimCutout();
    expect(await claimCutout()).toBeNull();
    await getDb().update(products).set({ cutoutLockedAt: sql`now() - interval '11 minutes'` }).where(eq(products.id, p.id));
    expect((await claimCutout())?.id).toBe(p.id);
  });

  it("失败后可以批量重试；正在处理的不重复排队", async () => {
    const p = await setProductImage(s.p1.id, await jpeg());
    const claimed = await claimCutout();
    await finishCutout(claimed!, { error: "没有识别出商品主体" });
    expect(await getProduct(p.id)).toMatchObject({ cutoutStatus: "failed", cutoutError: "没有识别出商品主体" });
    expect((await productStats()).cutoutFailed).toBe(1);

    expect(await requestCutout()).toBe(1);
    expect((await getProduct(p.id)).cutoutStatus).toBe("pending");
    expect(await requestCutout([p.id])).toBe(0);
    // 没有原图的商品不排队
    const noImage = await createProduct(s.admin.id, { sku: "N-1", name: "x", sellingPoints: [] });
    expect(await requestCutout([noImage.id])).toBe(0);
  });

  it("不传 ids 时补齐透明图：失败的和从没抠过的；手动上传、已归档的不动", async () => {
    // 模拟升级前就有原图、从没抠过的商品
    await getDb().update(products).set({ originalImageKey: "products/x/original.jpg", cutoutStatus: "none" }).where(eq(products.id, s.p1.id));
    await getDb().update(products).set({ originalImageKey: "products/y/original.jpg", cutoutStatus: "none" }).where(eq(products.id, s.p2.id));
    await updateProduct(s.p2.id, { archived: true });
    expect((await productStats()).cutoutMissing).toBe(1);
    expect(await requestCutout()).toBe(1);
    expect((await getProduct(s.p1.id)).cutoutStatus).toBe("pending");
    expect((await getProduct(s.p2.id)).cutoutStatus).toBe("none");
    expect((await productStats()).cutoutMissing).toBe(0);
  });

  it("文件按 key 存取：换图前后两个 key 都还在（旧的被缓存的地址不会 404）", async () => {
    const old = s.p1.originalImageKey!;
    await setProductImage(s.p1.id, await jpeg("#000000"));
    expect(await getStorage().get(old)).not.toBeNull();
  });
});

describe("AppError 的类型", () => {
  it("不存在是 not_found，其余是 invalid", async () => {
    const e1 = await getProduct("00000000-0000-0000-0000-000000000000").catch((e) => e);
    expect(e1).toBeInstanceOf(AppError);
    expect((e1 as AppError).code).toBe("not_found");
  });
});
