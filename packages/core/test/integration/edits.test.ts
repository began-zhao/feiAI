import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { eq, getDb, results, tasks, users } from "@feiai/db";
import {
  AppError,
  claimTask,
  createCanvas,
  createEditTask,
  createTask,
  editHistory,
  findAigcLabel,
  getStorage,
  hasLocalProvider,
  listModels,
  registerLocalProvider,
  runCanvas,
  saveUpload,
} from "../../src";
import { resolveInputs, type GraphEdge, type GraphNode } from "../../src/canvas/graph";
import { balance, drain, ledgerSum, seed, taskRow, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

const mock = { providerId: "mock", modelId: "mock-image" };

/** 白色矩形蒙版 */
const mask = (w: number, h: number, r: { x: number; y: number; w: number; h: number }) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}"/><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="#fff"/></svg>`))
    .png()
    .toBuffer();

async function file(key: string) {
  return (await getStorage().get(key))!.data;
}
async function rgbAt(data: Buffer, x: number, y: number) {
  const { data: px, info } = await sharp(data).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const o = (y * info.width + x) * 3;
  return [px[o]!, px[o + 1]!, px[o + 2]!];
}

/** 区域内两张图的平均像素差 */
async function regionDiff(a: Buffer, b: Buffer, r: { x: number; y: number; w: number; h: number }) {
  const ra = await sharp(a).removeAlpha().extract({ left: r.x, top: r.y, width: r.w, height: r.h }).raw().toBuffer();
  const rb = await sharp(b).removeAlpha().extract({ left: r.x, top: r.y, width: r.w, height: r.h }).raw().toBuffer();
  let sum = 0;
  for (let i = 0; i < ra.length; i++) sum += Math.abs(ra[i]! - rb[i]!);
  return sum / ra.length;
}

/** 先在工作台生成一张场景图，作为要编辑的图 */
async function generated(userId = s.member.id) {
  const t = await createTask({ userId, tool: "scene", ...mock, productId: s.p1.id, templateId: s.scene.id, aspectRatio: "1:1", count: 1 });
  await drain();
  const [r] = await getDb().select().from(results).where(eq(results.taskId, t.id));
  return r!;
}

async function resultsOf(taskId: string) {
  return getDb().select().from(results).where(eq(results.taskId, taskId)).orderBy(results.index);
}

describe("图片编辑", () => {
  it("消除：在作品库的图上编辑，蒙版外原样保留、尺寸不变；扣额度、记下原图", async () => {
    const src = await generated();
    const before = await balance(s.member.id);
    const task = await createEditTask(
      s.member.id,
      { source: { kind: "result", id: src.id }, op: "erase", ...mock, count: 2 },
      // 盖住画面中间的商品
      await mask(src.width!, src.height!, { x: 380, y: 260, w: 260, h: 520 }),
    );
    expect(task).toMatchObject({ tool: "edit", cost: 16, sourceResultId: src.id, input: { productId: s.p1.id, count: 2 } });
    expect(task.input.edit).toMatchObject({ op: "erase", width: src.width, height: src.height });
    // 蒙版存成和原图同尺寸的灰度 PNG
    const m = await sharp(await file(task.input.edit!.maskKey!)).metadata();
    expect([m.width, m.height, m.channels]).toEqual([src.width, src.height, 1]);
    expect(await balance(s.member.id)).toBe(before - 16);

    await drain();
    expect((await taskRow(task.id)).status).toBe("succeeded");
    const out = await resultsOf(task.id);
    expect(out).toHaveLength(2);
    expect(out.map((r) => [r.width, r.height, r.mime])).toEqual([
      [src.width, src.height, "image/png"],
      [src.width, src.height, "image/png"],
    ]);
    const original = await file(src.storageKey!);
    const edited = await file(out[0]!.storageKey!);
    // 蒙版外（右下角）和原图一样；蒙版内变了
    const decoded = await sharp(original).png().toBuffer();
    expect(await rgbAt(edited, src.width! - 20, src.height! - 20)).toEqual(await rgbAt(decoded, src.width! - 20, src.height! - 20));
    expect(await regionDiff(edited, decoded, { x: 400, y: 300, w: 220, h: 440 })).toBeGreaterThan(5);
    expect(await regionDiff(edited, decoded, { x: 0, y: 0, w: 300, h: 1024 })).toBe(0);
    expect(findAigcLabel(edited)).not.toBeNull();
    expect(await ledgerSum(s.member.id)).toBe(await balance(s.member.id));
  });

  it("编辑记录：从任意一版都能找到最初的图和所有编辑", async () => {
    const src = await generated();
    const t1 = await createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "instruct", prompt: "背景换成海边", ...mock, count: 1 });
    await drain();
    const [r1] = await resultsOf(t1.id);
    const t2 = await createEditTask(s.admin.id, { source: { kind: "result", id: r1!.id }, op: "upscale", scale: 2, ...mock, count: 4 });
    expect([t2.input.count, t2.cost]).toEqual([1, 8]);
    await drain();
    const [r2] = await resultsOf(t2.id);
    expect([r2!.width, r2!.height]).toEqual([src.width! * 2, src.height! * 2]);

    for (const id of [src.id, r1!.id, r2!.id]) {
      const h = await editHistory(id);
      expect(h.rootResultId).toBe(src.id);
      expect(h.versions.map((v) => v.task.id)).toEqual([t1.id, t2.id]);
      expect(h.versions[1]!.task.sourceResultId).toBe(r1!.id);
    }
  });

  it("原图来源：商品原图 / 透明图、自己上传的图；别人上传的图和视频不行", async () => {
    const t = await createEditTask(s.member.id, { source: { kind: "product", id: s.p1.id, image: "cutout" }, op: "remove_text", ...mock, count: 1 });
    expect([t.input.productId, t.input.referenceImageKeys, t.sourceResultId]).toEqual([s.p1.id, [s.p1.cutoutImageKey], null]);

    const img = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#d0c0a0" } }).jpeg().toBuffer();
    const up = await saveUpload(s.member.id, img, "image/jpeg");
    const out = await createEditTask(s.member.id, { source: { kind: "upload", id: up.id }, op: "outpaint", expand: { top: 0.5, bottom: 0.5, left: 0, right: 0 }, ...mock, count: 1 });
    expect(out.input.aspectRatio).toBe("3:4");
    await drain();
    const [r] = await resultsOf(out.id);
    expect([r!.width, r!.height]).toEqual([400, 600]);
    // 原图是上传的：编辑记录从这个任务开始
    const h = await editHistory(r!.id);
    expect([h.rootResultId, h.versions.map((v) => v.task.id)]).toEqual([null, [out.id]]);

    await expect(createEditTask(s.admin.id, { source: { kind: "upload", id: up.id }, op: "remove_text", ...mock, count: 1 })).rejects.toThrow("无权使用");
    const video = await createTask({ userId: s.member.id, tool: "video", providerId: "mock", modelId: "mock-video", productId: s.p1.id, templateId: s.push.id, aspectRatio: "1:1", count: 1, duration: 5 });
    await drain();
    const [v] = await resultsOf(video.id);
    await expect(createEditTask(s.member.id, { source: { kind: "result", id: v!.id }, op: "remove_text", ...mock, count: 1 })).rejects.toThrow("只能编辑图片");
  });

  it("参数不对时不建任务、不扣额度、不留下蒙版文件", async () => {
    const src = await generated();
    const before = await balance(s.member.id);
    const count = async () => (await getDb().select().from(tasks).where(eq(tasks.tool, "edit"))).length;
    const err = (p: Promise<unknown>) => p.then(() => null, (e: AppError) => e.message);
    const m = await mask(src.width!, src.height!, { x: 0, y: 0, w: 10, h: 10 });
    expect(await err(createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "inpaint", ...mock, count: 1 }, m))).toBe("写上涂抹的区域要换成什么");
    expect(await err(createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "erase", ...mock, count: 1 }))).toBe("先在图上涂抹要修改的区域");
    const black = await mask(src.width!, src.height!, { x: 0, y: 0, w: 0, h: 0 });
    expect(await err(createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "erase", ...mock, count: 1 }, black))).toBe("先在图上涂抹要修改的区域");
    expect(await err(createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "cutout", ...mock, count: 1 }))).toBe("这个模型不支持「抠图」");
    expect(await count()).toBe(0);
    expect(await balance(s.member.id)).toBe(before);
    // 测试用本机存储：edits/ 下没有留下蒙版
    expect(existsSync(join(process.env.STORAGE_DIR!, "edits", s.member.id))).toBe(false);
  });

  it("额度不够时整单拒绝", async () => {
    const src = await generated(s.admin.id);
    await getDb().update(users).set({ creditBalance: 10 }).where(eq(users.id, s.member.id));
    await expect(createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "instruct", prompt: "x", ...mock, count: 2 })).rejects.toThrow("额度不足");
  });

  it("模型执行时原图没了：失败并退额度", async () => {
    const src = await generated();
    const t = await createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "remove_text", ...mock, count: 1 });
    rmSync(join(process.env.STORAGE_DIR!, src.storageKey!));
    await drain();
    expect(await taskRow(t.id)).toMatchObject({ status: "failed", error: "原图已被删除", errorCode: "invalid_request" });
    expect(await ledgerSum(s.member.id)).toBe(await balance(s.member.id));
  });
});

describe("画布编辑节点", () => {
  const edge = (source: string, target: string, port: string): GraphEdge => ({ id: `${source}-${target}`, source, target, sourceHandle: port, targetHandle: port });

  it("上游出图后自动编辑：原图是上游选中的图，补上来源和签名；签名和浏览器算的一致", async () => {
    const canvas = await createCanvas(s.admin.id, "编辑");
    const nodes: GraphNode[] = [
      { id: "p", type: "product", position: { x: 0, y: 0 }, data: { productId: s.p1.id } },
      { id: "t", type: "template", position: { x: 0, y: 100 }, data: { templateId: s.scene.id } },
      { id: "g1", type: "generate", position: { x: 300, y: 0 }, data: { ratio: "1:1", count: 1, taskIds: [] } },
      { id: "e", type: "edit", position: { x: 600, y: 0 }, data: { op: "outpaint", expand: { top: 0, bottom: 0, left: 0.5, right: 0.5 }, count: 1, taskIds: [] } },
    ];
    const edges = [edge("p", "g1", "product"), edge("t", "g1", "template"), edge("g1", "e", "image")];
    const run = await runCanvas(s.admin.id, canvas.id, { nodes, edges }, "all");
    const [up, down] = run.runs.map((r) => run.tasks.find((t) => t.id === r.taskId)!);
    expect(down).toMatchObject({ tool: "edit", status: "blocked", sourceResultId: null });
    await drain();

    const [src] = await resultsOf(up!.id);
    const edited = await taskRow(down!.id);
    expect(edited).toMatchObject({ status: "succeeded", sourceResultId: src!.id });
    expect(edited.input.referenceImageKeys).toEqual([src!.storageKey]);
    const [out] = await resultsOf(down!.id);
    const srcMeta = await sharp(await file(src!.storageKey!)).metadata();
    expect([out!.width, out!.height]).toEqual([srcMeta.width! * 2, srcMeta.height!]);
    const history = await editHistory(out!.id);
    expect(history.rootResultId).toBe(src!.id);
    expect(history.versions.map((v) => v.task.id)).toEqual([down!.id]);

    // 浏览器拿到任务后算出的签名和服务端写入的一致：节点显示为最新，不会被「只跑有变化的」重跑
    (nodes[2]!.data as { taskIds: string[] }).taskIds = [up!.id];
    (nodes[3]!.data as { taskIds: string[] }).taskIds = [down!.id];
    const lk = {
      templates: new Map([[s.scene.id, { tool: "scene" }]]),
      models: await listModels(),
      tasks: new Map([
        [up!.id, { id: up!.id, status: "succeeded", results: [{ id: src!.id }], sig: (await taskRow(up!.id)).input.sig }],
        [down!.id, { id: down!.id, status: "succeeded", results: [{ id: out!.id }], sig: edited.input.sig }],
      ]),
    };
    expect(resolveInputs("e", nodes, edges, lk).sig).toBe(edited.input.sig);
    await expect(runCanvas(s.admin.id, canvas.id, { nodes, edges }, "changed")).rejects.toThrow("所有生成节点都是最新的");
  });

  it("模型不支持这个操作：报错并定位到节点", async () => {
    const canvas = await createCanvas(s.admin.id, "编辑");
    const up = await saveUpload(s.admin.id, await sharp({ create: { width: 80, height: 60, channels: 3, background: "#c33" } }).png().toBuffer(), "image/png");
    const nodes: GraphNode[] = [
      { id: "i", type: "image", position: { x: 0, y: 0 }, data: { ref: { kind: "upload", id: up.id } } },
      { id: "e", type: "edit", position: { x: 300, y: 0 }, data: { op: "instruct", count: 1, taskIds: [] } },
    ];
    const err = await runCanvas(s.admin.id, canvas.id, { nodes, edges: [edge("i", "e", "image")] }, "nodes", ["e"]).catch((x) => x);
    expect(err).toMatchObject({ nodeId: "e", message: "编辑节点：写上要怎么改" });
  });
});

describe("本机抠图", () => {
  it("开了抠图才有本机模型；没注册实现的进程不领取本机任务，注册后领取，结果不写 AI 标识", async () => {
    expect((await listModels()).find((m) => m.providerId === "local")).toMatchObject({ id: "cutout", creditsPerImage: 0, editOps: ["cutout"] });
    const src = await generated();
    const t = await createEditTask(s.member.id, { source: { kind: "result", id: src.id }, op: "cutout", providerId: "local", modelId: "cutout", count: 3 });
    expect([t.cost, t.input.count]).toEqual([0, 1]);
    expect(hasLocalProvider()).toBe(false);
    expect(await claimTask()).toBeNull();

    registerLocalProvider(async (req) => {
      const png = await sharp(req.edit!.image.data).ensureAlpha().png().toBuffer();
      return { kind: "done", files: [{ data: png, mime: "image/png", aigc: false }] };
    });
    await drain();
    const [r] = await resultsOf(t.id);
    expect(r!.mime).toBe("image/png");
    expect(findAigcLabel(await file(r!.storageKey!))).toBeNull();
  });
});
