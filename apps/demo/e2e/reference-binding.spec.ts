import { test, expect } from "./fixtures";
import { instantiate } from "../../../packages/core/src/canvas/workflow";
import { resolveInputs } from "../../../packages/core/src/canvas/graph";
test("跨商品复制分组和工作流输入", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: { name: "夏季商品套图" } })).body;
  const path = "/api/canvases/" + id;
  const { products, models } = await demo.pageData("canvas", "?id=" + id);
  const [a, b] = products.filter((p) => p.imageUrl && !p.archived);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const r = await demo.postPng("/api/products/" + a.id + "/references", { angle: "正面" }, "image", [128, 128]);
  expect(r.status).toBe(201);
  await demo.open("/canvas/" + id);
  await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
  await btn("商品套图").click();
  await page
    .getByRole("complementary", { name: "商品套图" })
    .getByRole("button", { name: new RegExp(a.sku) })
    .first()
    .click();
  await btn("正面").click();
  await btn("查看工作流及费用").click();
  await btn("添加到画布").click();
  await expect(page.locator(".cv-group")).toHaveCount(1);
  await expect.poll(async () => (await demo.api(path)).body.canvas.graph.nodes.length).toBeGreaterThan(3);
  const graph = (await demo.api(path)).body.canvas.graph;
  const asset = graph.nodes.find((n) => n.type === "image").data.binding;
  expect(asset.productId).toBe(a.id);
  const groupId = graph.nodes[0].groupId;
  await btn("管理分组 商品套图").click();
  await btn("复制分组并更换商品").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: new RegExp(b.sku) })
    .click();
  await expect.poll(async () => (await demo.api(path)).body.canvas.graph.nodes.length).toBe(graph.nodes.length * 2);
  const saved = (await demo.api(path)).body.canvas.graph;
  const flows = [
    { nodes: saved.nodes.filter((n) => n.groupId !== groupId), edges: saved.edges },
    instantiate(graph, { outputs: [{ node: graph.nodes.find((n) => n.type === "generate").id, label: "主图" }], fields: [] }, b.id, {}),
  ];
  for (const f of flows) {
    const gen = f.nodes.find((n) => n.type === "generate");
    const v = resolveInputs(gen.id, f.nodes, f.edges, {
      models,
      tasks: new Map(),
      templates: new Map(),
      products: new Map(products.map((p) => [p.id, p])),
    });
    expect(v.productId).toBe(b.id);
    expect(v.refs.some((r) => "id" in r && r.id === asset.id)).toBe(false);
    expect(v.problems[0]).toContain("正面参考图");
    const found = resolveInputs(gen.id, f.nodes, f.edges, {
      models,
      tasks: new Map(),
      templates: new Map(),
      references: new Map([[b.id, [{ id: "new", angle: "正面" }]]]),
    });
    expect(found.problems).toEqual([]);
    expect(found.refs[0]).toMatchObject({ id: "new" });
  }
});

test("浏览器缺少 randomUUID 时保存灵感分析", async ({ demo, page }) => {
  await demo.open("/edit");
  await page.getByRole("link", { name: "进入精修" }).first().click();
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("更多工具").click();
  await btn("灵感分析").click();
  await expect(page.getByLabel("重建提示词")).not.toHaveValue("");
  await page.getByRole("textbox", { name: "名称", exact: true }).fill("窗光商品摄影");
  await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
  await btn("保存为技能").click();
  await expect(page.getByText("已保存至技能库")).toBeVisible();
});
