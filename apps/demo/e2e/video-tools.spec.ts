import { test, expect } from "./fixtures";

for (const tool of ["画面裁切", "视频静音", "广告拉片"]) {
  test(tool + "保留原片，按需创建版本或分镜", async ({ page, demo }) => {
    await demo.open("/canvas");
    const { id } = (await demo.api("/api/canvases", { body: {} })).body;
    const original = (await demo.api("/api/assets?scope=team&media=video")).body.items[0];
    await demo.open("/canvas/" + id);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
    await button(tool).click();
    const panel = page.getByRole("complementary", { name: tool });
    await panel.getByRole("button", { name: "团队资产", exact: true }).click();
    await panel.locator("button:has(img),button:has(video)").first().click();
    if (tool === "广告拉片") {
      await button("分析画面").click();
      const shots = panel.locator("textarea");
      await expect(shots).toHaveValue(/分镜参考/);
      await shots.fill("近景，窗光照亮包装\n远景，画面缓慢拉远");
      await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
      await button("保存视频技能").click();
      await expect(page.getByText("已保存至技能库")).toBeVisible();
      const selected = await page.getByLabel("使用我的商品").selectOption({ index: 1 });
      await button("创建分镜工作流").click();
      await expect.poll(async () => (await demo.pageData("canvas", "?id=" + id)).canvas.graph.nodes.length).toBe(3);
      const graph = (await demo.pageData("canvas", "?id=" + id)).canvas.graph;
      expect(graph.nodes.find((n: any) => n.type === "product").data.productId).toBe(selected[0]);
      expect(graph.nodes.filter((n: any) => n.type === "video").map((n: any) => n.data.prompt)).toEqual(["近景，窗光照亮包装", "远景，画面缓慢拉远"]);
      expect(graph.edges).toHaveLength(2);
      expect(new Set(graph.nodes.map((n: any) => n.groupId)).size).toBe(1);
    } else {
      if (tool === "画面裁切") await button("1:1").click();
      await button(tool === "画面裁切" ? "居中裁切并导出" : "导出静音视频").click();
      const saved = page.waitForResponse(r => r.url().endsWith("/api/media/local"), { timeout: 35000 });
      await button("保存到资产中心").click({ timeout: 30000 });
      const response = await saved;
      const data = await response.json();
      expect(response.status(), data.error).toBe(201);
      const result = data.task.results[0];
      const asset = (await demo.api("/api/assets?result=" + result.id)).body.items[0];
      expect(asset).toMatchObject({ type: "video", sourceResultId: original.id, model: tool });
      if (tool === "画面裁切") expect(asset.width).toBe(asset.height);
    }
    expect((await demo.api("/api/assets?result=" + original.id)).body.items[0].id).toBe(original.id);
  });
}
