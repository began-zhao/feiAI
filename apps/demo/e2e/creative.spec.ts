import { test, expect } from "./fixtures";

test("精修：更多工具与悬停文字互斥，关闭后重新移入才展开", async ({ page, demo }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const rail = page.getByRole("radiogroup", { name: "精修操作" });
  const toggle = rail.getByRole("button", { name: "更多工具" });
  const label = toggle.getByText("更多工具");
  const icon = toggle.locator("svg");
  await expect(icon).toBeVisible();
  await expect(page.getByRole("complementary", { name: "主导航" })).toHaveCSS("width", "62px");
  const pos = await icon.boundingBox();
  const width = (await rail.boundingBox())!.width;
  await icon.hover();
  await expect(label).toHaveCSS("opacity", "1");
  await icon.click();
  const panel = page.locator(".rt-picker");
  await expect(panel).toBeVisible();
  await expect(rail).toHaveCSS("width", width + "px");
  expect(await icon.boundingBox()).toEqual(pos);
  const gap = (await panel.boundingBox())!.x - (await rail.boundingBox())!.x - width;
  expect(gap).toBeGreaterThanOrEqual(10);
  expect(gap).toBeLessThanOrEqual(12);
  await panel.hover();
  await icon.hover();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(label).toHaveCSS("opacity", "0");
  await page.mouse.move(600, 200);
  await icon.hover();
  await expect(label).toHaveCSS("opacity", "1");
  await toggle.click();
  await rail.getByRole("radio", { name: "局部重绘" }).click();
  await expect(panel).toBeHidden();
  await expect(rail.getByRole("radio", { name: "局部重绘" })).toBeChecked();
});

test("非整数切分、免扣点、回到原版本保存单分支、跨 SKU 精修", async ({ page, demo }) => {
  await page.setViewportSize({ width: 834, height: 850 });
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const before = await demo.credits();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("更多工具").click();
  await button("固定宫格切分").click();
  await button("宫格切分").click();
  await page.getByRole("spinbutton").first().fill("9");
  await page.getByRole("spinbutton").last().fill("4");
  await button("应用宫格切分").click();
  await expect(page.getByRole("listitem", { name: /^宫格切分/ })).toHaveCount(36);
  await expect(button("下载全部")).toBeVisible();
  await page.getByRole("listitem", { name: "原图" }).click();
  await button("更多工具").click();
  await button("基础调色").click();
  await page.getByRole("slider", { name: /亮度/ }).fill("57");
  await button("应用基础调色").click();
  await expect(page.getByRole("listitem", { name: "基础调色（当前）" })).toBeVisible();
  await button("更多操作").click();
  await button("保存工作流").click();
  await page.getByLabel("名称", { exact: true }).fill("验收调色");
  await button("保存到技能库").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const item = (await demo.api("/api/library")).body.skills.find((s: any) => s.name === "验收调色");
  expect(item.steps).toHaveLength(1);
  expect(item.steps[0]).toMatchObject({ tool: "adjust", brightness: 57 });
  expect(await demo.credits()).toBe(before);
  await button("更多操作").click();
  await button("使用精修技能").click();
  await page.getByRole("button", { name: /验收调色/ }).click();
  await button("批量处理").click();
  const checks = page.getByRole("dialog").getByRole("checkbox");
  await checks.nth(0).click();
  await checks.nth(1).click();
  await button("开始批量精修").click();
  await expect(page).toHaveURL(/\/batch\//);
  await page.getByRole("link", { name: "返回精修" }).click();
  await expect(page.getByRole("listitem", { name: "基础调色（当前）" })).toBeVisible();
});
test("套图费用页可添加、无扣费、取消编组后仅操作单个节点", async ({ page, demo }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { method: "POST", body: { name: "套图验证" } })).body;
  await demo.open("/canvas/" + id);
  const before = await demo.credits();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
  await button("商品套图").click();
  await page.getByRole("complementary", {name:"商品套图"}).locator("button:has(img)").first().click();
  await button("查看工作流及费用").click();
  await button("添加到画布").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await expect.poll(() => demo.credits()).toBe(before);
  await button("管理分组").click();
  await button("取消编组").click();
  await expect(button("管理分组")).toHaveCount(0);
  await page.locator(".react-flow__node").first().click();
  await expect(page.locator(".cv-dock")).toBeVisible();
  await expect(page.locator(".cv-group-bar")).toHaveCount(0);
});
test("精修结果送画布，基础处理生成新图，保留来源与位置", async ({ page, demo }) => {
  await demo.open("/edit");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("link", { name: "进入精修" }).first().click();
  await button("更多操作").click();
  await button("送入画布").click();
  await button("新建画布").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.locator(".react-flow__node").first().click();
  await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
  await button("裁剪旋转").first().click();
  await button("旋转 90°").click();
  await button("应用到画布").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect.poll(async () => (await demo.api("/api/canvases/" + page.url().split("/").at(-1))).body.canvas.graph.nodes.length).toBe(2);
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
});
test("宫格指定版本重放，尺寸适配支持自定义和成组下载", async ({ page, demo }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("更多工具").click();
  await button("宫格切分").click();
  await button("2×2").click();
  await button("应用宫格切分").click();
  await page.getByRole("listitem", { name: "宫格切分 3" }).click();
  await expect(page.getByLabel("实时预览")).toHaveCount(0);
  await button("更多工具").click();
  await button("基础调色").click();
  await button("应用基础调色").click();
  await expect(page.getByRole("listitem", { name: "基础调色（当前）" })).toBeVisible();
  await button("更多操作").click();
  await button("保存工作流").click();
  await page.getByLabel("名称", { exact: true }).fill("第三格调色");
  await button("保存到技能库").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const item = (await demo.api("/api/library")).body.skills.find((s: any) => s.name === "第三格调色");
  expect(item.steps[0]).toMatchObject({ tool: "grid", outputIndex: 2 });
  await page.getByRole("listitem", { name: "原图" }).click();
  await button("更多操作").click();
  await button("使用精修技能").click();
  await page.getByRole("button", { name: /第三格调色/ }).click();
  await button("自动执行 · 0 点").click();
  await expect(page.getByRole("listitem", { name: /^基础调色/ })).toHaveCount(2);
  await button("更多工具").click();
  await button("尺寸适配").click();
  await button("自定义").click();
  await button("应用尺寸适配").click();
  await expect(page.getByRole("listitem", { name: /^尺寸适配/ })).toHaveCount(2);
  const download = page.waitForEvent("download");
  await button("下载全部").click();
  expect((await download).suggestedFilename()).toMatch(/zip$/);
  await page.reload();
  await expect(page.getByRole("listitem", { name: "尺寸适配 1（当前）" })).toBeVisible();
  await expect(page.getByLabel("实时预览")).toHaveCount(0);
});
test("图层分离可抠图、手填标题、换背景、送排版并返回精修", async ({ page, demo }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("更多工具").click();
  await button("图层分离").click();
  await page.getByLabel("可编辑标题").fill("新品上市");
  await button("暗调渐变").click();
  if (await button("抠图后继续分层").isVisible()) await button("抠图后继续分层").click();
  await button("送入模板排版").click({ timeout: 20000 });
  await expect(page).toHaveURL(/layouts\//);
  const doc = (await demo.api("/api" + new URL(page.url()).pathname)).body.doc;
  expect(doc.layers.map((l: any) => l.name)).toEqual(["背景", "原图参考", "商品图", "标题"]);
  expect(doc.layers[3].text).toBe("新品上市");
  await page.getByText("返回精修", { exact: true }).click();
  await expect(page).toHaveURL(/edit\?/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("打光保留画幅和保护选项，尺寸导出不切换当前版本", async ({ page, demo }) => {
  await page.setViewportSize({ width: 834, height: 850 });
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("更多工具").click();
  await button("智能打光").click();
  await button("高级轮廓光").click();
  await button("画幅 · 原图").click();
  await button("4:5").click();
  await page.keyboard.press("Escape");
  await button("商品保护 · 3").click();
  await page.getByRole("checkbox", { name: "包装文字与 Logo" }).uncheck();
  await page.keyboard.press("Escape");
  await button("开始智能打光").click();
  await expect(page.getByRole("listitem", { name: /^智能打光.*当前/ })).toBeVisible({ timeout: 25000 });
  const img = page.getByAltText("要编辑的图片");
  await expect.poll(async () => img.evaluate((i: HTMLImageElement) => Math.round((100 * i.naturalWidth) / i.naturalHeight))).toBe(80);
  const previous = page.url();
  await button("更多工具").click();
  await button("尺寸适配").click();
  await button("1:1").click();
  const download = page.waitForEvent("download");
  await button("保存并打包下载").click();
  await download;
  await expect(page).toHaveURL(previous);
  await expect(page.getByLabel("实时预览")).toBeVisible();
});

test("更换背景支持原地抠图，送画布后可带着工具参数进入精修", async ({ page, demo }) => {
  await demo.open("/edit");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("link", { name: "进入精修" }).first().click();
  await button("更多工具").click();
  await button("更换背景").click();
  await button("渐变").click();
  await expect(page.getByLabel("实时预览").or(button("抠图并继续"))).toBeVisible();
  if (await button("抠图并继续").isVisible()) await button("抠图并继续").click();
  await expect(page.getByLabel("实时预览")).toBeVisible({ timeout: 20000 });
  await expect(button("渐变")).toHaveAttribute("aria-pressed", "true");
  await button("应用更换背景").click();
  await expect(page.getByRole("listitem", { name: "更换背景（当前）" })).toBeVisible();
  await button("更多操作").click();
  await button("送入画布").click();
  await button("新建画布").click();
  await page.locator(".react-flow__node").first().click();
  await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
  await button("宫格切分").click();
  await button("4×4").click();
  await button("进入图片精修").click();
  await expect(button("4×4")).toHaveAttribute("aria-pressed", "true");
  await button("应用宫格切分").click();
  await page.getByRole("listitem", { name: "宫格切分 16", exact: true }).click();
  await page.getByRole("button", { name: /带回画布|应用到画布|放回画布/ }).click({ timeout: 5000 });
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
});

test("视频截帧从团队作品取材，当前帧保存为画布图片", async ({ page, demo }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { method: "POST", body: { name: "视频截帧验证" } })).body;
  await demo.open("/canvas/" + id);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
  await button("视频截帧").click();
  const dialog = page.getByRole("complementary", { name: "视频截帧" });
  await dialog.getByRole("button", { name: "团队资产", exact: true }).click();
  await dialog.locator("button:has(img),button:has(video)").first().click();
  await button("当前帧").click();
  await button("截取到画布").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(page.locator(".react-flow__node img").first()).toBeVisible();
});

test("精修工具在图片区域内居中，搜索固定而列表独立滚动", async ({ page, demo }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  await page.getByRole("button", { name: "更多工具", exact: true }).click();
  const panel = page.locator(".rt-picker");
  for (const [width, height] of [
    [1280, 720],
    [834, 917],
    [668, 600],
    [1200, 540],
  ]) {
    await page.setViewportSize({ width: width!, height: height! });
    await expect
      .poll(async () => {
        const top = (await page.locator(".edit-workspace header").boundingBox())!;
        const rail = (await page.locator(".rt-rail").boundingBox())!;
        const bottom = (await page.locator(".edit-dock").boundingBox())!;
        const box = (await panel.boundingBox())!;
        const start = width! < 768 ? rail.y + rail.height : top.y + top.height;
        return box.y >= start + 15 && box.y + box.height <= bottom.y - 11 && box.x >= 0 && box.x + box.width <= width!;
      })
      .toBe(true);
  }
  const search = panel.getByPlaceholder("搜索工具");
  const before = (await search.boundingBox())!.y;
  await panel.getByRole("button", { name: "送入画布", exact: true }).scrollIntoViewIfNeeded();
  expect((await search.boundingBox())!.y).toBe(before);
});

test("画布节点按素材显示工具，切换素材和取消不改变生成配置", async ({ page, demo }) => {
  await page.setViewportSize({ width: 834, height: 850 });
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  const { products } = await demo.pageData("canvas", "?id=" + id);
  const graph = {
    nodes: [
      {
        id: "p",
        type: "product",
        position: { x: 0, y: 0 },
        data: { productId: products.find((p: { imageUrl: string }) => p.imageUrl).id },
      },
      { id: "g", type: "generate", position: { x: 340, y: 0 }, data: { count: 1, ratio: "1:1", prompt: "夏日", taskIds: [] } },
      { id: "v", type: "video", position: { x: 680, y: 0 }, data: { count: 1, ratio: "3:4", prompt: "推进", duration: 5, taskIds: [] } },
      {
        id: "empty",
        type: "video",
        position: { x: 680, y: 370 },
        data: { count: 1, ratio: "3:4", prompt: "未运行", duration: 5, taskIds: [] },
      },
    ],
    edges: [
      { id: "a", source: "p", sourceHandle: "product", target: "g", targetHandle: "product" },
      { id: "b", source: "g", sourceHandle: "image", target: "v", targetHandle: "image" },
    ],
  };
  expect((await demo.api("/api/canvases/" + id, { method: "PATCH", body: { graph } })).status).toBe(200);
  const run = await demo.api("/api/canvases/" + id + "/run", { body: { graph, mode: "nodes", nodeIds: ["g", "v"] } });
  expect(run.status, JSON.stringify(run.body.error)).toBe(201);
  await demo.waitTasks(
    run.body.runs.map((r: { taskId: string }) => r.taskId),
    60000,
  );
  await demo.open("/canvas/" + id);
  const node = (id: string) => page.locator('.react-flow__node[data-id="' + id + '"]');
  const bar = page.locator(".cv-node-actions");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const open = bar.getByRole("button", { name: "创作工具" });
  await node("v").locator("video").click();
  await open.click();
  await expect(button("片段截取")).toBeVisible();
  await expect(button("宫格切分")).toHaveCount(0);
  const menu = (await page.locator(".cv-tool-menu").boundingBox())!;
  const video = (await node("v").boundingBox())!;
  expect(menu.x + menu.width <= video.x || menu.x >= video.x + video.width).toBe(true);
  await button("自定义快捷工具").click();
  await button("片段截取").click();
  await page.keyboard.press("Escape");
  await bar.getByRole("button", { name: "片段截取" }).click();
  await expect(page.getByRole("slider", { name: "结束时间" })).toBeEnabled();
  await button("换素材").click();
  await expect(node("v")).toHaveClass(/cv-tool-source/);
  await expect(node("g")).toHaveClass(/cv-tool-excluded/);
  await node("v").click({ timeout: 4000 });
  await expect(button("导出片段")).toBeEnabled();
  await page.getByRole("slider", { name: "开始时间" }).fill("0.2");
  await page.getByRole("slider", { name: "结束时间" }).fill("1.1");
  await button("导出片段").click();
  await expect(button("下载文件")).toBeVisible();
  const downloaded = page.waitForEvent("download", { timeout: 12000 });
  await button("下载文件").click();
  expect((await downloaded).suggestedFilename()).toMatch(/片段截取.*webm$/);
  const savedClip=page.waitForResponse(r=>r.url().endsWith("/api/media/local"));
  await button("保存到资产中心").click();
  const resp=await savedClip;
  const clipTask=(await resp.json()).task;
  expect(resp.status()).toBe(201);
  expect(clipTask.results[0]).toMatchObject({type:"video"});
  expect(clipTask.results[0].durationMs).toBeGreaterThan(300);
  await button("添加到画布").click();
  await expect(page.locator(".react-flow__node-media video")).toHaveCount(1);
  await expect.poll(async()=>(await demo.pageData("canvas","?id="+id)).canvas.graph.nodes.find((n:any)=>n.type==="media")?.data.id).toBe(clipTask.results[0].id);
  await node("v").locator(".cv-title").click();
  await expect(page.locator(".cv-dock")).toBeVisible();
  await bar.getByRole("button", { name: "截帧" }).click();
  await button("尾帧").click();
  await expect(button("尾帧")).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() => page.locator(".cv-tool-preview video").evaluate((v: HTMLVideoElement) => v.duration - v.currentTime))
    .toBeLessThan(0.1);
  await page.keyboard.press("Escape");
  await node("empty").locator(".cv-title").click();
  await button("选择已有视频").click();
  await page.locator(".cv-tool-panel button:has(img),.cv-tool-panel button:has(video)").first().click();
  await expect(button("片段截取")).toBeVisible();
  await expect(button("宫格切分")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await node("g").locator(".cv-title").click();
  await open.click();
  await button("宫格切分").click();
  await expect(page.locator(".cv-tool-preview canvas")).toBeVisible();
  await button("取消").click();
  await open.click();
  await button("局部重绘").click();
  await expect(page).toHaveURL(/\/edit\?.*op=inpaint/);
  await page
    .getByRole("link", { name: /返回画布/ })
    .first()
    .click({ timeout: 4000 });
  await expect(node("g")).toHaveClass(/selected/);
  await expect(node("empty")).not.toContainText("精选");
  const saved = (await demo.pageData("canvas", "?id=" + id)).canvas.graph.nodes;
  expect(saved.find((n: { id: string }) => n.id === "empty").data).toMatchObject({ prompt: "未运行", taskIds: [] });
  await node("v").locator("video").click();
  await expect(bar.getByRole("button", { name: "片段截取" })).toBeVisible();
});

test("创作工具侧栏可以搜索、收藏和拖宽，先选工具再点画布素材", async ({ page, demo }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  const { products } = await demo.pageData("canvas", "?id=" + id);
  const graph = {
    nodes: [
      {
        id: "p",
        type: "product",
        position: { x: 0, y: 0 },
        data: { productId: products.find((p: { imageUrl: string }) => p.imageUrl).id },
      },
    ],
    edges: [],
  };
  await demo.api("/api/canvases/" + id, { method: "PATCH", body: { graph } });
  await demo.open("/canvas/" + id);
  const rail = page.getByRole("toolbar", { name: "添加节点" });
  const toggle = rail.getByRole("button", { name: "创作工具" });
  await toggle.click();
  const side = page.locator(".cv-tool-panel");
  const button = (name: string) => side.getByRole("button", { name, exact: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const grip = (await side.getByRole("separator").boundingBox())!;
  await page.mouse.move(grip.x + 5, grip.y + 100);
  await page.mouse.down();
  await page.mouse.move(grip.x + 125, grip.y + 100);
  await page.mouse.up();
  await expect.poll(async () => (await side.boundingBox())!.width).toBeGreaterThan(440);
  await side.getByPlaceholder("搜索工具或用途").fill("反推");
  await button("收藏灵感分析").click();
  await button("收藏").click();
  await button("灵感分析").click();
  await page.locator(".cv-tool-source").click();
  await expect(side.getByRole("textbox", { name: "重建提示词" })).toHaveValue(/商品/);
  await side.getByRole("button", { name: "使用我的商品" }).click();
  await side.locator("button:has(img)").first().click();
  await expect(page.locator(".react-flow__node-generate")).toHaveCount(1);
  await expect(side).toHaveCount(0);
});
