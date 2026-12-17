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
  // 视频生成运镜模板（3 组 × 12 款高频电商运镜；画面由首帧/首尾帧/参考图或文案决定，模板专注描述镜头运动）
  { tool: "video", name: "缓慢推近", prompt: "镜头从中景缓慢平稳地推近到商品特写，突出材质与工艺细节，背景保持稳定", swatch: "#2F4A63/#7FA3C2", sortOrder: 1 },
  { tool: "video", name: "平稳拉远", prompt: "镜头从商品局部细节特写缓缓拉远，逐步展现完整的商业场景构图与空间氛围", swatch: "#3D4E63/#91A4B8", sortOrder: 2 },
  { tool: "video", name: "水平左移", prompt: "轨道镜头匀速平稳向左平移，展现商品立体轮廓与前景空间层次", swatch: "#36544F/#7DA69D", sortOrder: 3 },
  { tool: "video", name: "水平右移", prompt: "轨道镜头匀速平稳向右平移，构图柔和自然并留出右侧文案排版空间", swatch: "#6E5B4B/#C4AC95", sortOrder: 4 },
  { tool: "video", name: "环绕展示", prompt: "镜头围绕商品缓慢环绕半圈，依次展示商品的正面与侧面轮廓，商品本身保持静止", swatch: "#5D6B7A/#C9D3DC", sortOrder: 5 },
  { tool: "video", name: "低角度抬升", prompt: "低机位仰拍缓缓向上抬升，柔和轮廓光照亮边缘，塑造旗舰单品高级气场", swatch: "#592D36/#C7785E", sortOrder: 6 },
  { tool: "video", name: "光影扫过", prompt: "镜头基本固定，一道柔和的商业流光从画面一侧缓缓扫过商品表面，金属与玻璃高光随之流动", swatch: "#1E1E22/#B8A27A", sortOrder: 7 },
  { tool: "video", name: "悬浮旋转", prompt: "商品在画面中央轻轻悬浮，原地缓慢旋转展示立体质感，光影随旋转自然流动", swatch: "#4B4457/#A393BA", sortOrder: 8 },
  { tool: "video", name: "希区柯克变焦", prompt: "采用平滑的希区柯克变焦运镜，商品主体在画面中的比例保持稳定而背景纵深剧烈延展", swatch: "#4A2533/#CC7B58", sortOrder: 9 },
  { tool: "video", name: "焦点转移", prompt: "浅景深镜头，焦点从前景虚化道具平滑切换至商品核心卖点区域，突出主体层次感", swatch: "#29423B/#7FB2A2", sortOrder: 10 },
  { tool: "video", name: "微距巡游", prompt: "微距镜头贴近商品表面细腻纹理与材质边缘缓慢滑过，强化高端品质工艺感", swatch: "#4E3A2B/#B88E68", sortOrder: 11 },
  { tool: "video", name: "自然微动", prompt: "商品主体稳固静止，环境中的光斑、热气、水波或树影自然轻柔地微动，富有生活呼吸感", swatch: "#364A3E/#8EA894", sortOrder: 12 },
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
