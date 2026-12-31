import { expect, test } from "./fixtures";

test("后台：给成员加额度；模型渠道只能查看", async ({ demo }) => {
  await demo.open("/admin?tab=members");
  const admin = await demo.pageData("admin", "?tab=members");
  const other = admin.members.find((m: any) => m.id !== admin.selfId);
  const res = await demo.api(`/api/admin/users/${other.id}/credits`, { body: { delta: 500, note: "演示" } });
  expect(res).toEqual({ status: 200, body: expect.objectContaining({ balance: other.creditBalance + 500 }) });
  const channel = await demo.api("/api/admin/channels", { body: { name: "x" } });
  expect(channel.status).toBe(400);
  expect(channel.body.error).toContain("演示站");
  expect(admin.usage.tasks).toBeGreaterThan(0);
});

test("数据存在浏览器里：刷新、新标签页都还在；重置后恢复初始数据", async ({ demo, page, context }) => {
  await demo.open("/batch");
  const initial = await demo.credits();
  const bn = await demo.pageData("batch-new");
  const productIds = bn.products
    .filter((p: any) => p.imageUrl && !p.archived)
    .slice(0, 1)
    .map((p: any) => p.id);
  const created = await demo.api("/api/batches", { body: { kind: "workflow", name: "持久化测试批次", workflowId: bn.workflows[0].id, productIds, values: {} } });
  expect(created.status).toBe(201);
  const upload = await demo.postPng("/api/uploads", {}, "file");

  await page.reload();
  await expect(page.getByRole("heading",{name:"持久化测试批次"})).toBeVisible();
  const other = await context.newPage();
  await other.goto("/batch");
  await expect(other.getByRole("heading",{name:"持久化测试批次"})).toBeVisible();
  await other.close();

  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "重置演示数据" }).click();
  await expect(page.getByText("持久化测试批次")).toHaveCount(0);
  expect(await demo.credits()).toBe(initial);
  expect((await demo.fetchBytes(upload.body.url)).status).toBe(404);
});
