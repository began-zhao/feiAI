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

test("管理与 API：切换标签保留范围、筛选和模拟参数", async ({ demo, page }) => {
  await demo.open("/admin?tab=tokens");
  await page.getByRole("button", { name: /全团队/ }).click();
  const nav = page.getByRole("navigation", { name: "管理与 API 导航" });
  await nav.getByText(/成员与额度/).click();
  const search = page.getByLabel("搜索姓名或邮箱");
  await search.fill("admin");
  await page.getByRole("button", { name: /^管理员/ }).click();
  await nav.getByText("开放接口文档").click();
  const preview = page.getByRole("region", { name: "生成请求预览" });
  const posts: string[] = [];
  page.on("request", (r) => { if (r.method() === "POST") posts.push(r.url()); });
  await preview.getByRole("button", { name: "TypeScript" }).click();
  await preview.getByRole("button", { name: "16:9" }).click();
  await preview.getByRole("button", { name: "2", exact: true }).click();
  await expect(preview.locator("pre")).toContainText('"aspectRatio": "16:9"');
  await expect(preview.locator("pre")).toContainText('"count": 2');
  await preview.getByRole("button", { name: "模拟请求" }).click();
  await expect(preview.getByRole("status")).toContainText("queued");
  await preview.getByRole("button", { name: "商品视频" }).click();
  await preview.getByRole("button", { name: "10 秒" }).click();
  await expect(preview.getByRole("status")).toHaveCount(0);
  await expect(preview.locator("pre")).toContainText('"duration": 10');
  expect(posts).toEqual([]);
  const taskLink = page.getByRole("navigation", { name: "接口目录" }).getByRole("link", { name: /查任务/ });
  await taskLink.click();
  await expect(page.locator("#getTask h3")).toBeInViewport();
  await nav.getByText("MCP 接入").click();
  await expect(page.getByText("获取个人 Token")).toBeVisible();
  await nav.getByText("API Token").click();
  await expect(page.getByText(/展示全团队已创建/)).toBeVisible();
  await nav.getByText(/成员与额度/).click();
  await expect(search).toHaveValue("admin");
  await expect(page.getByRole("button", { name: /^管理员/ })).toHaveAttribute("aria-pressed", "true");
  await nav.getByText("开放接口文档").click();
  await expect(preview.locator("pre")).toContainText('"aspectRatio": "16:9"');
  await expect(preview.locator("pre")).toContainText('"duration": 10');
  await expect(page.locator("#getTask h3")).toBeInViewport();
  await expect(taskLink).toHaveAttribute("aria-current", "location");
  await page.setViewportSize({ width: 390, height: 844 });
  await nav.getByText("MCP 接入").click();
  await nav.getByText("开放接口文档").click();
  await expect(nav.getByText("开放接口文档")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "账号菜单" }).click();
  await page.getByRole("link", { name: "我的 Token 与 MCP" }).click();
  await expect(page.getByText("我的个人 Token")).toBeVisible();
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
  for (const name of ["generate", "list_audio_models", "generate_audio", "render_film"]) {
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("cell", { name: /download_file\s*仅本机/ })).toBeVisible();
});
