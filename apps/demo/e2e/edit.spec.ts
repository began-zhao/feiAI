import { expect, test } from "./fixtures";

test("换图恢复商品搜索和滚动，精修时临时收起导航", async ({ demo, page }) => {
  await page.setViewportSize({ width: 1250, height: 510 });
  await demo.open("/edit");
  await page.getByRole("button", { name: "商品库 SKU" }).click();
  await page.getByRole("button", { name: "搜索图片" }).click();
  const search = page.getByPlaceholder("搜商品或 SKU…");
  const prefix=(await demo.pageData("studio")).products[0].sku.split("-")[0];
  await search.fill(prefix);
  await expect(page.getByRole("list").getByRole("link").first()).toContainText(prefix);
  const item = page.getByRole("list").getByRole("link").last();
  await item.scrollIntoViewIfNeeded();
  await item.hover();
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(0);
  await item.click();
  await expect(page.getByRole("button", { name: "展开侧边栏" })).toBeVisible();
  await page.getByRole("link", { name: "换一张图" }).click();
  await expect(search).toHaveValue(prefix);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(y, 0);
  await expect(page.getByRole("button", { name: "折叠侧边栏" })).toBeVisible();
});

test("切工具保持位置，缩放平移与蒙版不冲突，双击适应屏幕", async ({ demo, page }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const img = page.getByAltText("要编辑的图片");
  await loaded(img);
  const radio = (name: string) => page.getByRole("radio", { name, exact: true });
  await expect(page.getByRole("complementary", { name: "主导航" })).toHaveCSS("width", "62px");
  const orig = (await img.boundingBox())!;
  await expect(page.getByRole("list", { name: "精修版本链" })).toHaveCount(0);
  for (const op of ["局部重绘", "指令编辑", "消除"]) {
    await radio(op).click();
    await expect.poll(() => img.boundingBox()).toEqual(orig);
  }
  const x = orig.x + orig.width * 0.4, y = orig.y + orig.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -180);
  await expect.poll(async () => (await img.boundingBox())!.width).toBeGreaterThan(orig.width);
  const zoomed = (await img.boundingBox())!;
  expect(Math.abs(zoomed.x + zoomed.width * 0.4 - x)).toBeLessThan(2);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(x + 51, y + 18, { steps: 3 });
  await page.mouse.up({ button: "middle" });
  await expect.poll(async () => (await img.boundingBox())!.x - zoomed.x).toBeCloseTo(51, 0);
  const undo = page.getByRole("button", { name: "撤销涂抹" });
  await expect(undo).toBeDisabled();
  await page.mouse.click(x, y);
  await expect(undo).toBeEnabled();
  await radio("局部重绘").click();
  await expect(page.getByLabel("涂抹要修改的区域")).toHaveJSProperty("clientWidth", Math.round(zoomed.width));
  const mask = page.getByLabel("涂抹要修改的区域");
  expect(await mask.evaluate((el: HTMLCanvasElement, pt) => {
    const r = el.getBoundingClientRect();
    return el.getContext("2d")!.getImageData((pt.x-r.left)*el.width/r.width, (pt.y-r.top)*el.height/r.height, 1, 1).data[3];
  }, { x, y })).toBeGreaterThan(0);
  await undo.click();
  await page.mouse.dblclick(x,y);
  await expect.poll(() => img.boundingBox()).toEqual(orig);
  await expect(undo).toBeDisabled();
  for (const width of [840, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  }
});

test("连续精修可切换上一步和最初原图，空格松开恢复当前成图", async ({ demo, page }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const img = page.getByAltText("要编辑的图片");
  await loaded(img);
  const root = await img.getAttribute("src");
  await page.getByRole("radio", { name: "高清放大" }).click();
  const run = page.getByRole("button", { name: "开始高清放大" });
  await run.click();
  await expect(page.getByRole("button", { name: "对比原图" })).toBeVisible({timeout: 25000});
  await run.click();
  await page.getByRole("button", { name: "选择对比版本" }).click({timeout: 25000});
  await page.getByRole("button", { name: "最初原图" }).click();
  await expect(page.getByAltText("精修前原图")).toHaveAttribute("src", root!);
  await page.getByRole("button", { name: "退出对比" }).click();
  const current = await img.getAttribute("src");
  await img.click();
  await page.keyboard.down("Space");
  await expect(img).toHaveAttribute("src", root!);
  await page.keyboard.up("Space");
  await expect(img).toHaveAttribute("src", current!);
});

/** 演示账号最近生成的一张图（有尺寸） */
async function recentResult(demo: import("./fixtures").Demo) {
  const d = await demo.pageData("edit");
  expect(d.recent.length).toBeGreaterThan(0);
  return d.recent[0] as { id: string; url: string; width: number; height: number };
}

/** 图片真的画出来了（不是坏图） */
async function loaded(img: import("@playwright/test").Locator) {
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 20_000 }).toBe(true);
}

test("编辑页：选一张最近的图扩成 16:9，扣额度，出图后自动切到新版本", async ({ demo, page }) => {
  await demo.open("/edit");
  await expect(page.getByRole("heading", { name: "拖入图片，即刻进入精修暗房" })).toBeVisible();
  const src = await recentResult(demo);
  await page.getByRole("link", { name: "进入精修" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/edit\\?src=result(:|%3A)${src.id}`));

  await page.getByRole("radiogroup", { name: "精修操作" }).getByRole("radio", { name: "扩图" }).click();
  await page.getByRole("radiogroup", { name: "扩图比例" }).getByRole("radio", { name: "16:9" }).click();
  // 扩图默认一次出 2 张
  const before = await demo.credits();
  await page.getByRole("button", { name: "开始扩图", exact: true }).click();
  await expect.poll(() => demo.credits()).toBeLessThan(before);

  const version = page.getByRole("list", { name: "精修版本链" }).getByRole("listitem", { name: /^扩图 1（当前）$/ });
  await expect(version).toBeVisible({ timeout: 20_000 });
  await loaded(version.locator("img"));

  // 结果尺寸：横向扩到 16:9，演示里按原图尺寸算
  const history = (await demo.api(`/api/edits/history?result=${src.id}`)).body;
  expect(history.root).toMatchObject({ id: src.id });
  const [t] = history.versions;
  expect(t).toMatchObject({ status: "succeeded", edit: { op: "outpaint", sourceResultId: src.id } });
  const r = t.results[0];
  expect(Math.abs(r.width / r.height - 16 / 9)).toBeLessThan(0.02);
  expect(r.height).toBe(src.height);
});

test("消除：在图上涂抹后才能提交，结果进编辑记录；任务列表显示操作名", async ({ demo, page }) => {
  await demo.open("/edit");
  const src = await recentResult(demo);
  await demo.open(`/edit?src=result:${src.id}`);
  const submit = page.getByRole("button", { name: "开始消除", exact: true });
  await expect(submit).toBeDisabled();

  const canvas = page.getByLabel("涂抹要修改的区域");
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await expect(submit).toBeEnabled();
  await submit.click();

  const version = page.getByRole("list", { name: "精修版本链" }).getByRole("listitem", { name: /^消除/ }).first();
  await expect(version).toBeVisible({ timeout: 20_000 });
  await loaded(version.locator("img"));

  await demo.open("/tasks");
  await expect(page.getByRole("cell", { name: "图片精修 · 消除" }).first()).toBeVisible();
});

test("接口：参数错误、没涂抹、上传图只能自己用", async ({ demo }) => {
  await demo.open("/edit");
  const src = await recentResult(demo);
  const model = (await demo.pageData("edit")).models[0];
  const post = (body: unknown) => demo.api("/api/edits", { form: { body: JSON.stringify(body) } });
  const base = { source: { kind: "result", id: src.id }, providerId: model.providerId, modelId: model.id, count: 1 };

  expect(await post({ ...base, op: "erase" })).toMatchObject({ status: 400, body: { error: "先在图上涂抹要修改的区域" } });
  expect(await post({ ...base, op: "instruct" })).toMatchObject({ status: 400, body: { error: "写上要怎么改" } });
  expect(await post({ ...base, op: "upscale", scale: 5 })).toMatchObject({ status: 400 });
  expect(await post({ ...base, source: { kind: "upload", id: crypto.randomUUID() }, op: "remove_text" })).toMatchObject({ status: 404 });
  expect((await demo.pageData("edit", `?src=upload:${crypto.randomUUID()}`)).missing).toBe(true);
});

test("画布编辑节点：上游生成完自动放大，原图是上游的图", async ({ demo }) => {
  await demo.open("/canvas");
  const sd = await demo.pageData("studio");
  const product = sd.products.find((p: any) => p.imageUrl);
  const scene = sd.templates.find((t: any) => t.tool === "scene");
  const created = await demo.api("/api/canvases", { body: { name: "编辑节点" } });
  const graph = {
    nodes: [
      { id: "p", type: "product", position: { x: 0, y: 0 }, data: { productId: product.id } },
      { id: "t", type: "template", position: { x: 0, y: 120 }, data: { templateId: scene.id } },
      { id: "g", type: "generate", position: { x: 300, y: 0 }, data: { ratio: "1:1", count: 1, taskIds: [] } },
      { id: "e", type: "edit", position: { x: 620, y: 0 }, data: { op: "upscale", scale: 2, count: 1, taskIds: [] } },
    ],
    edges: [
      { id: "1", source: "p", target: "g", sourceHandle: "product", targetHandle: "product" },
      { id: "2", source: "t", target: "g", sourceHandle: "template", targetHandle: "template" },
      { id: "3", source: "g", target: "e", sourceHandle: "image", targetHandle: "image" },
    ],
  };
  const run = await demo.api(`/api/canvases/${created.body.id}/run`, { body: { graph, mode: "all" } });
  expect(run.status).toBe(201);
  const ids = run.body.runs.map((r: any) => r.taskId);
  const [up, down] = (await demo.waitTasks(ids)).sort((a: any, b: any) => ids.indexOf(a.id) - ids.indexOf(b.id));
  expect([up.status, down.status]).toEqual(["succeeded", "succeeded"]);
  expect(down.edit).toMatchObject({ op: "upscale", sourceResultId: up.results[0].id });
  expect(down.results[0].width).toBe(Math.min(up.results[0].width * 2, 4096));
  const file = await demo.fetchBytes(down.results[0].url);
  expect([file.status, file.type]).toEqual([200, "image/jpeg"]);
});
