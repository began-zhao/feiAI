import { expect, test } from "./fixtures";

const APP_PAGES = ["/studio", "/products", "/assets", "/edit", "/tasks", "/batch", "/batch/new", "/canvas", "/layouts", "/admin", "/admin?tab=members", "/admin?tab=models", "/admin?tab=tokens", "/developer", "/developer?tab=docs", "/developer?tab=mcp"];

test("首页进入演示，所有页面都能打开且没有报错", async ({ demo, page }) => {
  await page.goto("/");
  await expect(page.locator("h1").first()).toBeVisible();
  await page.getByRole("link", { name: "进入演示" }).first().click();
  await page.waitForURL(/\/studio$/);
  await expect(page.getByRole("button", { name: /^生成 \d+ 张$/ })).toBeVisible();
  await expect(page.getByText("DEMO", { exact: true })).toBeVisible();

  for (const path of APP_PAGES) {
    await demo.open(path);
    await expect(page.locator("main").first(), path).not.toBeEmpty();
  }
});

test("浅色主题", async ({ demo, page, context }) => {
  await context.addCookies([{ name: "theme", value: "light", url: "http://127.0.0.1:4173" }]);
  await demo.open("/studio");
  await expect(page.locator("html")).not.toHaveClass(/dark/);
});

test("强制刷新后重新被 Service Worker 接管", async ({ demo, page }) => {
  await demo.open("/studio");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Page.reload", { ignoreCache: true });
  await expect(page.getByRole("button", { name: /^生成 \d+ 张$/ })).toBeVisible();
  expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});

test("不存在的页面和 id 显示提示", async ({ demo, page }) => {
  await demo.open("/batch/00000000-0000-4000-8000-000000000001");
  await expect(page.getByText("批次不存在")).toBeVisible();
  await page.goto("/nope");
  await expect(page.getByText("页面不存在")).toBeVisible();
  // 这两个页面本来就会请求失败，不算报错
  demo.errors.length = 0;
});

test.describe("手机宽度", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const path of ["/", "/studio", "/products", "/templates", "/batch", "/canvas", "/assets", "/edit", "/layouts", "/developer", "/developer?tab=docs", "/developer?tab=mcp", "/admin?tab=tokens"]) {
    test(`${path} 没有横向滚动`, async ({ demo, page }) => {
      if (path === "/") await page.goto(path);
      else await demo.open(path);
      await page.waitForLoadState("networkidle");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  }
});
