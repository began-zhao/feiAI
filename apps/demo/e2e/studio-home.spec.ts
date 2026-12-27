import { expect, test } from "./fixtures";

test("创作首页按可见区域显示浮岛，技能和首排案例避免同图", async ({ demo, page }) => {
  await demo.open("/studio");
  const hero = page.getByRole("heading", { name: "选定商品，所想即成片" });
  await expect(hero).toBeVisible();
  const tiles = page.locator(".skill-tile");
  const wall = page.getByRole("region", { name: "团队案例" });
  await expect(wall.locator(".lib-card").first()).toBeVisible();
  const images = await wall.locator(".lib-wall > div > :first-child img").evaluateAll((els) => els.map((e) => e.getAttribute("src")));
  const covers = await tiles.locator(".skill-art > img").evaluateAll((els) => els.slice(0, 6).map(e => e.getAttribute("src")));
  expect(covers.length).toBeGreaterThanOrEqual(5);
  expect(covers.filter((x) => images.includes(x))).toEqual([]);
  await tiles.first().click();
  const dialog = page.getByRole("dialog", { name: "技能详情" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toHaveCount(0);
  for (const [width, height] of [[1659, 917], [1366, 768], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const dock = page.getByRole("button", { name: "回到创作", exact: true });
    await expect(dock).toBeHidden();
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(dock).toBeVisible();
    await dock.click();
    await expect(dock).toBeHidden();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  }
});

test("筛选、复刻、进入已有精修页面再返回，保留案例和浏览位置", async ({ demo, page }) => {
  await demo.open("/studio");
  const wall = page.getByRole("region", { name: "团队案例" });
  await wall.getByRole("button", { name: "最新" }).click();
  await wall.getByRole("button", { name: /案例类型/ }).click();
  await page.getByRole("dialog", { name: "案例类型" }).getByText("图片").click();
  const search = wall.getByRole("searchbox");
  await search.fill("·");
  const item = wall.locator(".lib-card > button").first();
  await expect(item).toBeVisible();
  await page.evaluate(() => scrollTo(0, 320));
  const name = await item.getAttribute("aria-label");
  await item.click();
  const detail = page.getByRole("dialog", { name: name!, exact: true });
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "沉浸浏览" }).click();
  await page.keyboard.press("ArrowDown");
  await expect(detail).toHaveCount(0);
  await expect(page.getByRole("button", { name: "显示详情" })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await detail.getByRole("button", { name: "显示详情" }).click();
  const y = await page.evaluate(() => scrollY);
  expect(y).toBeGreaterThan(100);
  await detail.getByRole("button", { name: /全部 .*款/ }).click();
  await page.getByRole("dialog", { name: "选择商品" }).getByRole("button", { name: /SKU-|DEMO-/ }).and(page.locator(":enabled")).first().click();
  await detail.getByRole("button", { name: /用此商品生成/ }).click();
  await detail.getByRole("link", { name: "精修" }).click();
  await expect(page).toHaveURL(/\/edit\?src=result/);
  await page.getByRole("link", { name: "返回案例" }).click();
  await expect(detail.getByRole("link", { name: "精修" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(search).toHaveValue("·");
  await expect(wall.getByRole("button", { name: "最新" })).toHaveAttribute("aria-selected", "true");
  await expect(wall.getByRole("button", { name: "案例类型 · 图片" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0);
});
