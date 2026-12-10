/**
 * 初始化数据：一个部门、一个管理员账号（带初始额度）、几个场景模板和示例商品。
 * 可以重复执行，已存在的数据不会重复插入。FEIAI_SAMPLE_DATA=off 时不创建示例商品（Docker 部署默认关闭）。
 */
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "./client";
import { generatePassword, hashPassword } from "./password";
import { creditLedger, departments, products, templates, users } from "./schema";

const db = getDb();
const email = (process.env.ADMIN_EMAIL ?? "admin@feiai.local").toLowerCase();
const INITIAL_CREDITS = 2000;

const DEFAULT_TEMPLATES: (typeof templates.$inferInsert)[] = [
  { tool: "scene", name: "北欧暖木", prompt: "北欧风格室内，浅色木纹桌面，清晨柔和侧逆光，浅景深，干净留白", swatch: "#EADFCF/#B88B5F", sortOrder: 1 },
  { tool: "scene", name: "户外露营", prompt: "户外露营场景，草地上的野餐垫，午后自然阳光，远处有帐篷虚化", swatch: "#D5E3DA/#7E8F6B", sortOrder: 2 },
  { tool: "scene", name: "节日礼盒", prompt: "节日促销氛围，深红色背景，金色丝带与礼盒点缀，温暖灯光", swatch: "#8A2A22/#561A15", sortOrder: 3 },
  { tool: "scene", name: "夜间氛围", prompt: "夜晚书房，台灯暖光与蓝调环境光，桌面有笔记本与绿植", swatch: "#2B3550/#1A1F2C", sortOrder: 4 },
  { tool: "white_bg", name: "纯白底主图", prompt: "纯白背景 #FFFFFF，商品居中，柔和自然投影，电商主图规范，无任何文字与道具", swatch: "#F3F3F1/#E4E4E0", sortOrder: 1 },
  { tool: "white_bg", name: "浅灰影棚", prompt: "浅灰色无缝影棚背景，柔光箱布光，商品居中，干净反射", swatch: "#E9E9E5/#CFCFCA", sortOrder: 2 },
  // 图生视频的镜头模板：画面由首帧决定，模板只描述镜头和画面里的运动
  { tool: "video", name: "缓慢推近", prompt: "镜头从中景缓慢平稳地推近到商品特写，突出材质和细节，背景保持稳定", swatch: "#2F4A63/#7FA3C2", sortOrder: 1 },
  { tool: "video", name: "环绕展示", prompt: "镜头围绕商品缓慢环绕半圈，依次展示商品的正面和侧面，商品本身保持静止", swatch: "#5D6B7A/#C9D3DC", sortOrder: 2 },
  { tool: "video", name: "光影扫过", prompt: "镜头基本固定，一道柔和的光线从画面一侧缓缓扫过商品表面，高光随之流动", swatch: "#1E1E22/#B8A27A", sortOrder: 3 },
  { tool: "video", name: "场景氛围", prompt: "镜头轻微平移，环境里的光影、蒸汽、树叶等元素自然轻柔地动起来，商品保持静止", swatch: "#D5E3DA/#7E8F6B", sortOrder: 4 },
  { tool: "video", name: "悬浮旋转", prompt: "商品在画面中央轻轻悬浮，原地缓慢旋转一周，背景干净，光影随旋转自然变化", swatch: "#EDE7F3/#9A8AB5", sortOrder: 5 },
];
let printPassword: string | undefined;

await db.transaction(async (tx) => {
  let [user] = await tx.select().from(users).where(eq(users.email, email));
  if (!user) {
    const [dept] = await tx.insert(departments).values({ name: "默认部门" }).returning();
    [user] = await tx
      .insert(users)
      .values({ email, name: "管理员", role: "admin", departmentId: dept!.id, creditBalance: INITIAL_CREDITS })
      .returning();
    await tx.insert(creditLedger).values({ userId: user!.id, delta: INITIAL_CREDITS, reason: "grant", note: "初始额度" });
    console.log(`已创建管理员 ${email}，初始额度 ${INITIAL_CREDITS} 点`);
  }

  // 管理员还没有密码时设置一个：优先用 ADMIN_PASSWORD，否则随机生成并打印一次
  if (!user!.passwordHash) {
    const password = process.env.ADMIN_PASSWORD || generatePassword();
    await tx.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, user!.id));
    if (!process.env.ADMIN_PASSWORD) printPassword = password;
    else console.log(`已为 ${email} 设置 ADMIN_PASSWORD 中的密码`);
  }

  // 按工具补齐默认模板：某个工具还没有任何模板时才插入（升级后新增的工具也会补上）
  const haveTools = new Set((await tx.select({ tool: templates.tool }).from(templates)).map((t) => t.tool));
  const missing = DEFAULT_TEMPLATES.filter((t) => !haveTools.has(t.tool));
  if (missing.length) {
    await tx.insert(templates).values(missing);
    console.log(`已创建 ${missing.length} 个模板`);
  }

  const existingProducts = await tx.select({ id: products.id }).from(products).limit(1);
  if (existingProducts.length === 0 && process.env.FEIAI_SAMPLE_DATA !== "off") {
    await tx.insert(products).values([
      { sku: "DEMO-1023", name: "真空保温杯 500ml · 雾蓝", category: "杯壶", sellingPoints: ["12 小时保温", "316 不锈钢", "一键开盖"], createdBy: user!.id },
      { sku: "DEMO-1024", name: "真空保温杯 500ml · 鼠尾草绿", category: "杯壶", sellingPoints: ["12 小时保温", "316 不锈钢", "一键开盖"], createdBy: user!.id },
      { sku: "DEMO-2001", name: "帆布托特包 · 燕麦", category: "箱包", sellingPoints: ["大容量", "防泼水", "可机洗"], createdBy: user!.id },
    ]);
    console.log("已创建 3 个示例商品（虚构品牌）");
  }
});

await closeDb();

if (printPassword) {
  console.log(`\n管理员登录信息（只显示这一次，请登录后在右上角修改密码）：\n  邮箱：${email}\n  密码：${printPassword}\n`);
}
