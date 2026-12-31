import { unzipSync } from "fflate";
import { expect, test } from "./fixtures";

test("画布：整栏展开时图标固定，更多节点可选，收起后仍可拖入图片", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  const rail = page.getByRole("toolbar", { name: "添加节点" });
  const image = rail.getByRole("button", { name: "添加图片节点" });
  await expect(rail).toBeVisible();
  const width = (await rail.boundingBox())!.width;
  const icon = image.locator("svg");
  const position = await icon.boundingBox();
  await image.hover();
  const labels = rail.locator("button span");
  await expect(labels).toHaveText(["商品输入", "参考图片", "图片生成", "视频生成", "音频创作", "更多节点", "创作工具", "新建分组", "节点目录", "团队资产"]);
  await expect.poll(() => labels.evaluateAll((els) => els.every((el) => getComputedStyle(el).opacity === "1"))).toBe(true);
  expect((await rail.boundingBox())!.width).toBeGreaterThan(width);
  expect(await icon.boundingBox()).toEqual(position);
  await expect(rail.locator("[title], [data-cv-tip]")).toHaveCount(0);
  await rail.getByRole("button", { name: "更多节点" }).click();
  const menu = page.getByRole("dialog", { name: "更多节点" });
  await expect(menu.getByRole("button")).toHaveText(["风格模板", "提示词", "图片编辑", "多平台导出"]);
  await expect.poll(async () => (await rail.boundingBox())!.width).toBe(width);
  await expect.poll(async () => (await menu.boundingBox())!.x - (await rail.boundingBox())!.x - width).toBeGreaterThanOrEqual(10);
  await menu.getByRole("button", { name: "提示词" }).hover();
  await expect(rail.getByRole("button", { name: "更多节点" })).toHaveAttribute("aria-expanded", "true");
  await menu.getByRole("button", { name: "提示词" }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator(".react-flow__node-prompt")).toHaveCount(1);
  await page.mouse.move(360, 180);
  await expect.poll(async () => (await rail.boundingBox())!.width).toBe(width);
  await image.dragTo(page.locator(".react-flow__pane"), { targetPosition: { x: 320, y: 220 } });
  await expect(page.locator(".react-flow__node-image")).toHaveCount(1);
});

test("画布：打开创作工具时左栏保持收起，切换面板和关闭时不回弹", async ({ demo, page }) => {
  await page.setViewportSize({ width: 834, height: 850 });
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  const rail = page.getByRole("toolbar", { name: "添加节点" });
  const toggle = rail.getByRole("button", { name: "创作工具" });
  const panel = page.locator(".cv-tool-panel");
  const icon = toggle.locator("svg");
  await expect(icon).toBeVisible();
  const pos = await icon.boundingBox();
  const width = (await rail.boundingBox())!.width;
  await icon.hover();
  await expect(toggle.locator("span")).toHaveCSS("opacity", "1");
  await icon.click();
  await expect(panel).toBeVisible();
  await expect(rail).toHaveCSS("width", width + "px");
  expect(await icon.boundingBox()).toEqual(pos);
  const left = (await panel.boundingBox())!.x;
  expect(left - (await rail.boundingBox())!.x - width).toBe(12);
  await panel.getByPlaceholder("搜索工具或用途").hover();
  await icon.hover();
  await icon.click();
  await expect(panel).toBeHidden();
  await expect(rail).toHaveCSS("width", width + "px");
  await expect(toggle.locator("span")).toHaveCSS("opacity", "0");
  await page.mouse.move(550, 200);
  await icon.hover();
  await expect(toggle.locator("span")).toHaveCSS("opacity", "1");
  await toggle.click();
  await rail.getByRole("button", { name: "更多节点" }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("dialog", { name: "更多节点" })).toBeVisible();
  await page.keyboard.press("Escape");
  await toggle.click();
  await page.locator(".react-flow__pane").click({ position: { x: 610, y: 180 } });
  await expect(panel).toBeHidden();
});

test("画布：缺少输入时可定位，补齐后显示运行进度", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  await page.getByRole("textbox", { name: "创作描述" }).fill("晨光下的咖啡杯");
  await page.locator(".cv-start").getByRole("button", { name: "选择商品" }).click();
  await page.locator(".react-flow__pane").click({ position: { x: 120, y: 160 } });
  const more = page.getByRole("button", { name: "更多运行选项" });
  await expect(more).toHaveCount(0);
  await page.getByRole("button", { name: "1 个节点缺少输入" }).click();
  await expect(page.locator(".react-flow__node-product.selected")).toBeVisible();
  await page.getByRole("button", { name: /SKU-|DEMO-3001/ }).first().click();
  await expect(more).toBeEnabled();
  await page.getByRole("button", { name: /^运行 1 个节点/ }).click();
  await expect(page.getByRole("button", { name: /运行中 · 剩余 1 个节点/ })).toBeDisabled();
  await expect(page.getByRole("button", { name: "全部已是最新" })).toBeDisabled();
  await more.click();
  await expect(page.getByRole("button", { name: /全部重新生成/ })).toBeVisible();
});

test("画布：浏览器缺少 randomUUID 时仍可添加并保存节点", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
  await page.getByRole("button", { name: "添加商品节点", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect
    .poll(async () => {
      const { canvas } = (await demo.api(`/api/canvases/${id}`)).body;
      return canvas.graph.nodes[0]?.id;
    })
    .toMatch(/^product-[0-9a-f]{8}$/);
});

test("画布：全部重新运行，视频节点等上游出图；缺输入时定位到节点", async ({ demo, page }) => {
  await demo.open("/canvas");
  const cv = (await demo.api("/api/canvases", { body: {} })).body;
  const { templates, products } = await demo.pageData("canvas", `?id=${cv.id}`);
  const videoTemplate = templates.find((t: any) => t.tool === "video");
  const canvas = {
    graph: {
      nodes: [
        { id: "p", type: "product", position: { x: -320, y: 0 }, data: { productId: products.find((p: {imageUrl:string})=>p.imageUrl).id } },
        { id: "g1", type: "generate", position: { x: 0, y: 0 }, data: { prompt: "桌面", ratio: "3:4", count: 1, taskIds: [] } },
        { id: "t2", type: "template", position: { x: 0, y: 300 }, data: { templateId: videoTemplate.id } },
        {
          id: "v1",
          type: "video",
          position: { x: 320, y: 0 },
          data: { prompt: "", ratio: "3:4", count: 1, duration: 5, audio: false, taskIds: [] },
        },
      ],
      edges: [
        { id: "e0", source: "p", target: "g1", sourceHandle: "product", targetHandle: "product" },
        { id: "e1", source: "g1", target: "v1", sourceHandle: "image", targetHandle: "image" },
        { id: "e2", source: "t2", target: "v1", sourceHandle: "template", targetHandle: "template" },
      ],
    },
  };
  const run = await demo.api(`/api/canvases/${cv.id}/run`, { body: { graph: canvas.graph, mode: "all", nodeIds: [] } });
  expect(run.status).toBe(201);
  expect(run.body.runs).toHaveLength(2);
  expect(run.body.tasks.find((t: any) => t.tool === "video").status).toBe("blocked");
  const done = await demo.waitTasks(
    run.body.runs.map((r: any) => r.taskId),
    60_000,
  );
  expect(done.every((t) => t.status === "succeeded")).toBe(true);
  expect(done.find((t) => t.tool === "video").sig).toBeTruthy();

  const graph = { ...canvas.graph, edges: canvas.graph.edges.filter((e: any) => !(e.target === "v1" && e.targetHandle === "template")) };
  const bad = await demo.api(`/api/canvases/${cv.id}/run`, { body: { graph, mode: "nodes", nodeIds: ["v1"] } });
  expect(bad.status).toBe(400);
  expect(bad.body.nodeId).toBe("v1");
});

test("排版：列表保留完整缩略图，每个示例都能进入编辑器并返回", async ({ demo, page }) => {
  await demo.open("/layouts");
  const { layouts } = await demo.pageData("layouts");
  expect(layouts.length).toBeGreaterThan(0);
  for (const layout of layouts) {
    const link = page.locator(`main a[href="/layouts/${layout.id}"]`);
    const image = link.getByRole("img");
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
    const fits = await image.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const frame = el.parentElement!.getBoundingClientRect();
      return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1 && box.left >= frame.left - 1 && box.right <= frame.right + 1;
    });
    expect(fits).toBe(true);
    await link.click();
    await expect(page.getByRole("textbox", { name: "排版名称" })).toHaveValue(layout.name);
    await page.getByRole("link", { name: "排版", exact: true }).click();
    await expect(page.getByRole("button", { name: "新建排版" })).toBeVisible();
  }
});

test("排版：旧编辑器文件失效时自动恢复到选中的案例", async ({ demo, page }) => {
  await demo.open("/layouts");
  const [layout] = (await demo.pageData("layouts")).layouts;
  let requests = 0;
  await page.route("**/assets/editor-*.js", (route) => {
    if (++requests === 1) return route.fulfill({ status: 404 });
    return route.continue();
  });
  await page.getByRole("link", { name: layout.name }).first().click();
  await expect(page.getByRole("textbox", { name: "排版名称" })).toHaveValue(layout.name);
  expect(requests).toBe(2);
});

test("排版：连续加载失败时停止刷新，可返回排版列表", async ({ demo, page }) => {
  await demo.open("/layouts");
  let requests = 0;
  await page.route("**/assets/editor-*.js", (route) => {
    requests++;
    return route.fulfill({ status: 404 });
  });
  await page
    .getByRole("link", { name: /缩略图/ })
    .first()
    .click();
  await page.getByRole("button", { name: "返回排版列表" }).click();
  await expect(page.getByRole("button", { name: "新建排版" })).toBeVisible();
  expect(requests).toBe(2);
});

test("排版：改过之后缩略图改为在浏览器里渲染", async ({ demo, page }) => {
  await demo.open("/layouts");
  const [layout] = (await demo.pageData("layouts")).layouts;
  const dataset = await page.request.get("/demo/data.json").then(r => r.json());
  const cached = dataset.layoutPreviews[layout.id];
  const initial = await demo.fetchBytes(layout.thumbUrl);
  expect(initial.type).toBe(cached ? "image/webp" : "image/svg+xml");
  if (!cached) expect(new TextDecoder().decode(new Uint8Array(initial.bytes))).toContain("<svg");

  const full = (await demo.api(`/api/layouts/${layout.id}`)).body;
  const doc = structuredClone(full.doc);
  doc.layers.find((l: any) => l.type === "text").text = "{商品名} 新品上市";
  expect((await demo.api(`/api/layouts/${layout.id}`, { method: "PATCH", body: { doc } })).status).toBe(200);

  const updated = (await demo.pageData("layouts")).layouts.find((l: any) => l.id === layout.id);
  expect(updated.thumbUrl).not.toBe(layout.thumbUrl);
  const thumb = await demo.fetchBytes(updated.thumbUrl);
  const svg = new TextDecoder().decode(new Uint8Array(thumb.bytes));
  expect(thumb.type).toBe("image/svg+xml");
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg).toContain("data:image/");

  await demo.open(`/layouts/${layout.id}`);
  await expect(page.getByRole("textbox", { name: "排版名称" })).toHaveValue(layout.name);
  await expect(page.getByRole("status").filter({ hasText: /已自动保存|已保存/ })).toBeVisible();
});

test("作品库：团队分页、搜索其他成员的图，套排版导出 SVG，表单提交直接下载", async ({ demo, page }) => {
  await demo.open("/assets");
  const assets = (await demo.api("/api/assets?scope=team&media=all")).body;
  const dataset = await page.request.get("/demo/data.json").then(r => r.json());
  const task=dataset.tasks.find((t:any)=>t.userId!==dataset.meId && t.input.productId && t.status==="succeeded" && t.tool!=="video");
  const sku=dataset.products.find((p:any)=>p.id===task.input.productId).sku;
  const author=dataset.users.find((u:any)=>u.id===task.userId).name;
  const theirs = (await demo.api("/api/assets?scope=team&media=all&q="+encodeURIComponent(sku))).body;
  expect(assets.next).toBeTruthy();
  expect(theirs.items.some((a: any) => !a.mine && a.userName===author && a.sku===sku)).toBe(true);
  const page2 = (await demo.api(`/api/assets?scope=team&media=all&cursor=${encodeURIComponent(assets.next)}`)).body;
  expect(page2.items.length).toBeGreaterThan(0);
  expect(page2.items.some((a: any) => assets.items.some((b: any) => b.id === a.id))).toBe(false);

  const [layout] = (await demo.pageData("layouts")).layouts;
  const ids = assets.items
    .filter((a: any) => a.type === "image")
    .slice(0, 2)
    .map((a: any) => a.id);
  const ex = await demo.fetchBytes("/api/exports", {
    form: { resultIds: ids.join(","), presets: "original,xhs-3x4", fit: "cover", layoutId: layout.id },
  });
  expect(ex.status).toBe(200);
  const files = unzipSync(new Uint8Array(ex.bytes));
  const names = Object.keys(files);
  expect(names.some((n) => /排版 \d+x\d+\/.+\.svg$/.test(n))).toBe(true);
  expect(names.some((n) => /小红书 笔记 3:4 1080x1440\/.+\.svg$/.test(n))).toBe(true);
  expect(new TextDecoder().decode(files[names.find((n) => n.endsWith(".svg"))!])).toContain("<path");

  await expect(page.locator("main [role='button']").first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.evaluate((ids) => {
    const f = document.createElement("form");
    f.method = "POST";
    f.action = "/api/exports";
    for (const [k, v] of Object.entries({ resultIds: ids.join(","), presets: "original", fit: "contain" })) {
      const i = document.createElement("input");
      i.type = "hidden";
      i.name = k;
      i.value = v;
      f.append(i);
    }
    document.body.append(f);
    f.submit();
  }, ids);
  expect((await download).suggestedFilename()).toMatch(/^作品导出-\d{4}-\d\d-\d\d\.zip$/);
});

test("画布：引用可取消、完成后保存，引用期间禁止快捷运行", async ({ demo, page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  await page.getByRole("button", { name: "加载标准电商示例" }).click();
  const nodes = page.locator(".react-flow__node");
  await expect(nodes).toHaveCount(5);
  await page.getByRole("button", { name: "添加生成节点" }).click();
  await page.getByPlaceholder(/描述你想生成/).fill("晨光");
  await page.getByRole("button", { name: "画布参考 / 标记" }).click();
  await page.keyboard.press("Control+Enter");
  await page.getByRole("button", { name: "团队资产", exact: true }).click();
  await page.getByRole("dialog").locator("li button").first().click();
  await expect(page.getByText(/已选 1/)).toBeVisible();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await expect(nodes).toHaveCount(6);
  await page.getByRole("button", { name: "画布参考 / 标记" }).click();
  await page.getByRole("button", { name: "团队资产", exact: true }).click();
  await page.getByRole("dialog").locator("li button").first().click();
  await page.getByRole("button", { name: "完成", exact: true }).click();
  await expect(nodes).toHaveCount(7);
  await page.getByRole("button", { name: "参考图 1", exact: true }).click();
  await page.getByRole("button", { name: "构图", exact: true }).click();
  await expect
    .poll(async () => (await demo.api(`/api/canvases/${id}`)).body.canvas.graph.edges.some((e: any) => e.purpose === "构图"))
    .toBe(true);
  expect((await demo.pageData("canvas", `?id=${id}`)).canvas.graph.nodes.every((n: any) => !n.data.taskIds?.length)).toBe(true);
  await page.getByRole("button", { name: "节点目录" }).click();
  await page.getByPlaceholder("搜索商品、节点、分组").fill("晨光");
  await expect(page.locator(".cv-row").first()).toBeVisible();
});

test("画布：浏览不改变输出，确认后才切换下游作品", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await page.setViewportSize({ width: 1280, height: 720 });
  const { products } = await demo.pageData("canvas", `?id=${id}`);
  const graph = {
    nodes: [
      { id: "p", type: "product", position: { x: -320, y: 0 }, data: { productId: products.find((p: {imageUrl:string})=>p.imageUrl).id } },
      { id: "gen", position: { x: 0, y: 0 }, type: "generate", data: { count: 4, ratio: "3:4", prompt: "桌面", taskIds: [] } },
    ],
    edges: [{ id: "e", source: "p", target: "gen", sourceHandle: "product", targetHandle: "product" }],
  };
  await demo.api(`/api/canvases/${id}`, { method: "PATCH", body: { graph } });
  const run = await demo.api(`/api/canvases/${id}/run`, { body: { graph, mode: "all", nodeIds: [] } });
  expect(run.status).toBe(201);
  await demo.waitTasks([run.body.runs[0].taskId], 45000);
  await demo.open(`/canvas/${id}`);
  await page.locator(".cv-main").first().click();
  await page.getByRole("button", { name: "预览第 2 项" }).click();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("dialog")).toContainText("3 / 4");
  await page.keyboard.press("Escape");
  await expect(page.getByText("输出 1/4")).toBeVisible();
  await page.getByRole("button", { name: "预览第 2 项" }).click();
  await page.getByRole("button", { name: "设为输出" }).click();
  await expect(page.getByText("输出 2/4")).toBeVisible();
  await expect
    .poll(async () => (await demo.api(`/api/canvases/${id}`)).body.canvas.graph.nodes.find((n: any) => n.id === "gen").data.selected)
    .toBeTruthy();
  await demo.open(`/canvas/${id}`);
  await expect(page.getByText("输出 2/4")).toBeVisible();
  await page.locator(".cv-main").first().click();
  await page.getByRole("button", { name: "切换宫格" }).click();
  await expect(page.locator(".cv-main")).toHaveCount(4);
  await page.getByRole("button", { name: "接续图片" }).click();
  await page.getByRole("menuitem", { name: "制作视频" }).click();
  await expect(page.locator(".react-flow__node-video")).toHaveCount(1);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
});

test("画布：从空白描述创建商品分支，拖动加号后可以调用技能", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  await page.getByRole("textbox", { name: "创作描述" }).fill("白底轮廓");
  await page.locator(".cv-start").getByRole("button", { name: "选择商品" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  const port = page.getByRole("button", { name: "接续商品" });
  await port.hover();
  const rect = (await port.boundingBox())!;
  await page.mouse.move(rect.x + 10, rect.y + 10);
  await page.mouse.down();
  await page.mouse.move(rect.x + 230, rect.y - 90, { steps: 8 });
  await page.mouse.up();
  await page.getByRole("menuitem", { name: "使用技能" }).click();
  await expect(page.getByPlaceholder("搜索技能或提示词")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".react-flow__node-generate")).toHaveCount(2);
  await expect
    .poll(async () => (await demo.api(`/api/canvases/${id}`)).body.canvas.graph.nodes.some((n: any) => n.data.prompt === "白底轮廓"))
    .toBe(true);
});

test("画布：首页带入当前创作会保留提示词，且不会自动运行", async ({ demo, page }) => {
  await demo.open("/studio");
  await page.locator(".studio-hero textarea").first().fill("室内静物暖光");
  await page.getByRole("button", { name: "画布与工作流", exact: true }).click();
  await page.getByRole("button", { name: /带入当前创作/ }).click();
  await expect(page.locator(".react-flow__node-generate")).toHaveCount(1);
  const id = page.url().split("/canvas/")[1];
  const { canvas } = await demo.pageData("canvas", `?id=${id}`);
  expect(canvas.graph.nodes.find((n: any) => n.type === "generate").data).toMatchObject({ prompt: "室内静物暖光", taskIds: [] });
});

test("画布：项目卡片可使用节点引用的既有作品作为封面", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { canvases } = await demo.pageData("canvases");
  const original = canvases.find((c: { cover?: string }) => c.cover);
  expect(original).toBeTruthy();
  const { id } = (await demo.api(`/api/canvases/${original.id}/duplicate`, { body: {} })).body;
  const copy = (await demo.pageData("canvases")).canvases.find((c: { id: string }) => c.id === id);
  expect(copy.cover).toBeTruthy();
  expect(copy.tasks).toBe(0);
  await page.reload();
  await expect(page.locator("main img").first()).toBeVisible();
});
