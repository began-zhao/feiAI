import { unzipSync } from "fflate";
import { expect, test } from "./fixtures";

test("批量生产：界面上新建，全部完成后挑图、打包下载、重跑一格", async ({ demo, page }) => {
  await demo.open("/batch/new");
  // 跳过还没拍图的商品（演示站里没有它的预置结果，生成会失败）
  const items = page
    .locator("main ul li button")
    .filter({ hasText: /DEMO-|SKU-/ })
    .filter({ hasNotText: "待拍摄" });
  await items.nth(0).click();
  await items.nth(1).click();
  await expect(page.getByText(/风格模板\s*已选 1 款/)).toBeVisible();
  await page.getByRole("radio", { name: "画布工作流", exact: true }).click();
  await expect(page.getByText(/\d+ 张图片 \+ \d+ 条视频/)).toBeVisible();
  await page.getByRole("radio", { name: "模板矩阵", exact: true }).click();
  const submit = page.getByRole("button", { name: /开始批量生成|启动工作流批量/ });
  await expect(submit).toBeEnabled();
  await submit.click();
  await page.waitForURL(/\/batch\/[0-9a-f-]{36}$/);
  const batchId = page.url().split("/").pop()!;

  await expect(page.locator("tbody button[aria-pressed]")).toHaveCount(4, { timeout: 45_000 });
  await expect(page.getByLabel("本批次精选")).toHaveCount(0);
  await page.getByRole("button", { name: "更多操作" }).click();
  await page.getByRole("button", { name: /每格自动精选第 1/ }).click();

  await expect(page.getByRole("button", { name: "展开精选" })).toBeVisible();
  await expect(page.locator("tbody button[aria-pressed=true]")).toHaveCount(2);

  const zip = await demo.fetchBytes(`/api/batches/${batchId}/download?presets=original,taobao-1x1&fit=contain`);
  expect(zip.status).toBe(200);
  expect(zip.disposition).toMatch(/filename\*=UTF-8''/);
  const files = unzipSync(new Uint8Array(zip.bytes));
  const names = Object.keys(files);
  expect(names).toContain("说明.txt");
  expect(names.some((f) => /淘宝-天猫 主图 1:1 800x800\/.+\.jpg$/.test(f))).toBe(true);
  expect(names.some((f) => /\/原图\/.+\.webp$/.test(f))).toBe(true);
  const jpg = files[names.find((f) => f.endsWith(".jpg"))!]!;
  expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8]);

  const { batch } = (await demo.api(`/api/batches/${batchId}`)).body;
  const cell = Object.keys(batch.cells)[0]!;
  const [productId, column] = cell.split("|");
  const rerun = await demo.api(`/api/batches/${batchId}/rerun`, { body: { productId, column } });
  expect(rerun.status).toBe(201);
  const [task] = await demo.waitTasks([rerun.body.id]);
  expect(task.status).toBe("succeeded");
  const after = (await demo.api(`/api/batches/${batchId}`)).body.batch;
  expect(after.cells[cell].task.id).toBe(rerun.body.id);
  // 之前勾选的图保留
  expect(after.cells[cell].kept.length).toBeGreaterThanOrEqual(1);
});

test("工作流批次：每个商品跑整张图，下游等上游出图后自动开始", async ({ demo }) => {
  await demo.open("/batch/new");
  const bn = await demo.pageData("batch-new");
  const wf = bn.workflows[0];
  const productIds = bn.products
    .filter((p: any) => /^(DEMO|SKU)-/.test(p.sku) && p.imageUrl)
    .slice(0, 2)
    .map((p: any) => p.id);
  const res = await demo.api("/api/batches", {
    body: { kind: "workflow", name: "演示工作流批次", workflowId: wf.id, productIds, values: {} },
  });
  expect(res.status).toBe(201);

  let cells: any[] = [];
  await expect
    .poll(
      async () => {
        cells = Object.values((await demo.api(`/api/batches/${res.body.id}`)).body.batch.cells);
        return cells.length === 4 && cells.every((c) => c.task?.status === "succeeded");
      },
      { timeout: 60_000, intervals: [1000] },
    )
    .toBe(true);
  expect(cells.some((c) => c.task.results[0]?.type === "video")).toBe(true);
});

test("批次矩阵原位精选，检查漏选并从预览、精修和同事确认返回", async ({ demo, page }) => {
  await demo.open("/batch");
  const list = (await demo.api("/api/batches")).body.batches;
  const sample = list.find((b: any) => b.failed && b.picked);
  expect(sample, "需要包含失败和精选的演示批次").toBeDefined();
  const { batch } = (await demo.api("/api/batches/" + sample.id)).body;
  for (const [key, cell] of Object.entries<any>(batch.cells)) {
    if (key.split("|")[0] !== batch.products[0].id) continue;
    for (const result of cell.task.results.filter((r: any) => r.picked)) {
      await demo.api("/api/results/" + result.id, { method: "PATCH", body: { picked: false } });
    }
  }
  await demo.open("/batch");
  const updated = (await demo.api("/api/batches")).body.batches.find((b: any) => b.id === sample.id);
  const current = (await demo.api("/api/batches/" + sample.id)).body.batch;
  const unpicked = Object.entries(current.cells).filter(
    ([, cell]: [string, any]) =>
      cell.task?.status === "succeeded" && cell.task.results.length && ![...cell.task.results, ...cell.kept].some((r) => r.picked),
  );
  expect(updated.pending).toBe(unpicked.length);
  await expect(page.getByRole("button", { name: "待选图" })).toHaveCount(0);
  await page.locator(`a[href="/batch/${sample.id}?filter=failed"]`).click();
  const gridCells = page.locator("tbody td[id]");
  await expect(gridCells).toHaveCount(updated.failed);
  await page.getByRole("link", { name: "批量生产", exact: true }).last().click();
  await page.locator(`main a[href="/batch/${sample.id}"]`).click();
  await expect(gridCells).toHaveCount(Object.keys(current.cells).length);
  await page.setViewportSize({ width: 1280, height: 720 });
  const tray = page.getByLabel("本批次精选");
  await expect(tray).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(720);
  await tray.getByRole("button", { name: /覆盖/ }).click();
  const menu = page.getByRole("button", { name: "筛选作品" });
  await expect(menu).toHaveText("未精选的商品");
  await page.setViewportSize({ width: 1440, height: 900 });
  const missing = await gridCells.count();
  const item = page.locator("tbody button[aria-pressed]").first();
  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "true");
  await expect(gridCells).toHaveCount(missing);
  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "false");
  await menu.click();
  await page.getByRole("button", { name: "未精选的风格组合" }).click();
  await expect(gridCells).toHaveCount(unpicked.length);
  await expect(page.getByText("生成失败", { exact: true })).toHaveCount(0);
  const tiles = page.locator("tbody button[aria-pressed]");
  const totalTiles = await tiles.count();
  const first = tiles.first();
  const before = await first.boundingBox();
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(tiles).toHaveCount(totalTiles);
  const afterPick = await first.boundingBox();
  expect(afterPick!.x).toBeCloseTo(before!.x, 0);
  expect(afterPick!.y).toBeCloseTo(before!.y, 0);
  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "视图尺寸" }).click();
  await page.getByRole("button", { name: "宽松", exact: true }).click();
  await page.getByRole("button", { name: "预览", exact: true }).first().click();
  const preview = page.getByRole("dialog", { name: /预览/ });
  const label = await preview.getByRole("heading").innerText();
  await page.keyboard.press("ArrowRight");
  await expect(preview.getByRole("button", { name: "第 2 项候选" })).toHaveAttribute("aria-pressed", "true");
  await preview.getByRole("link", { name: "去精修" }).click();
  await page.getByRole("link", { name: /返回批次/ }).click();
  await expect(preview.getByRole("heading")).toHaveText(label);
  await expect(preview.getByRole("button", { name: "第 2 项候选" })).toHaveAttribute("aria-pressed", "true");
  await preview.getByRole("button", { name: "请同事确认" }).click();
  await expect(page.getByRole("button", { name: "发起确认" })).toBeVisible();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(preview.getByRole("heading")).toHaveText(label);
  await expect(preview.getByRole("button", { name: "第 2 项候选" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("c");
  await expect(preview.getByRole("button", { name: /已精选/ })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "视图尺寸" })).toHaveText("宽松");
  await expect(menu).toHaveText("未精选的风格组合");
  await expect(tiles).toHaveCount(totalTiles);
  await expect(tiles.nth(1)).toHaveAttribute("aria-pressed", "true");
  await tray.getByRole("button", { name: "展开精选" }).click();
  const selected = tray.getByRole("button", { name: /预览精选/ });
  await expect(selected).toHaveCount(updated.picked + 1);
  await selected.first().click();
  await expect(preview).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(tray.getByText("按商品分组")).toBeVisible();
  await tray
    .getByRole("button", { name: /取消精选/ })
    .first()
    .click();
  await expect(selected).toHaveCount(updated.picked);
  await page.keyboard.press("Escape");
  await expect(tray.getByRole("button", { name: "展开精选" })).toBeVisible();
  await expect(tiles).toHaveCount(totalTiles);
  await page.getByRole("button", { name: "清除筛选" }).click();
  await expect(gridCells).toHaveCount(Object.keys(current.cells).length);
  await page.getByRole("button", { name: "预览", exact: true }).first().click();
  const firstTitle = await preview.getByRole("heading").innerText();
  await page.keyboard.press("ArrowDown");
  await expect(preview.getByRole("heading")).not.toHaveText(firstTitle);
  await page.keyboard.press("ArrowUp");
  await expect(preview.getByRole("heading")).toHaveText(firstTitle);
  await page.keyboard.press("Escape");
  await expect(tray.getByRole("button", { name: "按 SKU 打包下载" })).toBeVisible();
});

test("批次胶片按可用宽度展示，视频悬停播放，返回恢复筛选和位置", async ({ demo, page }) => {
  await demo.open("/batch");
  const batches = (await demo.api("/api/batches")).body.batches;
  const sample = batches.find((b: any) => b.covers.length === 7 && b.works > 7);
  const videoBatch = batches.find((b: any) => b.covers.some((c: any) => c.videoUrl));
  expect(sample).toBeTruthy();
  expect(videoBatch).toBeTruthy();
  const row = page.locator(`main a[href="/batch/${sample.id}"]`);
  for (const [width, count] of [
    [1600, 7],
    [1280, 6],
    [1024, 4],
    [834, 7],
    [440, 5],
    [390, 4],
  ] as const) {
    await page.setViewportSize({ width, height: 720 });
    await expect(row.locator(".batch-frame:visible")).toHaveCount(count);
    await expect(row.locator(".batch-extra:visible")).toHaveText("+" + (sample.works - count));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  const video = page.locator(`main a[href="/batch/${videoBatch.id}"] video`).first();
  await video.hover();
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "有异常", exact: true }).hover();
  await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true);

  await page.getByRole("button", { name: "按生产方式筛选" }).click();
  await page.getByRole("button", { name: "画布工作流", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索批次" });
  const query = videoBatch.name.slice(0, 3);
  await search.fill(query);
  await page.setViewportSize({ width: 834, height: 320 });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBeGreaterThan(0);
  await page.locator(`main a[href="/batch/${videoBatch.id}"]`).click();
  await page.getByRole("link", { name: "批量生产", exact: true }).last().click();
  await expect(search).toHaveValue(query);
  await expect(page.getByRole("button", { name: "按生产方式筛选" })).toHaveText("画布工作流");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
});
