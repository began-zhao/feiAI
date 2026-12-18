import { unzipSync } from "fflate";
import { expect, test } from "./fixtures";

test("批量生产：界面上新建，全部完成后挑图、打包下载、重跑一格", async ({ demo, page }) => {
  await demo.open("/batch/new");
  // 跳过还没拍图的商品（演示站里没有它的预置结果，生成会失败）
  const items = page.locator("main ul li button").filter({ hasText: "DEMO-" }).filter({ hasNotText: "待拍摄" });
  await items.nth(0).click();
  await items.nth(1).click();
  const submit = page.getByRole("button", { name: /启动批量矩阵|启动工作流批量/ });
  if (!(await submit.isEnabled())) await page.getByText("北欧暖木").first().click();
  await submit.click();
  await page.waitForURL(/\/batch\/[0-9a-f-]{36}$/);
  const batchId = page.url().split("/").pop()!;

  await expect(page.getByText(/完成 (\d+)\/\1/)).toBeVisible({ timeout: 45_000 });
  await page.getByRole("button", { name: /每格自动精选第 1/ }).click();

  const zip = await demo.fetchBytes(`/api/batches/${batchId}/download?presets=original,taobao-1x1&fit=contain`);
  expect(zip.status).toBe(200);
  expect(zip.disposition).toMatch(/filename\*=UTF-8''/);
  const files = unzipSync(new Uint8Array(zip.bytes));
  const names = Object.keys(files);
  expect(names).toContain("说明.txt");
  expect(names.some((f) => /淘宝-天猫 主图 1:1 800x800\/.+\.jpg$/.test(f))).toBe(true);
  expect(names.some((f) => /\/原图\/.+\.webp$/.test(f))).toBe(true);
  const jpg = files[names.find((f) => f.endsWith(".jpg"))!]!;
  expect([jpg[0], jpg[1]]).toEqual([0xff, 0xd8]);

  const { batch } = (await demo.api(`/api/batches/${batchId}`)).body;
  const cell = Object.keys(batch.cells)[0]!;
  const [productId, column] = cell.split("|");
  const rerun = await demo.api(`/api/batches/${batchId}/rerun`, { body: { productId, column } });
  expect(rerun.status).toBe(201);
  const [task] = await demo.waitTasks([rerun.body.id]);
  expect(task.status).toBe("succeeded");
  const after = (await demo.api(`/api/batches/${batchId}`)).body.batch;
  expect(after.cells[cell].task.id).toBe(rerun.body.id);
  // 之前勾选的图保留
  expect(after.cells[cell].kept.length).toBeGreaterThanOrEqual(1);
});

test("工作流批次：每个商品跑整张图，下游等上游出图后自动开始", async ({ demo }) => {
  await demo.open("/batch/new");
  const bn = await demo.pageData("batch-new");
  const wf = bn.workflows[0];
  const productIds = bn.products
    .filter((p: any) => p.sku.startsWith("DEMO") && p.imageUrl)
    .slice(0, 2)
    .map((p: any) => p.id);
  const res = await demo.api("/api/batches", { body: { kind: "workflow", name: "演示工作流批次", workflowId: wf.id, productIds, values: {} } });
  expect(res.status).toBe(201);

  let cells: any[] = [];
  await expect
    .poll(
      async () => {
        cells = Object.values((await demo.api(`/api/batches/${res.body.id}`)).body.batch.cells);
        return cells.length === 4 && cells.every((c) => c.task?.status === "succeeded");
      },
      { timeout: 60_000, intervals: [1000] },
    )
    .toBe(true);
  expect(cells.some((c) => c.task.results[0]?.type === "video")).toBe(true);
});
