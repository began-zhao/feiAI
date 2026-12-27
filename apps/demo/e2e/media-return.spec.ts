import { readFileSync } from "node:fs";
import { test, expect } from "./fixtures";

test("提取原声后保留视频来源，刷新画布和资产中心可以播放", async ({ page, demo }) => {
  await demo.open("/canvas");
  const { id } = (await demo.api("/api/canvases", { body: {} })).body;
  const original = (await demo.api("/api/assets?scope=team&media=video")).body.items[0];
  // 自制的 320×180 移动色块，含静音 Opus 轨道。空音轨与没有音轨需分别处理。
  const fixture = Array.from(readFileSync(new URL("./silent-motion.webm", import.meta.url)));
  const source = await page.evaluate(async ({ source, bytes }) => {
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(bytes)], { type: "video/webm" }), "sample.webm");
    const save = async (operation: string) => {
      form.set("body", JSON.stringify({ source, operation, from: 0, to: 2.25 }));
      return fetch("/api/media/local", { method: "POST", body: form });
    };
    const wrong = await save("视频静音");
    const valid = await save("片段截取");
    return { wrong: wrong.status, ...(await valid.json()) };
  }, { source: original.id, bytes: fixture });
  expect(source.wrong).toBe(400);
  expect(source.error).toBeUndefined();
  const video = source.task.results[0].id;
  await demo.open("/canvas/" + id);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByRole("toolbar", { name: "添加节点" }).getByRole("button", { name: "创作工具" }).click();
  await btn("音视频分离").click();
  const panel = page.getByRole("complementary", { name: "音视频分离" });
  await panel.getByRole("button", { name: "团队资产", exact: true }).click();
  await panel.locator("button:has(img),button:has(video)").first().click();
  await btn("只导出声音").click();
  const response = page.waitForResponse((r) => r.url().endsWith("/api/media/local"));
  await btn("添加到画布").click();
  const result = (await (await response).json()).task.results[0];
  expect(result.type).toBe("audio");
  await expect
    .poll(async () => (await demo.pageData("canvas", "?id=" + id)).canvas.graph.nodes.find((n: any) => n.type === "media")?.data.id)
    .toBe(result.id);
  await page.reload();
  await expect(page.locator(".react-flow__node-media audio")).toHaveCount(1);
  const asset = (await demo.api("/api/assets?scope=team&media=audio")).body.items[0];
  expect(asset).toMatchObject({ id: result.id, sourceResultId: video });
  await demo.open("/assets?result=" + result.id);
  const player = page.getByRole("dialog").locator("audio");
  await expect(player).toBeVisible();
  await player.evaluate((el: HTMLAudioElement) => el.play());
  await page.getByRole("link", { name: "查看原片" }).click();
  await expect(page.getByRole("dialog").locator("video")).toBeVisible();
});
