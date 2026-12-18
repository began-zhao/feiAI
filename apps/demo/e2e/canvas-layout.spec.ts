import { unzipSync } from "fflate";
import { expect, test } from "./fixtures";

test("画布：浏览器缺少 randomUUID 时仍可添加并保存节点", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  await demo.open(`/canvas/${id}`);
  await page.evaluate(() => Object.defineProperty(crypto, "randomUUID", { value: undefined }));
  await page.getByRole("button", { name: "添加商品节点", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect.poll(async () => {
    const { canvas } = (await demo.api(`/api/canvases/${id}`)).body;
    return canvas.graph.nodes[0]?.id;
  }).toMatch(/^product-[0-9a-f]{8}$/);
});

test("画布：全部重新运行，视频节点等上游出图；缺输入时定位到节点", async ({ demo, page }) => {
  await demo.open("/canvas");
  const { canvases } = await demo.pageData("canvases");
  const cv = canvases.find((c: any) => c.name.includes("场景图"));
  await demo.open(`/canvas/${cv.id}`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();

  const { canvas } = await demo.pageData("canvas", `?id=${cv.id}`);
  const run = await demo.api(`/api/canvases/${cv.id}/run`, { body: { graph: canvas.graph, mode: "all", nodeIds: [] } });
  expect(run.status).toBe(201);
  expect(run.body.runs).toHaveLength(2);
  expect(run.body.tasks.find((t: any) => t.tool === "video").status).toBe("blocked");
  const done = await demo.waitTasks(run.body.runs.map((r: any) => r.taskId), 60_000);
  expect(done.every((t) => t.status === "succeeded")).toBe(true);
  expect(done.find((t) => t.tool === "video").sig).toBeTruthy();

  const graph = { ...canvas.graph, edges: canvas.graph.edges.filter((e: any) => !(e.target === "v1" && e.targetHandle === "template")) };
  const bad = await demo.api(`/api/canvases/${cv.id}/run`, { body: { graph, mode: "nodes", nodeIds: ["v1"] } });
  expect(bad.status).toBe(400);
  expect(bad.body.nodeId).toBe("v1");
});

test("排版：改过之后缩略图改为在浏览器里渲染", async ({ demo, page }) => {
  await demo.open("/layouts");
  const [layout] = (await demo.pageData("layouts")).layouts;
  expect((await demo.fetchBytes(layout.thumbUrl)).type).toBe("image/webp");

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
  const theirs = (await demo.api("/api/assets?scope=team&q=DEMO-3001")).body;
  expect(assets.next).toBeTruthy();
  expect(theirs.items.some((a: any) => !a.mine && a.userName.includes("周舟"))).toBe(true);
  const page2 = (await demo.api(`/api/assets?scope=team&media=all&cursor=${encodeURIComponent(assets.next)}`)).body;
  expect(page2.items.length).toBeGreaterThan(0);
  expect(page2.items.some((a: any) => assets.items.some((b: any) => b.id === a.id))).toBe(false);

  const [layout] = (await demo.pageData("layouts")).layouts;
  const ids = assets.items
    .filter((a: any) => a.type === "image")
    .slice(0, 2)
    .map((a: any) => a.id);
  const ex = await demo.fetchBytes("/api/exports", { form: { resultIds: ids.join(","), presets: "original,xhs-3x4", fit: "cover", layoutId: layout.id } });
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
