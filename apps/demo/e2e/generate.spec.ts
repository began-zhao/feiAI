import { expect, test } from "./fixtures";

test("工作台生成：先扣额度，出图后显示在最前面", async ({ demo, page }) => {
  await demo.open("/studio");
  const sd = await demo.pageData("studio");
  const tasksRes = await demo.api("/api/tasks?limit=20");
  const sample = (tasksRes.body?.tasks ?? []).find(
    (t: any) => t.status === "succeeded" && t.tool === "scene" && t.productId && t.templateId,
  );
  const product =
    (sample && sd.products.find((p: any) => p.id === sample.productId)) ??
    sd.products.find((p: any) => p.sku === "DEMO-1023") ??
    sd.products[0];
  const scene =
    (sample && sd.templates.find((t: any) => t.id === sample.templateId)) ??
    sd.templates.find((t: any) => t.tool === "scene")!;
  const before = await demo.credits();

  // 关联商品库 SKU + 场景预设 + 设置 2 张，确保命中演示站预置池
  await page.getByRole("button", { name: /商品\/图/ }).click();
  await page.getByRole("button", { name: "商品库 SKU" }).click();
  await page.getByRole("button", { name: new RegExp(product.sku) }).first().click();

  await page.getByRole("button", { name: "风格" }).click();
  await page.getByRole("button", { name: scene.name }).first().click();

  await page.getByRole("button", { name: /\d+:\d+ · \d+张/ }).click();
  await page.getByRole("button", { name: "2 张" }).click();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "开始生成" }).click();
  await expect.poll(() => demo.credits()).toBeLessThan(before);
  const charged = await demo.credits();
  await expect(page.getByText(/排队中|AI 渲染|高清写入/).first()).toBeVisible();

  const first = page.locator("main article").first();
  await expect(first.locator("img")).toHaveCount(2, { timeout: 20_000 });
  expect(await demo.credits()).toBe(charged);
});

test("图生视频：有封面，文件支持 Range 读取", async ({ demo }) => {
  await demo.open("/studio");
  const sd = await demo.pageData("studio");
  const product = sd.products.find((p: any) => p.sku === "DEMO-1023");
  const tpl = sd.templates.find((t: any) => t.tool === "video");
  const model = sd.models.find((m: any) => m.tools.includes("video"));
  const res = await demo.api("/api/tasks", {
    body: { tool: "video", providerId: model.providerId, modelId: model.id, productId: product.id, templateId: tpl.id, aspectRatio: "3:4", count: 1, duration: 5 },
  });
  expect(res.status).toBe(201);
  const [task] = await demo.waitTasks([res.body.id]);
  expect(task.status).toBe("succeeded");
  expect(task.results[0]).toMatchObject({ type: "video" });
  expect(task.results[0].posterUrl).toBeTruthy();
  const part = await demo.fetchBytes(task.results[0].url, { headers: { Range: "bytes=0-99" } });
  expect([part.status, part.bytes.length]).toEqual([206, 100]);
});

test("新建的商品没有预置结果：失败、说明原因、退回额度", async ({ demo }) => {
  await demo.open("/products");
  const created = await demo.postPng("/api/products", { sku: "MY-001", name: "我的新品", sellingPoints: "轻量，耐用" }, "image");
  expect(created.status).toBe(201);
  expect(created.body.product.imageUrl).toMatch(/^\/api\/files\/products\//);
  const img = await demo.fetchBytes(created.body.product.imageUrl);
  expect([img.status, img.type]).toEqual([200, "image/png"]);
  expect((await demo.postPng("/api/products", { sku: "MY-001", name: "重复" }, "image")).status).toBe(409);

  const sd = await demo.pageData("studio");
  const scene = sd.templates.find((t: any) => t.tool === "scene");
  const model = sd.models.find((m: any) => m.tools.includes("scene"));
  const before = await demo.credits();
  const res = await demo.api("/api/tasks", {
    body: { tool: "scene", providerId: model.providerId, modelId: model.id, productId: created.body.product.id, templateId: scene.id, aspectRatio: "1:1", count: 1 },
  });
  const [task] = await demo.waitTasks([res.body.id]);
  expect(task).toMatchObject({ status: "failed", errorLabel: "演示站没有这个组合的预置结果" });
  expect(await demo.credits()).toBe(before);
});

test("参数错误的提示和正式版一致", async ({ demo }) => {
  await demo.open("/studio");
  const bad = await demo.api("/api/tasks", { body: { tool: "scene", providerId: "x", modelId: "y", aspectRatio: "1:1", count: 1 } });
  expect(bad).toEqual({ status: 400, body: expect.objectContaining({ error: "模型不可用，请检查供应商配置" }) });
});

test("上传参考图：读出尺寸；假图片被拒绝", async ({ demo }) => {
  await demo.open("/studio");
  const up = await demo.postPng("/api/uploads", {}, "file", [120, 80]);
  expect(up.status).toBe(201);
  expect(up.body).toMatchObject({ width: 120, height: 80 });
  const fake = await demo.page.evaluate(async () => {
    const f = new FormData();
    f.set("file", new File(["hello"], "a.png", { type: "image/png" }));
    return (await fetch("/api/uploads", { method: "POST", body: f })).status;
  });
  expect(fake).toBe(400);
});
