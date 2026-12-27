import { randomUUID } from "node:crypto";
import { test, expect } from "./fixtures";

test("500 个历史结果分页、过滤、精选和导出", async ({ context, demo, page }) => {
  const ids: string[][] = [];
  const results: string[] = [];
  await context.route("**/demo/data.json", async (route) => {
    const response = await route.fetch();
    const seed = await response.json();
    const sample = seed.results.find(
      (r: any) => r.storageKey && r.type === "image" && seed.tasks.some((t: any) => t.id === r.taskId && t.userId === seed.meId),
    );
    const task = seed.tasks.find((t: any) => t.id === sample.taskId);
    for (let i = 0; i < 25; i++) {
      const runs: string[] = [];
      ids.push(runs);
      for (let j = 0; j < 6; j++) {
        const id = randomUUID();
        runs.push(id);
        seed.tasks.push({ ...task, id, batchId: null, canvasId: null, input: { ...task.input, count: 4 } });
        for (let k = 0; k < 4; k++) {
          const rid = randomUUID();
          seed.results.push({ ...sample, id: rid, taskId: id, index: k, picked: j === 0 && k === 0 });
          if (j < 5) results.push(rid);
        }
      }
    }
    await route.fulfill({ response, json: seed });
  });
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: { name: "历史结果" } })).body;
  expect(results).toHaveLength(500);
  const nodes = ids.map((taskIds, i) => ({
    type: "generate",
    id: "g" + i,
    position: { x: (i % 5) * 320, y: Math.floor(i / 5) * 390 },
    data: { taskIds, count: 4, ratio: "1:1", prompt: "主图" },
  }));
  expect((await demo.api("/api/canvases/" + id, { method: "PATCH", body: { graph: { nodes, edges: [] } } })).status).toBe(200);
  await demo.open("/canvas/" + id);
  await page.getByRole("button", { name: "画布作品 100", exact: true }).click();
  const view = page.locator(".cv-works");
  await view.getByRole("button", { name: "展开选图" }).click();
  await expect(view.locator(".cv-result")).toHaveCount(60);
  await view.locator(".cv-tabs").getByRole("button", { name: "精选", exact: true }).click();
  await expect(view.locator(".cv-result")).toHaveCount(25);
  await view.getByRole("button", { name: "全部", exact: true }).click();
  await view.getByRole("button", { name: "历史版本" }).click();
  for (let i = 0; i < 9; i++) await view.getByRole("button", { name: /查看更多/ }).click();
  await expect(view.locator(".cv-result")).toHaveCount(600);
  const zip = await page.evaluate(async (ids) => {
    const f = new FormData();
    f.set("resultIds", ids.join(","));
    f.set("presets", "original");
    const r = await fetch("/api/exports", { method: "POST", body: f });
    const buf = await r.arrayBuffer();
    const data = new DataView(buf);
    let offset = data.getUint32(buf.byteLength - 6, true);
    const names: string[] = [];
    while (data.getUint32(offset, true) === 0x02014b50) {
      const len = data.getUint16(offset + 28, true);
      names.push(new TextDecoder().decode(new Uint8Array(buf, offset + 46, len)));
      offset += 46 + len + data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true);
    }
    return [r.status, new Set(names.filter((n) => n.endsWith(".webp"))).size, names.includes("说明.txt")];
  }, results);
  expect(zip).toEqual([200, 500, true]);
});

test("本地 OCR 识别图片后按需带入标题", async ({ demo, page }) => {
  await demo.open("/edit");
  const id = await page.evaluate(async () => {
    const ctx = new OffscreenCanvas(840, 360).getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 840, 360);
    ctx.fillStyle = "black";
    ctx.font = "bold 90px Arial";
    ctx.fillText("SUMMER 2026", 60, 210);
    const form = new FormData();
    form.set("file", await ctx.canvas.convertToBlob(), "title.png");
    return (await fetch("/api/uploads", { method: "POST", body: form }).then((r) => r.json())).id;
  });
  await demo.open("/edit?src=upload:" + id);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await btn("更多工具").click();
  await btn("图层分离").click();
  await btn("识别图片文字").click();
  await page.getByRole("button", { name: /2026/ }).first().click({ timeout: 30000 });
  await expect(page.getByLabel("可编辑标题")).toHaveValue(/2026/);
});
