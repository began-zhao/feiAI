import { expect, test, type Demo } from "./fixtures";
import { unzipSync } from "fflate";

async function create(demo: Demo) {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: { name: "夏日香氛" } })).body;
  const { products } = await demo.pageData("canvas", "?id=" + id);
  const graph = {
    nodes: [
      { id: "p", type: "product", position: { x: 0, y: 0 }, data: { productId: products.find((p: { imageUrl: string }) => p.imageUrl).id } },
      { id: "g", type: "generate", label: "主视觉", position: { x: 300, y: 0 }, data: { count: 2, ratio: "1:1", prompt: "晨光", taskIds: [] } },
      { id: "h", type: "generate", label: "详情图", position: { x: 600, y: 0 }, data: { count: 1, ratio: "1:1", prompt: "细节", taskIds: [] } },
    ],
    edges: [
      { id: "e", source: "p", sourceHandle: "product", target: "g", targetHandle: "product" },
      { id: "e2", source: "g", sourceHandle: "image", target: "h", targetHandle: "image" },
    ],
  };
  const path = "/api/canvases/" + id;
  expect((await demo.api(path, { method: "PATCH", body: { graph } })).status).toBe(200);
  return { id, graph, path };
}

test("跨组拖线、反拉上游、改接端点、删除与撤销均保留正确的连接", async ({ demo, page }) => {
  const { id, path, graph } = await create(demo);
  await page.setViewportSize({ width: 834, height: 780 });
  const nodes = graph.nodes.map((n, i) => ({ ...n, position: { x: i * 450, y: 0 }, section: i ? "主图" : "商品" }));
  await demo.api(path, { method: "PATCH", body: { graph: { nodes, edges: [] } } });
  await demo.open("/canvas/" + id);
  const product = page.locator('.react-flow__node[data-id="p"]');
  const main = page.locator('.react-flow__node[data-id="g"]');
  const detail = page.locator('.react-flow__node[data-id="h"]');
  const plus = product.getByRole("button", { name: "接续商品" });
  const edges = page.locator(".react-flow__edge");
  await expect(page.locator(".feiai-flow")).toHaveAttribute("data-detail", "compact");
  await product.hover();
  await plus.click();
  await expect(page.getByRole("menuitem", { name: "使用技能" })).toBeVisible();
  await page.keyboard.press("Escape");
  await product.hover();
  await plus.dragTo(main);
  await expect(edges).toHaveAttribute("aria-label", "Edge from p to g");
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await edges.locator(".react-flow__edge-interaction").click();
  await edges.locator(".react-flow__edgeupdater-target").dragTo(detail);
  await expect(edges).toHaveAttribute("aria-label", "Edge from p to h");
  await page.keyboard.press("Control+z");
  await expect(edges).toHaveAttribute("aria-label", "Edge from p to g");
  await edges.locator(".react-flow__edge-interaction").click();
  await page.keyboard.press("Delete");
  await expect(edges).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(edges).toHaveAttribute("aria-label", "Edge from p to g");
  await page.keyboard.press("Control+Shift+z");
  await expect(edges).toHaveCount(0);
  await main.hover();
  await main.getByRole("button", { name: "添加上游图片" }).dragTo(product);
  await expect(edges).toHaveAttribute("aria-label", "Edge from p to g");
  await product.hover();
  await plus.dragTo(main);
  await expect(page.getByText("这两个节点已连接")).toBeVisible();
  await expect(edges).toHaveCount(1);
  await expect
    .poll(async () => (await demo.api(path)).body.canvas.graph.edges)
    .toEqual([expect.objectContaining({ source: "p", target: "g", sourceHandle: "product", targetHandle: "product" })]);
});

test("拖线替换商品会提示，撤销后恢复原连接", async ({ demo, page }) => {
  const { id, path, graph } = await create(demo);
  const nodes = [graph.nodes[0], graph.nodes[1], { ...graph.nodes[0], id: "other", position: { x: 0, y: 300 } }];
  await demo.api(path, { method: "PATCH", body: { graph: { nodes, edges: [graph.edges[0]] } } });
  await demo.open("/canvas/" + id);
  const other = page.locator('.react-flow__node[data-id="other"]');
  const target = page.locator(".react-flow__node-generate");
  await other.hover();
  await other.getByRole("button", { name: "接续商品" }).hover();
  await page.mouse.down();
  const rect = (await target.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2, { steps: 12 });
  await expect(page.locator(".cv-link-replace.cv-link-focus")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.getByText("已替换商品，可撤销")).toBeVisible();
  const edge = page.locator(".react-flow__edge");
  await expect(edge).toHaveAttribute("aria-label", "Edge from other to g");
  await page.keyboard.press("Control+z");
  await expect(edge).toHaveAttribute("aria-label", "Edge from p to g");
});

test("总览下拖线自动吸附，取消、循环和不兼容输入不创建节点", async ({ demo, page }) => {
  const { id, path, graph } = await create(demo);
  await page.setViewportSize({ width: 834, height: 780 });
  const nodes = graph.nodes.map((n, i) => ({ ...n, position: { x: i * 860, y: 0 } }));
  await demo.api(path, { method: "PATCH", body: { graph: { nodes, edges: [] } } });
  await demo.open("/canvas/" + id);
  await expect(page.locator(".feiai-flow")).toHaveAttribute("data-detail", "overview");
  const main = page.locator('.react-flow__node[data-id="g"]');
  const detail = page.locator('.react-flow__node[data-id="h"]');
  const plus = main.getByRole("button", { name: "接续图片" });
  await main.hover();
  await plus.hover();
  await page.mouse.down();
  const rect = (await detail.boundingBox())!;
  await page.mouse.move(rect.x - 6, rect.y + rect.height / 2, { steps: 12 });
  await expect(detail).toHaveClass(/cv-link-focus/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await main.hover();
  await plus.dragTo(detail);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await detail.hover();
  await detail.getByRole("button", { name: "接续图片" }).dragTo(main);
  await expect(page.getByText("这条连线会形成循环")).toBeVisible();
  await main.hover();
  await plus.dragTo(page.locator(".react-flow__node-product"));
  await expect(page.getByText(/此节点不接收图片/)).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("标准电商示例分两次运行，夜景组复用主视觉并交付四张作品", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open("/canvas/" + id);
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  await button("加载标准电商示例").click();
  for (const [index, group] of ["商品主视觉", "夜景与交付"].entries()) {
    await button(group).click();
    await button(/运行本组/).click();
    await expect(page.getByRole("dialog")).toContainText(/2\s*张/);
    await expect(page.getByRole("dialog")).not.toContainText(index ? "画面右侧留出文字区域" : "夜晚暖光氛围");
    await button(/确认运行/).click();
    await expect(button(new RegExp("画布作品.*" + (index + 1) * 2))).toBeVisible({ timeout: 30000 });
  }
  await expect(button("全部已是最新")).toBeDisabled();
  await button(/画布作品/).click();
  await button("展开选图").click();
  await button("按商品").click();
  await expect(page.locator(".cv-works h3")).toHaveCount(1);
  await expect(page.locator(".cv-works h3")).not.toContainText("未关联商品");
});

test("画布分组独立运行、发布、折叠、复制，目录与作品互斥", async ({ demo, page }) => {
  const { id, path } = await create(demo);
  await page.setViewportSize({ width: 834, height: 780 });
  await demo.open("/canvas/" + id);
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  await button("新建分组").click();
  await page.getByPlaceholder("分组名称").fill("夏季主图");
  await page.getByRole("checkbox").nth(0).check();
  await page.getByRole("checkbox").nth(1).check();
  await button("创建分组").click();
  await button(/运行本组/).click();
  await expect(page.getByRole("dialog")).not.toContainText("详情图");
  await button(/确认运行/).click();
  await expect(page.locator(".cv-main").first()).toBeVisible({ timeout: 30000 });
  await expect.poll(async () => (await demo.api(path)).body.canvas.graph.nodes[0].groupId).toBeTruthy();
  const saved = (await demo.api(path)).body.canvas.graph;
  expect(saved.nodes[2].data.taskIds).toEqual([]);
  expect(saved.viewport).toBeUndefined();
  await button("折叠分组").click();
  await expect(page.locator(".react-flow__node-product")).toBeHidden();
  await button("展开分组").click();
  await button("管理分组 夏季主图").click();
  await button("发布分组工作流").click();
  await button("发布为团队工作流").click();
  await expect(page.getByText(/已发布 v1/)).toBeVisible();
  const data = await demo.pageData("canvas", "?id=" + id);
  expect(data.groupWorkflows[0].graph.nodes.map((n: { id: string }) => n.id)).toEqual(["p", "g"]);
  expect(data.workflow).toBeNull();
  await page.getByRole("link", { name: /去批量生产/ }).click();
  await expect(page).toHaveURL(new RegExp("workflow=" + data.groupWorkflows[0].id));
  await page.getByRole("link", { name: "返回画布" }).click();
  await expect(page).toHaveURL(new RegExp("/canvas/" + id));
  await expect(page.locator(".cv-main").first()).toBeVisible();
  await button("节点目录").click();
  await button("宫格视图").first().click();
  await expect(page.locator(".cv-dir-grid")).toBeVisible();
  await page
    .locator(".cv-top")
    .getByRole("button", { name: /画布作品/ })
    .click();
  await expect(page.locator(".cv-directory")).toHaveCount(0);
  const resize = page.getByRole("separator", { name: "调整画布作品宽度" });
  await resize.press("ArrowLeft");
  await expect(resize).toHaveAttribute("aria-valuenow", "354");
  await button("关闭侧栏").click();
  await button("管理分组 夏季主图").click();
  await button("复制分组并更换商品").click();
  await button("原样复制").click();
  await expect(page.locator(".cv-group")).toHaveCount(2);
  await expect.poll(async () => (await demo.api(path)).body.canvas.graph.nodes.length).toBe(5);
  await page.reload();
  await expect(page.locator(".cv-group")).toHaveCount(2);
  await button("缩小").click();
  await expect(page.getByText("有修改")).toHaveCount(0);
});

test("选图、确认、跨页精修与按组交付保持原输出", async ({ demo, page }) => {
  const { id, graph, path } = await create(demo);
  const grouped = { ...graph, nodes: graph.nodes.map((n) => ({ ...n, section: "夏季主图" })) };
  await demo.api(path, { method: "PATCH", body: { graph: grouped } });
  const run = await demo.api(path + "/run", { body: { graph: grouped, mode: "nodes", nodeIds: ["g"] } });
  await demo.waitTasks([run.body.runs[0].taskId], 45000);
  await demo.open("/canvas/" + id);
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  await button(/画布作品/).click();
  await button("展开选图").click();
  await expect(page.locator(".cv-result")).toHaveCount(2);
  await page.locator(".cv-check").first().click();
  await page.locator(".cv-check").last().click();
  await button("对比").click();
  await expect(page.getByRole("dialog", { name: "对比作品" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".cv-check").last().click();
  await page.locator(".cv-mark").first().click();
  await expect(page.locator(".cv-mark").first()).toHaveAttribute("aria-pressed", "true");
  await page.locator(".cv-comment").first().click();
  await expect(page.getByText("发给谁")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".cv-works footer").getByText("精修", { exact: true }).click();
  await page.getByRole("radio", { name: "高清放大" }).click();
  await button("开始高清放大").click();
  await expect(button("对比原图")).toBeVisible({ timeout: 30000 });
  await button(/完成并带回/).click();
  await expect(page.locator(".cv-expanded .cv-result")).toHaveCount(3);
  await expect.poll(async () => (await demo.api(path)).body.canvas.graph.nodes.length).toBe(4);
  const saved = (await demo.api(path)).body.canvas.graph;
  expect(saved.edges[1].source).toBe("g");
  expect(saved.nodes[3].groupId).toBe(saved.nodes[1].groupId);
  expect(saved.nodes[3].data.derived.node).toBe("g");
  const zip = await demo.fetchBytes("/api/exports", {
    form: {
      resultIds: saved.nodes[3].data.ref.id,
      presets: "original",
      fit: "cover",
      folders: JSON.stringify({ [saved.nodes[3].data.ref.id]: "夏季主图" }),
    },
  });
  expect(Object.keys(unzipSync(new Uint8Array(zip.bytes))).some((s) => s.startsWith("夏季主图/"))).toBe(true);
  await page.locator(".cv-check").first().click();
  await page.locator(".cv-check").last().click();
  await button("对比原图").click();
  await page.keyboard.press("Escape");
  await button("替换下游输入").click();
  await button("确认替换").click();
  await expect.poll(async () => (await demo.api(path)).body.canvas.graph.edges[1].source).toBe(saved.nodes[3].id);
});

test("大型画布低缩放、目录定位、刷新恢复与同事确认入口", async ({ demo, page }) => {
  const { id, path } = await create(demo);
  const nodes = Array.from({ length: 300 }, (_, i) => ({
    type: "prompt",
    id: "n" + i,
    groupId: "g" + Math.floor(i / 20),
    section: "方案 " + (Math.floor(i / 20) + 1),
    position: { x: (i % 20) * 270, y: Math.floor(i / 20) * 300 },
    data: { text: "镜头 " + (i + 1) },
  }));
  expect((await demo.api(path, { method: "PATCH", body: { graph: { nodes, edges: [] } } })).status).toBe(200);
  await demo.open("/canvas/" + id);
  await expect(page.locator(".cv-group")).toHaveCount(15);
  await page.getByRole("button", { name: "节点目录" }).click();
  await page.getByPlaceholder("搜索商品、节点、分组").fill("镜头 300");
  await page.locator(".cv-row").click();
  await expect(page.locator(".react-flow__node.selected")).toContainText("镜头 300");
  await page.getByRole("button", { name: "关闭侧栏" }).click();
  await page.getByRole("button", { name: "同事确认" }).click();
  await page.getByRole("button", { name: "发起确认" }).click();
  await expect(page.getByText("选择作品发起确认")).toBeVisible();
  await page.getByRole("button", { name: "返回画布" }).click();
  await expect(page.getByText("已保存")).toBeVisible();
  await page.reload();
  await expect(page.locator(".react-flow__node").filter({ hasText: "镜头 300" })).toBeVisible();
  expect((await demo.api(path)).body.canvas.graph.viewport).toBeUndefined();
});
