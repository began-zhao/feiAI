import { expect, test } from "./fixtures";

test("API 与 MCP：从账号菜单进入，新建 Token 只显示一次，可以吊销；管理员在后台也能看到", async ({ demo, page }) => {
  await demo.open("/studio");
  await page.getByRole("button", { name: "账号菜单" }).click();
  await page.getByRole("link", { name: "管理与 API" }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.getByRole("link", { name: "API Token" }).click();
  await expect(page).toHaveURL(/\/admin\?tab=tokens$/);
  await expect(page.getByRole("heading", { name: "管理与 API" })).toBeVisible();
  await expect(page.getByText("还没有个人 Token")).toBeVisible();

  await page.getByRole("button", { name: "新建 Token" }).click();
  const dialog = page.getByRole("dialog", { name: "新建 Token" });
  await dialog.getByLabel("名称").fill("Claude Desktop");
  await dialog.getByRole("button", { name: "30 天" }).click();
  await dialog.getByRole("button", { name: "创建" }).click();

  const secret = page.getByRole("dialog", { name: "Token「Claude Desktop」已创建" });
  const token = (await secret.locator("code").first().textContent())!;
  expect(token).toMatch(/^feiai_[A-Za-z0-9_-]{32}$/);
  await expect(secret.getByText("/api/v1/me")).toBeVisible();
  await secret.getByRole("button", { name: "我已保存" }).click();

  const row = page.getByRole("row", { name: /Claude Desktop/ });
  await expect(row).toContainText(`${token.slice(0, 10)}…`);
  await expect(row).toContainText("有效");
  await expect(row).toContainText("从未使用");
  // 明文不会再出现
  await expect(page.getByText(token)).toHaveCount(0);

  // 切换到「全团队」视图，管理员也能看到该 Token
  await page.getByRole("button", { name: /全团队/ }).click();
  await expect(page.getByRole("row", { name: /Claude Desktop/ })).toContainText("有效");

  // 切回个人或直接吊销（使用 V3 统一确认弹窗）
  await page.getByRole("row", { name: /Claude Desktop/ }).getByRole("button", { name: "吊销" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "确认吊销" }).click();
  await expect(page.getByRole("row", { name: /Claude Desktop/ })).toContainText("已吊销");
  await expect(page.getByRole("row", { name: /Claude Desktop/ }).getByRole("button", { name: "吊销" })).toHaveCount(0);
});

test("接口文档：由 OpenAPI 渲染，有目录、参数表和请求示例", async ({ demo, page }) => {
  await demo.open("/developer?tab=docs");
  const nav = page.getByRole("navigation", { name: "接口目录" });
  await expect(nav.getByRole("link", { name: /提交生成/ })).toBeVisible();
  await nav.getByRole("link", { name: /查任务/ }).click();
  const section = page.locator("section#getTask");
  await expect(section.getByRole("heading", { name: "查任务" })).toBeVisible();
  await expect(section.getByRole("cell", { name: "wait" })).toBeVisible();
  await expect(section.getByText("?wait=30")).toBeVisible();

  const create = page.locator("section#createTask");
  await expect(create.getByText("请求体（JSON）")).toBeVisible();
  await expect(create.getByRole("cell", { name: /^tool\s*必填$/ })).toBeVisible();
  // 请求示例和返回示例里都有
  await expect(create.getByText(/"aspectRatio": "3:4"/).first()).toBeVisible();
  // 批量有两种请求体
  await expect(page.locator("section#createBatch").getByText("方式二：工作流批次")).toBeVisible();
});

test("MCP 接入：远程地址、本机配置和工具清单", async ({ demo, page }) => {
  await demo.open("/developer?tab=mcp");
  const origin = new URL(page.url()).origin;
  await expect(page.getByText(`claude mcp add --transport http feiai ${origin}/api/mcp`)).toBeVisible();
  await expect(page.getByText('"FEIAI_URL"')).toBeVisible();
  await expect(page.getByRole("cell", { name: /generate/ })).toBeVisible();
  await expect(page.getByRole("cell", { name: /download_file\s*仅本机/ })).toBeVisible();
});
