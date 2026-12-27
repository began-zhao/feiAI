/**
 * 从一个正式部署的 feiAI 导出演示数据集，写到 apps/demo/public/demo/：
 *   data.json     数据库里的数据（去掉密码哈希和渠道 Key）
 *   version.json  数据集版本（内容哈希），浏览器据此判断要不要重新载入
 *   files/        图片转成 WebP（最长边 1600），视频原样复制
 *   fonts/        排版字体
 *
 * 用法（在仓库根目录，读取根目录 .env 里的 DATABASE_URL 和存储配置）：
 *   pnpm demo:export [--as 邮箱] [--credits 50000] [--showcase 结果id,结果id]
 *
 * 建议专门准备一个演示用的实例：商品、品牌都用虚构的，成员姓名和邮箱也不要用真实的。
 */
import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  fontData,
  getStorage,
  layoutPreview,
  listChannels,
  listModels,
  listProviders,
  mockProvider,
  protocolOptions,
} from "@feiai/core";
import { allFontFiles, type LayoutDoc } from "@feiai/core/layout";
import {
  batches,
  canvases,
  departments,
  getDb,
  layouts,
  products,
  results,
  tasks,
  templates,
  uploads,
  users,
  workflows,
  type Layout,
} from "@feiai/db";
import sharp from "sharp";
import type { DemoDataset } from "../src/sw/dataset";

const OUT = process.env.FEIAI_DEMO_OUT || fileURLToPath(new URL("../public/demo/", import.meta.url));
const MAX_SIDE = 1600;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

const storage = getStorage();
/** 旧 key → 新 key（图片转成 .webp） */
const renamed = new Map<string, string>();
const sizes = new Map<string, { width: number; height: number }>();
let bytes = 0;

async function write(rel: string, data: Buffer | string) {
  const path = join(OUT, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  bytes += typeof data === "string" ? Buffer.byteLength(data) : data.length;
}

/** 复制一个存储文件。图片统一转成 WebP（保留透明），超过 1600 的缩小；视频原样复制。 */
async function copyFile(key: string | null | undefined): Promise<void> {
  if (!key || renamed.has(key)) return;
  const file = await storage.get(key);
  if (!file) {
    console.warn(`  ! 存储里找不到 ${key}，跳过`);
    return;
  }
  if (!file.mime.startsWith("image/")) {
    renamed.set(key, key);
    await write(`files/${key}`, file.data);
    return;
  }
  const next = key.replace(/\.[^./]+$/, "") + ".webp";
  const { data, info } = await sharp(file.data, { density: 144 })
    .rotate()
    .resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer({ resolveWithObject: true });
  renamed.set(key, next);
  sizes.set(next, { width: info.width, height: info.height });
  await write(`files/${next}`, data);
}

/** 数据里所有存储 key（含任务参数、排版里的图片地址）换成新 key。 */
function rewriteKeys(json: string): string {
  return json.replace(/(results|products|uploads|templates|layouts)\/[A-Za-z0-9._\-/]+/g, (k) => renamed.get(k) ?? k);
}

async function main() {
  const db = getDb();
  const [userRows, depRows, productRows, templateRows, taskRows, resultRows, batchRows, canvasRows, workflowRows, layoutRows, uploadRows] =
    await Promise.all([
      db.select().from(users),
      db.select().from(departments),
      db.select().from(products),
      db.select().from(templates),
      db.select().from(tasks),
      db.select().from(results),
      db.select().from(batches),
      db.select().from(canvases),
      db.select().from(workflows),
      db.select().from(layouts),
      db.select().from(uploads),
    ]);

  const asEmail = arg("as");
  const me = asEmail ? userRows.find((u) => u.email === asEmail) : userRows.find((u) => u.role === "admin");
  if (!me) throw new Error(asEmail ? `没有找到成员 ${asEmail}` : "没有管理员账号");
  if (me.role !== "admin") throw new Error("演示账号需要是管理员（演示里要能看管理后台）");
  const credits = Number(arg("credits") ?? 50000);

  console.log(`导出到 ${OUT}`);
  if (process.env.FEIAI_DEMO_OUT) await mkdir(OUT);
  else await rm(OUT, { recursive: true, force: true });

  // 只保留成功或失败的任务（运行中的在演示里不会再有进展）
  const doneTasks = taskRows.filter((t) => t.status === "succeeded" || t.status === "failed");
  const doneIds = new Set(doneTasks.map((t) => t.id));
  const keptResults = resultRows.filter((r) => doneIds.has(r.taskId));

  console.log("复制文件…");
  const keys = [
    ...productRows.flatMap((p) => [p.originalImageKey, p.cutoutImageKey]),
    ...templateRows.map((t) => t.coverKey),
    ...keptResults.flatMap((r) => [r.storageKey, r.posterKey]),
    ...uploadRows.map((u) => u.storageKey),
  ];
  let done = 0;
  for (const k of keys) {
    await copyFile(k);
    if (++done % 50 === 0) console.log(`  ${done}/${keys.length}`);
  }

  console.log("渲染排版缩略图…");
  const layoutPreviews: DemoDataset["layoutPreviews"] = {};
  for (const l of layoutRows) {
    try {
      const data = await layoutPreview(l as Layout & { doc: LayoutDoc }, 480);
      const key = `layouts/${l.id}/preview-${l.updatedAt.getTime().toString(36)}.webp`;
      await write(`files/${key}`, data);
      layoutPreviews[l.id] = { key, at: l.updatedAt.getTime() };
    } catch (err) {
      console.warn(`  ! 排版「${l.name}」的缩略图渲染失败：${(err as Error).message}`);
    }
  }

  console.log("复制字体…");
  for (const f of allFontFiles()) await write(`fonts/${f}`, await fontData(f));

  // 模型渠道和后台展示数据（不含 Key）
  const [models, channels, providers] = await Promise.all([listModels(), listChannels(), listProviders()]);
  const providerName: Record<string, string> = Object.fromEntries([
    ["volcengine", "火山方舟"],
    [mockProvider.id, mockProvider.name],
    ...providers.map((p) => [p.id, p.name]),
    ...channels.map((c) => [c.id, c.name]),
  ]);

  const withSize = <T extends { storageKey: string | null; width: number | null; height: number | null }>(r: T): T => {
    const next = r.storageKey ? renamed.get(r.storageKey) : undefined;
    const size = next ? sizes.get(next) : undefined;
    return size ? { ...r, ...size } : r;
  };

  const showcaseArg = arg("showcase")?.split(",").filter(Boolean);
  const byNewest = [...keptResults].filter((r) => r.storageKey && (r.type === "image" || r.type === "video")).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const sampleMember=userRows.find(u=>u.email==="zhou@demo.feiai");
  const mockOnly=sampleMember && doneTasks.length>0 && doneTasks.every(t=>t.provider===mockProvider.id);
  const showcase =
    showcaseArg ??
    (mockOnly ? [...byNewest.filter((r) => r.picked), ...byNewest.filter((r) => !r.picked)] : [])
      .filter((r, i, all) => all.findIndex((x) => x.taskId === r.taskId) === i)
      .slice(0, 36)
      .map((r) => r.id);

  const dataset: Omit<DemoDataset, "version"> = {
    builtAt: new Date().toISOString(),
    meId: me.id,
    users: userRows.map(({ passwordHash: _, ...u }) => (u.id === me.id ? { ...u, creditBalance: Math.max(u.creditBalance, credits) } : u)),
    departments: depRows.map((d) => ({ id: d.id, name: d.name })),
    products: productRows,
    templates: templateRows,
    // 本机抠图要在服务器上跑模型，演示站不提供
    models: models.filter((m) => m.providerId !== "local"),
    admin: {
      channels: channels.map((c) => ({
        id: c.id,
        name: c.name,
        protocol: c.protocol,
        baseUrl: c.baseUrl,
        // Key 的提示（前后几位）也不导出
        apiKeyHint: c.hasKey ? "••••" : null,
        hasKey: c.hasKey,
        keyBroken: false,
        enabled: c.enabled,
        models: c.models.map((m) => ({
          id: m.id,
          model: m.model,
          name: m.name,
          tools: m.tools,
          creditsPerImage: m.creditsPerImage,
          supportsReference: m.supportsReference,
          enabled: m.enabled,
        })),
      })),
      protocols: protocolOptions(),
      providerName,
      envChannel: process.env.ARK_API_KEY ? { model: process.env.ARK_IMAGE_MODEL || "doubao-seedream-4-0-250828" } : null,
      mockVisible: providers.some((p) => p.id === mockProvider.id),
    },
    tasks: doneTasks,
    results: keptResults.map(withSize),
    batches: batchRows,
    canvases: canvasRows,
    workflows: workflowRows,
    layouts: layoutRows,
    uploads: uploadRows.map(withSize),
    layoutPreviews,
    showcase,
  };

  if (mockOnly && sampleMember) {
    const covers=new Set<string>();
    for(const template of templateRows){
      if(template.coverKey) continue;
      const sample=byNewest.find(r=>!showcase.includes(r.id)&&!covers.has(r.id)&&doneTasks.some(t=>t.id===r.taskId&&t.input.templateId===template.id));
      if(sample){template.coverKey=sample.posterKey??sample.storageKey;covers.add(sample.id)}
    }
    const {emptyBook}=await import("../../web/src/lib/library");
    const book=emptyBook();
    dataset.books={[sampleMember.id]:book,[me.id]:emptyBook()};
    const examples=byNewest.filter(r=>r.type==="image"&&!showcase.includes(r.id)&&!covers.has(r.id)&&doneTasks.some(t=>t.id===r.taskId&&t.userId===me.id)).slice(0,4);
    for(const [i,r] of examples.entries()){
      const name=["柔光主图","夏日窗景","留白海报","产品特写"][i]!;
      dataset.books[me.id]!.skills.push({id:me.id+":sample-"+i,name,team:true,tool:"free",category:"商品摄影",desc:"演示技能",ratio:"1:1",prompt:"以{商品}为主体，"+name+"，保留真实包装",model:"",duration:5,values:{},cover:r.id,sharedAt:r.createdAt.getTime()});
    }
    for(const id of showcase){
      const r=keptResults.find(r=>r.id===id);
      const t=doneTasks.find(t=>t.id===r?.taskId);
      if(!t || !dataset.books[t.userId])continue;
      const p=productRows.find(p=>p.id===t.input.productId);
      dataset.books[t.userId]!.cases.push({result:id,name:(p?.name??"商品创作")+" · "+(templateRows.find(x=>x.id===t.input.templateId)?.name??"灵感展示"),prompt:t.input.userPrompt||"柔和窗光，突出主体与细节",created:t.createdAt.getTime()});
    }
    const review=byNewest.find(r=>r.type==="image"&&doneTasks.some(t=>t.id===r.taskId&&t.userId===sampleMember.id));
    if(review) book.notes.push({result:review.id,type:"request",to:me.id,text:"请确认这版商品图能否交付",created:review.createdAt.getTime()});
    const batch=batchRows.find(b=>b.name==="双 11 场景主图");
    if(batch){
      const rows=doneTasks.filter(t=>t.batchId===batch.id);
      const failed=rows.find(t=>t.input.productId===batch.productIds.at(-1));
      const pick=dataset.results.find(r=>rows.some(t=>t.input.productId===batch.productIds[1]&&t.id===r.taskId));
      if(pick)pick.picked=true;
      if(failed){
        failed.status="failed";
        failed.error="演示任务超时，请重试";
        dataset.results=dataset.results.filter(r=>r.taskId!==failed.id);
      }
    }
  }

  // 图片都换成了 WebP：key 和 mime 一起改（只有结果和上传有 mime 字段）
  const body = rewriteKeys(JSON.stringify(dataset)).replace(/"mime":"image\/(png|jpeg|svg\+xml)"/g, '"mime":"image/webp"');
  const version = createHash("sha256").update(body).digest("hex").slice(0, 12);
  const json = `{"version":"${version}",${body.slice(1)}`;
  await write("data.json", json);
  await write("version.json", JSON.stringify({ version }));

  console.log(
    `完成：${productRows.length} 个商品、${doneTasks.length} 个任务、${keptResults.length} 个结果、${batchRows.length} 个批次、${canvasRows.length} 个画布、${layoutRows.length} 个排版，` +
      `共 ${(bytes / 1024 / 1024).toFixed(1)} MB，版本 ${version}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
