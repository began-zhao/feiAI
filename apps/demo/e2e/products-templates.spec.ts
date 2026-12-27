import { strToU8, zipSync } from "fflate";
import { expect, pngBytes, test } from "./fixtures";

async function productFixtures(demo: import("./fixtures").Demo) {
  await demo.open("/products");
  const products=(await demo.pageData("studio")).products;
  if(products.some((p:any)=>p.sku==="DEMO-3001"))return products.length;
  for(const [sku,name] of [["DEMO-3001","陶瓷马克杯"],["DEMO-1023","保温杯"],["DEMO-1024","随行杯"],["DEMO-0901","旧款"]] as const){
    const {body,status}=await demo.postPng("/api/products",{sku,name,category:"杯壶"},"image");
    expect(status).toBe(201);
    if(sku==="DEMO-0901")expect((await demo.api("/api/products/"+body.product.id,{method:"PATCH",body:{archived:true}})).status).toBe(200);
  }
  expect((await demo.api("/api/products",{form:{sku:"DEMO-5001",name:"待拍摄"}})).status).toBe(201);
  await demo.open("/products");
  return products.length+4;
}
const card = (page: import("@playwright/test").Page, sku: string) => page.getByRole("button", { name: new RegExp(`^查看并编辑 ${sku} `) });

test("商品库：搜索筛选、编辑、归档后从选择器里消失、恢复", async ({ demo, page }) => {
  const total=await productFixtures(demo);
  await expect(page.getByRole("heading", { name: "商品库" })).toBeVisible();
  await expect(page.getByRole("button", { name: /已归档\s*1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /缺商品图\s*1/ })).toBeVisible();

  // 搜索
  await page.getByRole("button", { name: "搜索商品" }).click();
  await page.getByRole("textbox", { name: "搜索商品" }).fill("DEMO-3001");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/q=/);
  await expect(card(page, "DEMO-3001")).toBeVisible();
  await expect(page.locator("main ul > li")).toHaveCount(1);
  await page.getByRole("button", { name: "重置", exact: true }).click();
  await expect(page.locator("main ul > li")).toHaveCount(total);

  // 编辑名称和卖点
  await card(page, "DEMO-3001").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("商品名称").fill("陶瓷马克杯 · 新名字");
  await dialog.getByLabel(/卖点/).fill("哑光釉面，可进洗碗机");
  await dialog.getByRole("button", { name: "保存更改" }).click();
  await expect(dialog.getByRole("button", { name: "保存更改" })).toBeDisabled();
  await dialog.getByRole("button", { name: "关闭", exact: true }).first().click();
  await expect(card(page, "DEMO-3001")).toContainText("陶瓷马克杯 · 新名字");
  await expect(card(page, "DEMO-3001")).toContainText("哑光釉面 · 可进洗碗机");

  // 归档：列表和工作台的商品选择里都没有了
  await card(page, "DEMO-3001").click();
  await dialog.getByRole("button", { name: "归档", exact: true }).click();
  await page.getByRole("dialog", { name: /归档「/ }).getByRole("button", { name: "确认归档" }).click();
  await expect(dialog).toBeHidden();
  await expect(card(page, "DEMO-3001")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /已归档\s*2/ })).toBeVisible();
  const studio = await demo.pageData("studio");
  expect(studio.products.some((p: any) => p.sku === "DEMO-3001")).toBe(false);

  // 已归档里恢复
  await page.getByRole("button", { name: /已归档/ }).click();
  await expect(card(page, "DEMO-3001")).toContainText("已归档");
  await card(page, "DEMO-3001").click();
  await page.getByRole("dialog").getByRole("button", { name: "恢复商品" }).click();
  await expect(card(page, "DEMO-3001")).toHaveCount(0);
  expect((await demo.pageData("studio")).products.some((p: any) => p.sku === "DEMO-3001")).toBe(true);

  // SKU 冲突（不区分大小写）
  const res = await demo.api(`/api/products/${studio.products.find((p: any) => p.sku === "DEMO-1024").id}`, { method: "PATCH", body: { sku: "demo-1023" } });
  expect([res.status, res.body.error]).toEqual([409, "SKU demo-1023 已存在"]);
});

test("商品图：换原图、手动上传透明图（要有透明通道）、改用原图", async ({ demo, page }) => {
  await productFixtures(demo);
  await card(page, "DEMO-5001").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("还没有上传商品图")).toBeVisible();
  await expect(dialog.locator("label", { hasText: "上传透明图" })).toBeVisible();

  await dialog.locator("label", { hasText: "上传原图" }).locator("input").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: pngBytes(80, 80) });
  await expect(dialog.getByRole("img", { name: "商品原图" })).toBeVisible();

  // 不透明的图不能当透明图
  await dialog.locator("label", { hasText: "上传透明图" }).locator("input").setInputFiles({ name: "b.png", mimeType: "image/png", buffer: pngBytes(80, 80) });
  await expect(dialog.getByRole("alert")).toContainText("透明图要有透明通道");

  await dialog.locator("label", { hasText: "上传透明图" }).locator("input").setInputFiles({ name: "c.png", mimeType: "image/png", buffer: pngBytes(80, 80, { transparent: true }) });
  await expect(dialog.getByRole("img", { name: "透明底图" })).toBeVisible();
  await expect(dialog.getByText(/透明图为手动上传/)).toBeVisible();
  await dialog.getByRole("button", { name: "关闭", exact: true }).first().click();

  await card(page, "DEMO-5001").click();
  await expect(dialog.getByRole("img", { name: "透明底图" })).toBeVisible();
  await dialog.getByRole("button", { name: "改用原图" }).click();
  await expect(dialog.getByRole("img", { name: "商品原图" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "改用原图" })).toHaveCount(0);
});

test("批量导入：表格 + zip 按 SKU 配图，预览后分批导入", async ({ demo, page }) => {
  await productFixtures(demo);
  const csv =
    "﻿货号,品名,分类,卖点1,卖点2\r\n" +
    "NEW-101,竹纤维餐垫,餐厨,防滑,可机洗\r\n" +
    "demo-1023,真空保温杯 · 导入改名,,,\r\n" +
    "NEW-102,,餐厨,,\r\n" +
    // 只换图片：其余单元格留空
    "DEMO-1024,,,,\r\n" +
    "NEW-101,重复的行,,,\r\n";
  const zip = zipSync({
    "图片/NEW-101.png": pngBytes(64, 64, { color: [60, 120, 200] }),
    "DEMO-1024/主图.png": pngBytes(64, 64, { color: [40, 160, 90] }),
    "__MACOSX/图片/._NEW-101.png": new Uint8Array([0, 1, 2]),
    "说明.txt": strToU8("不是图片"),
  });

  await page.getByRole("button", { name: "批量导入" }).click();
  const dialog = page.getByRole("dialog", { name: "批量导入商品" });
  await dialog.getByLabel("商品表格").setInputFiles({ name: "商品.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await dialog.getByLabel("商品图片").setInputFiles({ name: "图片.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await dialog.getByRole("button", { name: "下一步：预览" }).click();

  await expect(dialog.getByRole("button", { name: "新建 1" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "更新 2" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "有问题 1" })).toBeVisible();
  await expect(dialog.getByText("配到图片 2 张")).toBeVisible();
  await expect(dialog.getByText("1 行不会导入")).toBeVisible();
  // 只有图片列变化的商品也算更新
  await expect(dialog.locator("tr", { hasText: "DEMO-1024" })).toContainText("更新：图片");
  await expect(dialog.locator("tr", { hasText: "DEMO-1023" })).toContainText("更新：名称");
  await expect(dialog.locator("tr", { hasText: "NEW-102" })).toContainText("新商品要填名称");

  await dialog.getByRole("button", { name: "导入 3 个商品" }).click();
  await expect(dialog.getByRole("status")).toContainText("导入完成：新建 1 个，更新 2 个");
  await dialog.getByRole("button", { name: "完成" }).click();

  await expect(card(page, "NEW-101")).toContainText("竹纤维餐垫");
  const found = (await demo.api("/api/products/lookup", { body: { skus: ["NEW-101", "DEMO-1023", "DEMO-1024"] } })).body.products;
  const by = (sku: string) => found.find((p: any) => p.sku === sku);
  expect(by("NEW-101")).toMatchObject({ category: "餐厨", sellingPoints: ["防滑", "可机洗"], hasImage: true });
  // 空单元格保留原值
  expect(by("DEMO-1023")).toMatchObject({ name: "真空保温杯 · 导入改名", category: "杯壶" });
  expect(by("DEMO-1024").hasImage).toBe(true);
});

test("只传图片：按文件名给已有商品补图", async ({ demo, page }) => {
  await productFixtures(demo);
  await page.getByRole("button", { name: "批量导入" }).click();
  const dialog = page.getByRole("dialog", { name: "批量导入商品" });
  await dialog.getByLabel("商品图片").setInputFiles([
    { name: "DEMO-5001_正面.png", mimeType: "image/png", buffer: pngBytes() },
    { name: "UNKNOWN-1.png", mimeType: "image/png", buffer: pngBytes() },
  ]);
  await dialog.getByRole("button", { name: "下一步：预览" }).click();
  await expect(dialog.getByRole("button", { name: "更新 1" })).toBeVisible();
  await expect(dialog.getByText("1 张没对上 SKU")).toBeVisible();
  await dialog.getByRole("button", { name: "导入 1 个商品" }).click();
  await expect(dialog.getByRole("status")).toContainText("更新 1 个");
  await dialog.getByRole("button", { name: "完成" }).click();
  await expect(page.getByRole("button", { name: /缺商品图/ })).toHaveCount(0);
});

test("模板：主辅色独立于封面预览，保存后保留配色", async ({ demo, page }) => {
  await demo.open("/templates");
  const color = expect.stringMatching(/^#[0-9a-f]{6}$/i);
  for (const t of (await demo.pageData("templates")).templates) {
    expect(t.swatch, t.name).toEqual([color, color]);
  }

  await page.getByRole("button", { name: "新建风格模板" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("模板名称").fill("色板测试");
  await dialog.getByLabel(/提示词/).fill("原木桌面");
  await dialog.getByRole("button", { name: "夏日水韵" }).click();
  await expect(dialog.getByText("#7CC2D8")).toBeVisible();
  await dialog.getByLabel("上传封面").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: pngBytes() });
  await expect(dialog.locator("img")).toBeVisible();
  const cover = await dialog.locator("img").getAttribute("src");
  await dialog.getByRole("button", { name: "极简洞石" }).click();
  await expect(dialog.getByText("#E5E3DE")).toBeVisible();
  await expect(dialog.getByText("#9C988F")).toBeVisible();
  await expect(dialog.locator("img")).toHaveAttribute("src", cover!);
  await expect(dialog.getByLabel(/提示词/)).toHaveValue("原木桌面");
  await dialog.getByRole("button", { name: "保存模板" }).click();
  await expect(dialog).toBeHidden();

  await page.getByText("色板测试", { exact: true }).click();
  await expect(dialog.getByRole("button", { name: "极简洞石", pressed: true })).toBeVisible();
  await expect(dialog.getByLabel("主色")).toHaveValue("#e5e3de");
  await expect(dialog.getByLabel("辅色")).toHaveValue("#9c988f");
  await dialog.getByRole("button", { name: "移除封面" }).click();
  await expect(dialog.locator("img")).toHaveCount(0);
  await expect(dialog.getByText("#E5E3DE")).toBeVisible();
});

test("模板：新建、编辑、复制、调整顺序、上传封面、归档", async ({ demo, page }) => {
  await demo.open("/templates");
  await expect(page.getByRole("link", { name: /风格模板/ })).toBeVisible();
  // 成员自己建的模板显示作者
  const seed = await page.request.get("/demo/data.json").then(r=>r.json());
  const memberTemplate=seed.templates.find((t:any)=>t.createdBy&&!t.archivedAt);
  if(memberTemplate) await expect(page.getByText(seed.users.find((u:any)=>u.id===memberTemplate.createdBy).name,{exact:false}).first()).toBeVisible();

  await page.getByRole("button", { name: "新建风格模板" }).click();
  let dialog = page.getByRole("dialog", { name: "新建风格模板" });
  await dialog.getByLabel("名称").fill("测试场景");
  await dialog.getByLabel(/提示词/).fill("木质餐桌，午后暖光，背景虚化");
  await dialog.locator("label", { hasText: "上传封面" }).locator("input").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: pngBytes(90, 120) });
  await dialog.getByRole("button", { name: /保存/ }).click();
  await expect(dialog).toBeHidden();
  const item = page.locator("main ul > li", { hasText: "测试场景" }).first();
  await expect(item.locator("img")).toHaveCount(1);
  await expect(item).toContainText(seed.users.find((u:any)=>u.id===seed.meId).name);

  const names = async () => (await demo.pageData("studio")).templates.filter((t: any) => t.tool === "scene").map((t: any) => t.name);
  expect((await names()).at(-1)).toBe("测试场景");

  // 编辑
  await item.hover();
  await item.getByRole("button", { name: "编辑 测试场景" }).click();
  dialog = page.getByRole("dialog", { name: "编辑风格模板 · 测试场景" });
  await dialog.getByLabel("名称").fill("测试场景 2");
  await dialog.getByRole("button", { name: /保存/ }).click();
  const item2 = page.locator("main ul > li", { hasText: "测试场景 2" });
  await expect(item2).toHaveCount(1);

  // 调整顺序（管理员）
  await item2.hover();
  await page.getByRole("button", { name: "测试场景 2 前移" }).click();
  await expect.poll(async () => (await names()).at(-2)).toBe("测试场景 2");

  // 复制
  await item2.hover();
  await page.getByRole("button", { name: "复制 测试场景 2" }).click();
  const copy = page.locator("main ul > li", { hasText: "测试场景 2 副本" });
  await expect(copy).toHaveCount(1);

  // 归档：工作台里不再出现
  await copy.hover();
  await copy.getByRole("button", { name: "归档 测试场景 2 副本" }).click();
  await page.getByRole("dialog", { name: /归档风格模板/ }).getByRole("button", { name: "确认归档" }).click();
  await expect(copy).toHaveCount(0);
  expect(await names()).not.toContain("测试场景 2 副本");
  await page.getByRole("button", { name: /已归档 \(1\)/ }).click();
  await expect(copy).toContainText("已归档");
});
