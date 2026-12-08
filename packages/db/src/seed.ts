/**
 * 初始化演示数据：一个部门、一个管理员账号（带初始额度）、几个场景模板和示例商品。
 * 可以重复执行，已存在的数据不会重复插入。
 */
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "./client";
import { generatePassword, hashPassword } from "./password";
import { creditLedger, departments, products, templates, users } from "./schema";

const db = getDb();
const email = (process.env.ADMIN_EMAIL ?? "admin@feiai.local").toLowerCase();
const INITIAL_CREDITS = 2000;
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

  const existingTemplates = await tx.select({ id: templates.id }).from(templates).limit(1);
  if (existingTemplates.length === 0) {
    await tx.insert(templates).values([
      { tool: "scene", name: "北欧暖木", prompt: "北欧风格室内，浅色木纹桌面，清晨柔和侧逆光，浅景深，干净留白", swatch: "#EADFCF/#B88B5F", sortOrder: 1 },
      { tool: "scene", name: "户外露营", prompt: "户外露营场景，草地上的野餐垫，午后自然阳光，远处有帐篷虚化", swatch: "#D5E3DA/#7E8F6B", sortOrder: 2 },
      { tool: "scene", name: "节日礼盒", prompt: "节日促销氛围，深红色背景，金色丝带与礼盒点缀，温暖灯光", swatch: "#8A2A22/#561A15", sortOrder: 3 },
      { tool: "scene", name: "夜间氛围", prompt: "夜晚书房，台灯暖光与蓝调环境光，桌面有笔记本与绿植", swatch: "#2B3550/#1A1F2C", sortOrder: 4 },
      { tool: "white_bg", name: "纯白底主图", prompt: "纯白背景 #FFFFFF，商品居中，柔和自然投影，电商主图规范，无任何文字与道具", swatch: "#F3F3F1/#E4E4E0", sortOrder: 1 },
      { tool: "white_bg", name: "浅灰影棚", prompt: "浅灰色无缝影棚背景，柔光箱布光，商品居中，干净反射", swatch: "#E9E9E5/#CFCFCA", sortOrder: 2 },
    ]);
    console.log("已创建 6 个场景模板");
  }

  const existingProducts = await tx.select({ id: products.id }).from(products).limit(1);
  if (existingProducts.length === 0) {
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
