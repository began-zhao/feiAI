/**
 * 用 Mock 供应商在一个空的演示库里生成示例内容，不需要任何模型 Key：
 * 商品图、工作台记录（图片和视频）、两个批次、两个画布、一个工作流、两个排版。
 * 生成的图是示意图，只适合本地调试演示站和跑端到端测试；正式上线请用真实模型出图的实例导出。
 *
 * 用法（在仓库根目录，读取根目录 .env 里的 DATABASE_URL 和存储配置）：
 *   pnpm db:setup && pnpm demo:seed-mock && pnpm demo:export
 *
 * 只能在还没有任何生成记录的库上运行，避免误改正式数据。任务在本进程里直接跑完，不需要启动 worker。
 */
import { setTimeout as sleep } from "node:timers/promises";

// 在读取 .env 之前设置：只用 Mock，并且不模拟生成耗时
process.env.MOCK_PROVIDER = "on";
process.env.MOCK_DELAY_MS = "0";

const core = await import("@feiai/core");
const { closeDb, eq, getDb, products, sql, tasks, templates, users } = await import("@feiai/db");
const { default: sharp } = await import("sharp");

const db = getDb();
const storage = core.getStorage();

const [{ n: existing }] = (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM tasks`)) as unknown as [{ n: number }];
if (existing > 0) {
  console.error(`这个库里已经有 ${existing} 条生成记录。demo:seed-mock 只能在新建的演示库上运行（先 pnpm db:setup）。`);
  process.exit(1);
}
const [found] = await db.select().from(users).where(eq(users.role, "admin"));
if (!found) {
  console.error("没有找到管理员账号，请先执行 pnpm db:setup");
  process.exit(1);
}
const admin = found;
await db.update(users).set({ creditBalance: 200_000, name: "林夏（演示）" }).where(eq(users.id, admin.id));

// ---------------------------------------------------------------- 商品和商品图（虚构品牌）

const extra = [
  { sku: "DEMO-3001", name: "陶瓷马克杯 350ml · 奶白", category: "杯壶", sellingPoints: ["哑光釉面", "可进微波炉", "手作质感"] },
  { sku: "DEMO-4001", name: "香薰蜡烛 · 雪松", category: "家居香氛", sellingPoints: ["大豆蜡", "燃烧 40 小时", "木质调"] },
];
for (const p of extra) await db.insert(products).values({ ...p, createdBy: admin.id }).onConflictDoNothing();
const ps = await db.select().from(products);

const shapes: Record<string, (a: string) => string> = {
  杯壶: () => `<rect x="352" y="210" width="320" height="620" rx="60" fill="url(#g)"/><rect x="372" y="160" width="280" height="80" rx="24" fill="#2a3640"/>`,
  箱包: (a) => `<path d="M300 380 h424 l40 440 h-504 z" fill="url(#g)"/><path d="M420 380 q0 -160 92 -160 q92 0 92 160" fill="none" stroke="${a}" stroke-width="28"/>`,
  家居香氛: () => `<rect x="342" y="360" width="340" height="440" rx="36" fill="url(#g)"/><rect x="505" y="300" width="14" height="70" fill="#2a2a2a"/><ellipse cx="512" cy="280" rx="22" ry="40" fill="#ffb347"/>`,
};
const palette = (sku: string): [string, string] =>
  (
    ({
      "DEMO-1023": ["#3d6b8c", "#a9c8de"],
      "DEMO-1024": ["#6f8f6a", "#c9dcc2"],
      "DEMO-2001": ["#b49a78", "#eadbc4"],
      "DEMO-3001": ["#d9d2c5", "#fbf8f2"],
      "DEMO-4001": ["#4d5b4a", "#9bab92"],
    }) as Record<string, [string, string]>
  )[sku] ?? ["#888888", "#cccccc"];

for (const p of ps) {
  const [a, b] = palette(p.sku);
  const body = (shapes[p.category ?? ""] ?? shapes["杯壶"]!)(a);
  const svg = (bg: boolean) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">${bg ? `<rect width="1024" height="1024" fill="#f2efe9"/>` : ""}` +
    `<defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient></defs>${body}</svg>`;
  const originalImageKey = `products/${p.id}/original.jpg`;
  const cutoutImageKey = `products/${p.id}/cutout.png`;
  await storage.put(originalImageKey, await sharp(Buffer.from(svg(true))).jpeg({ quality: 90 }).toBuffer(), "image/jpeg");
  await storage.put(cutoutImageKey, await sharp(Buffer.from(svg(false))).png().toBuffer(), "image/png");
  await db.update(products).set({ originalImageKey, cutoutImageKey, cutoutStatus: "done" }).where(eq(products.id, p.id));
}
const bySku = (sku: string) => ps.find((p) => p.sku === sku)!;

// 商品库的其他状态：待拍摄（没有图）、已归档
await db
  .insert(products)
  .values([
    { sku: "DEMO-5001", name: "玻璃冷萃壶 1L（待拍摄）", category: "杯壶", sellingPoints: ["高硼硅玻璃", "不锈钢滤网"], createdBy: admin.id },
    { sku: "DEMO-0901", name: "旧款保温杯 400ml", category: "杯壶", sellingPoints: ["已停产"], createdBy: admin.id, archivedAt: new Date() },
  ])
  .onConflictDoNothing();

const tpl = await db.select().from(templates);
const T = (name: string) => {
  const t = tpl.find((x) => x.name === name);
  if (!t) throw new Error(`缺少默认模板「${name}」，请先执行 pnpm db:setup`);
  return t;
};
const models = (await core.listModels()).filter((m) => m.providerId === "mock");
const imgModel = models.find((m) => m.tools.includes("scene"))!;
const vidModel = models.find((m) => m.tools.includes("video"))!;
const use = (tool: string) => {
  const m = tool === "video" ? vidModel : imgModel;
  return { tool: tool as "scene", providerId: m.providerId, modelId: m.id };
};

// ---------------------------------------------------------------- 工作台

let count = 0;
for (const p of ps) {
  for (const name of ["北欧暖木", "户外露营", "节日礼盒", "夜间氛围"]) {
    for (const aspectRatio of ["1:1", "3:4"] as const) {
      await core.createTask({ userId: admin.id, ...use("scene"), productId: p.id, templateId: T(name).id, aspectRatio, count: 2 });
      count++;
    }
  }
  for (const name of ["纯白底主图", "浅灰影棚"]) {
    await core.createTask({ userId: admin.id, ...use("white_bg"), tool: "white_bg", productId: p.id, templateId: T(name).id, aspectRatio: "1:1", count: 2 });
    count++;
  }
  for (const name of ["缓慢推近", "环绕展示", "光影扫过"]) {
    await core.createTask({ userId: admin.id, ...use("video"), tool: "video", productId: p.id, templateId: T(name).id, aspectRatio: "3:4", count: 1, duration: 5 });
    count++;
  }
  await core.createTask({ userId: admin.id, ...use("free"), tool: "free", productId: p.id, userPrompt: "放在大理石台面上，旁边有一束干花，柔和窗光", aspectRatio: "1:1", count: 2 });
  count++;
}
for (const aspectRatio of ["1:1", "3:4"] as const) {
  await core.createTask({ userId: admin.id, ...use("free"), tool: "free", userPrompt: "极简风格的电商促销背景，奶油色渐变，留出中间空白放商品", aspectRatio, count: 2 });
  count++;
}

// 另一个成员：作品库「团队」里能看到
const { user: member } = await core.createMember({ email: "zhou@demo.feiai", name: "周舟（演示）", role: "member", initialCredits: 5000, actorId: admin.id });
// 成员自己建的场景模板（模板页显示作者；管理员也能改）
await core.createTemplate(member, { tool: "scene", name: "大理石台面", prompt: "白色大理石台面，侧面窗光，背景是虚化的浅灰墙面，高级简约", swatch: ["#ECEAE6", "#9C9A96"] });
for (const sku of ["DEMO-2001", "DEMO-3001"]) {
  await core.createTask({ userId: member.id, ...use("scene"), productId: bySku(sku).id, templateId: T("户外露营").id, aspectRatio: "1:1", count: 2 });
  count++;
}

// ---------------------------------------------------------------- 批量

await core.createBatch({
  userId: admin.id,
  name: "双 11 场景主图",
  tool: "scene",
  providerId: imgModel.providerId,
  modelId: imgModel.id,
  productIds: ps.map((p) => p.id),
  templateIds: [T("北欧暖木").id, T("户外露营").id, T("节日礼盒").id],
  aspectRatio: "1:1",
  countPerItem: 2,
});

// ---------------------------------------------------------------- 画布和工作流

type Graph = Parameters<typeof core.runCanvas>[2] & { viewport?: { x: number; y: number; zoom: number } };
const e = (id: string, source: string, target: string, port: string) => ({ id, source, target, sourceHandle: port, targetHandle: port });

async function canvasWithRun(name: string, graph: Graph) {
  const canvas = await core.createCanvas(admin.id, name, graph);
  const run = await core.runCanvas(admin.id, canvas.id, graph, "all", []);
  for (const r of run.runs) (graph.nodes.find((x) => x.id === r.nodeId)!.data as { taskIds: string[] }).taskIds.push(r.taskId);
  await core.updateCanvas(admin.id, canvas.id, { graph });
  return canvas;
}

const pid = bySku("DEMO-1023").id;
const graph: Graph = {
  nodes: [
    { id: "p1", type: "product", position: { x: 0, y: 120 }, data: { productId: pid } },
    { id: "t1", type: "template", position: { x: 0, y: 300 }, data: { templateId: T("北欧暖木").id } },
    { id: "g1", type: "generate", position: { x: 320, y: 140 }, data: { prompt: "", ratio: "3:4", count: 2, taskIds: [] } },
    { id: "t2", type: "template", position: { x: 320, y: 520 }, data: { templateId: T("缓慢推近").id } },
    { id: "v1", type: "video", position: { x: 680, y: 200 }, data: { prompt: "", ratio: "3:4", count: 1, duration: 5, audio: false, taskIds: [] } },
    { id: "e1", type: "export", position: { x: 1040, y: 200 }, data: {} },
  ],
  edges: [
    e("e-p1-g1", "p1", "g1", "product"),
    e("e-t1-g1", "t1", "g1", "template"),
    e("e-g1-v1", "g1", "v1", "image"),
    e("e-t2-v1", "t2", "v1", "template"),
    e("e-g1-e1", "g1", "e1", "image"),
    e("e-v1-e1", "v1", "e1", "video"),
  ],
  viewport: { x: 40, y: 40, zoom: 0.8 },
};
const canvas = await canvasWithRun("场景图 → 商品视频", graph);

const wf = await core.publishWorkflow(admin.id, canvas.id, {
  name: "场景图 + 推近视频",
  description: "每个商品出 2 张场景图，再用第一张做 5 秒推近视频",
  graph,
  form: {
    outputs: [
      { node: "g1", label: "场景图" },
      { node: "v1", label: "推近视频" },
    ],
    fields: [{ node: "t1", key: "templateId", label: "场景" }],
  },
});
await core.createWorkflowBatch({
  userId: admin.id,
  name: "新品视频素材",
  workflowId: wf.id,
  productIds: ["DEMO-1024", "DEMO-2001", "DEMO-4001"].map((s) => bySku(s).id),
  values: {},
});

const candle = bySku("DEMO-4001").id;
await canvasWithRun("香薰：两种氛围对比", {
  nodes: [
    { id: "p1", type: "product", position: { x: 0, y: 160 }, data: { productId: candle } },
    { id: "t1", type: "template", position: { x: 0, y: 0 }, data: { templateId: T("夜间氛围").id } },
    { id: "t2", type: "template", position: { x: 0, y: 320 }, data: { templateId: T("节日礼盒").id } },
    { id: "g1", type: "generate", position: { x: 340, y: 0 }, data: { prompt: "", ratio: "1:1", count: 2, taskIds: [] } },
    { id: "g2", type: "generate", position: { x: 340, y: 300 }, data: { prompt: "", ratio: "1:1", count: 2, taskIds: [] } },
  ],
  edges: [e("a", "p1", "g1", "product"), e("b", "t1", "g1", "template"), e("c", "p1", "g2", "product"), e("d", "t2", "g2", "template")],
  viewport: { x: 60, y: 60, zoom: 0.9 },
});

// ---------------------------------------------------------------- 排版

const l1 = await core.createLayout(admin.id, { name: "主图 · 标题卖点", width: 800, height: 800 });
await core.updateLayout(admin, l1.id, { sample: { productId: pid } });
const l2 = await core.createLayout(admin.id, { name: "小红书 · 竖版", width: 1080, height: 1440 });
await core.updateLayout(admin, l2.id, { sample: { productId: bySku("DEMO-2001").id } });

// ---------------------------------------------------------------- 在本进程里跑完全部任务

const active = async () => {
  const [row] = (await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM tasks WHERE status IN ('queued', 'running', 'blocked')`)) as unknown as [{ n: number }];
  return row.n;
};
const total = (await db.select({ id: tasks.id }).from(tasks)).length;
console.log(`生成中：${total} 个任务`);
const worker = async () => {
  for (;;) {
    const task = await core.claimTask();
    if (task) {
      await core.processTask(task);
      continue;
    }
    if ((await active()) === 0) return;
    await sleep(50);
  }
};
// 只在终端里刷新进度（CI 日志里不刷屏）
const timer = process.stdout.isTTY ? setInterval(async () => process.stdout.write(`\r还剩 ${await active()} / ${total} 个任务   `), 1000) : undefined;
await Promise.all(Array.from({ length: 4 }, worker));
clearInterval(timer);

const failed = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.status, "failed"));
if (process.stdout.isTTY) process.stdout.write("\r");
console.log(`完成：${total} 个任务，失败 ${failed.length} 个。工作台 ${count} 条，批次 2 个，画布 2 个，排版 2 个。`);
console.log("下一步：pnpm demo:export 导出数据集，然后 pnpm demo:dev 预览演示站");
await closeDb();
