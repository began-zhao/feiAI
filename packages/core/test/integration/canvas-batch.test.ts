import { eq, getDb, results, tasks,products,productReferences } from "@feiai/db";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphEdge, GraphNode } from "../../src/canvas/graph";
import {
  CanvasRunError,
  MAX_BATCH_IMAGES,
  autoPickFirst,
  createBatch,
  createCanvas,
  createWorkflowBatch,
  getBatch,
  listBatches,
  pickedFiles,
  publishWorkflow,
  releaseBlocked,
  rerunCell,
  runCanvas,
  setPicked,
} from "../../src";
import { balance, drain, ledgerSum, seed, taskRow, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

const edge = (source: string, target: string, port: string): GraphEdge => ({
  id: `${source}-${target}`,
  source,
  target,
  sourceHandle: port,
  targetHandle: port,
});

/** 商品 + 场景模板 → g1（2 张）→ g2（g1 的图当参考，加一句描述） */
function chain(productId: string, templateId: string, g1Prompt = "") {
  const nodes: GraphNode[] = [
    { id: "p", type: "product", position: { x: 0, y: 0 }, data: { productId } },
    { id: "t", type: "template", position: { x: 0, y: 100 }, data: { templateId } },
    { id: "g1", type: "generate", position: { x: 300, y: 0 }, data: { prompt: g1Prompt, ratio: "1:1", count: 2, taskIds: [] } },
    { id: "g2", type: "generate", position: { x: 600, y: 0 }, data: { prompt: "换成夜景", ratio: "3:4", count: 1, taskIds: [] } },
  ];
  return { nodes, edges: [edge("p", "g1", "product"), edge("t", "g1", "template"), edge("g1", "g2", "image")] };
}

describe("画布", () => {
  it("范围和报价变化不会扣费，仅运行指定分支和缺失的上游", async () => {
    const canvas = await createCanvas(s.admin.id, "分组");
    const graph = chain(s.p1.id, s.scene.id);
    graph.nodes.push({
      id: "other",
      type: "generate",
      position: { x: 0, y: 450 },
      data: { prompt: "另一个分支", ratio: "1:1", count: 1, taskIds: [] },
    });
    const submit = (ids: string[], cost: number) => runCanvas(s.admin.id, canvas.id, graph, "changed", ["g2"], { ids, cost });
    await expect(submit(["g2"], 8)).rejects.toThrow("费用已变化");
    await expect(submit(["g1", "g2"], 20)).rejects.toThrow("费用已变化");
    expect(await balance(s.admin.id)).toBe(1000);
    const run = await submit(["g1", "g2"], 24);
    expect(run.runs.map((r) => r.nodeId)).toEqual(["g1", "g2"]);
    expect(await balance(s.admin.id)).toBe(976);
  });
  it("上游失败后漏掉通知，重复检查也只给下游退一次额度", async () => {
    const canvas = await createCanvas(s.admin.id, "测试");
    const run = await runCanvas(s.admin.id, canvas.id, chain(s.p1.id, s.scene.id), "all");
    const [up, down] = run.runs;
    await getDb().update(tasks).set({ status: "failed" }).where(eq(tasks.id, up!.taskId));
    await Promise.all([releaseBlocked(), releaseBlocked()]);
    expect(await taskRow(down!.taskId)).toMatchObject({ status: "failed", errorCode: "upstream_failed" });
    expect(await balance(s.admin.id)).toBe(984);
    expect(await ledgerSum(s.admin.id)).toBe(984);
  });

  it("下游先等上游：上游出图后自动开始，参考图是上游选中的那张", async () => {
    const canvas = await createCanvas(s.admin.id, "测试");
    const g = chain(s.p1.id, s.scene.id);
    const run = await runCanvas(s.admin.id, canvas.id, g, "all");
    expect(run.runs.map((r) => r.nodeId)).toEqual(["g1", "g2"]);
    const [up, down] = run.runs.map((r) => run.tasks.find((t) => t.id === r.taskId)!);
    expect(up!.status).toBe("queued");
    expect(down!.status).toBe("blocked");
    expect(await balance(s.admin.id)).toBe(1000 - 16 - 8);

    await drain();
    const g1 = await taskRow(up!.id);
    const g2 = await taskRow(down!.id);
    expect([g1.status, g2.status]).toEqual(["succeeded", "succeeded"]);
    const [firstOfG1] = await resultKeys(up!.id);
    expect(g2.input.referenceImageKeys).toEqual([firstOfG1]);
    expect(g2.input.sig).toBeTruthy();
  });

  it("上游失败：下游跟着失败，所有额度退回", async () => {
    const canvas = await createCanvas(s.admin.id, "测试");
    // 自由生成 + 审核测试：g1 会被 Mock 判为审核不通过
    const g = chain(s.p1.id, s.scene.id);
    g.nodes = g.nodes.filter((n) => n.id !== "t");
    g.edges = g.edges.filter((e) => e.source !== "t");
    (g.nodes.find((n) => n.id === "g1")!.data as { prompt: string }).prompt = "审核测试";
    const run = await runCanvas(s.admin.id, canvas.id, g, "all");
    await drain();
    const [up, down] = await Promise.all(run.runs.map((r) => taskRow(r.taskId)));
    expect([up!.errorCode, down!.errorCode]).toEqual(["content_policy", "upstream_failed"]);
    expect(await balance(s.admin.id)).toBe(1000);
    expect(await ledgerSum(s.admin.id)).toBe(1000);
  });

  it("只跑有变化的节点：上游是最新的就只跑下游", async () => {
    const canvas = await createCanvas(s.admin.id, "测试");
    const g = chain(s.p1.id, s.scene.id);
    const first = await runCanvas(s.admin.id, canvas.id, g, "all");
    await drain();
    for (const r of first.runs) (g.nodes.find((n) => n.id === r.nodeId)!.data as { taskIds: string[] }).taskIds.push(r.taskId);

    await getDb()
      .update(tasks)
      .set({ input: { ...(await taskRow(first.runs[0]!.taskId)).input, sig: "legacy" } })
      .where(eq(tasks.id, first.runs[0]!.taskId));
    await expect(runCanvas(s.admin.id, canvas.id, g, "changed")).rejects.toThrow("所有生成节点都是最新的");
    (g.nodes.find((n) => n.id === "g2")!.data as { prompt: string }).prompt = "换成雪景";
    const second = await runCanvas(s.admin.id, canvas.id, g, "changed");
    expect(second.runs.map((r) => r.nodeId)).toEqual(["g2"]);
    // 上游已有结果，下游直接排队
    expect(second.tasks[0]!.status).toBe("queued");
  });

  it("缺输入时报错并定位到节点", async () => {
    const canvas = await createCanvas(s.admin.id, "测试");
    const g = chain(s.p1.id, s.scene.id);
    g.edges = g.edges.filter((e) => e.target !== "g1");
    const err = await runCanvas(s.admin.id, canvas.id, g, "nodes", ["g1"]).catch((e) => e);
    expect(err).toBeInstanceOf(CanvasRunError);
    expect((err as CanvasRunError).nodeId).toBe("g1");
  });

  it("不能运行别人的画布", async () => {
    const canvas = await createCanvas(s.admin.id, "测试");
    await expect(runCanvas(s.member.id, canvas.id, chain(s.p1.id, s.scene.id), "all")).rejects.toMatchObject({ code: "not_found" });
  });
});

async function resultKeys(taskId: string) {
  const rows = await getDb().select().from(results).where(eq(results.taskId, taskId));
  return rows.sort((a, b) => a.index - b.index).map((r) => r.storageKey);
}

describe("批量生产（商品 × 模板）", () => {
  const make = (over: Partial<Parameters<typeof createBatch>[0]> = {}) =>
    createBatch({
      userId: s.admin.id,
      name: " 双 11 主图 ",
      tool: "scene",
      ...s.image,
      productIds: [s.p1.id, s.p2.id, s.p1.id],
      templateIds: [s.scene.id, s.scene2.id],
      aspectRatio: "1:1",
      countPerItem: 2,
      ...over,
    });

  it("每个商品 × 模板一个任务，去重；批量任务排在单次生成之后", async () => {
    const batch = await make();
    expect(batch.name).toBe("双 11 主图");
    const rows = await getDb().select().from(tasks).where(eq(tasks.batchId, batch.id));
    expect(rows).toHaveLength(4);
    expect(rows.every((t) => t.priority === 10)).toBe(true);
    expect(await balance(s.admin.id)).toBe(1000 - 4 * 16);

    await drain();
    const [summary] = await listBatches(s.admin.id);
    expect(summary).toMatchObject({ cells: 4, succeeded: 4, failed: 0, active: 0, credits: 64, picked: 0 });
  });

  it(`单个批次最多 ${MAX_BATCH_IMAGES} 张`, async () => {
    const many = Array.from({ length: 60 }, () => crypto.randomUUID());
    await expect(make({ productIds: many, templateIds: [s.scene.id, s.scene2.id, s.white.id, s.push.id], countPerItem: 2 })).rejects.toThrow(
      /最多 400 张/,
    );
  });

  it("重跑一格、挑图、打包", async () => {
    const batch = await make();
    await drain();
    const again = await rerunCell(s.admin.id, batch.id, s.p1.id, s.scene.id);
    expect(again.input.seed).toBeGreaterThan(0);
    await drain();

    // 每格最新的任务第一张自动勾选：4 格
    expect(await autoPickFirst(s.admin.id, batch.id)).toBe(4);
    expect(await autoPickFirst(s.admin.id, batch.id)).toBe(0);
    const { files } = await pickedFiles(s.admin.id, batch.id);
    expect(files).toHaveLength(4);
    expect(new Set(files.map((f) => f.sku))).toEqual(new Set(["CUP-1", "BAG-2"]));
    expect(new Set(files.map((f) => f.columnName))).toEqual(new Set(["北欧暖木", "节日礼盒"]));

    await setPicked(s.admin.id, files[0]!.id, false);
    expect((await pickedFiles(s.admin.id, batch.id)).files).toHaveLength(3);
  });

  it("别人的批次看不到、改不了", async () => {
    const batch = await make();
    await drain();
    const { tasks: list } = await getBatch(s.admin.id, batch.id);
    await expect(getBatch(s.member.id, batch.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(rerunCell(s.member.id, batch.id, s.p1.id, s.scene.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(setPicked(s.member.id, list[0]!.results[0]!.id, true)).rejects.toMatchObject({ code: "not_found" });
  });

  it("不属于这个批次的格子不能重跑", async () => {
    const batch = await make();
    await expect(rerunCell(s.admin.id, batch.id, s.p1.id, s.white.id)).rejects.toThrow("这一格不属于该批次");
  });
});

describe("工作流", () => {
  it("角度跟随 SKU，缺图整批拒绝且不扣费", async()=>{
    const db=getDb();
    const canvas=await createCanvas(s.admin.id,"角度");
    const g=chain(s.p1.id,s.scene.id);
    const add=async(p:typeof s.p1)=>(await db.insert(productReferences).values({productId:p.id,angle:"正面",storageKey:p.originalImageKey!,addedBy:s.admin.id}).returning())[0]!;
    const a=await add(s.p1);
    g.nodes.push({id:"angle",type:"image",position:{x:0,y:220},data:{binding:{angle:"正面",id:a.id,productId:s.p1.id}}});
    g.edges.push({...edge("angle","g1","image"),purpose:"商品主体"});
    const wf=await publishWorkflow(s.admin.id,canvas.id,{name:"角度",description:"",graph:g,form:{outputs:[{node:"g1",label:"主图"}],fields:[]}});
    const run=()=>createWorkflowBatch({userId:s.admin.id,name:"测试",workflowId:wf.id,productIds:[s.p1.id,s.p2.id],values:{}});
    await expect(run()).rejects.toThrow(/BAG-2.*正面参考图/);
    expect(await balance(s.admin.id)).toBe(1000);
    const b=await add(s.p2);
    const batch=await run();
    const rows=await db.select().from(tasks).where(eq(tasks.batchId,batch.id));
    for(const r of [a,b]){
      const t=rows.find(t=>t.input.productId===r.productId&&t.input.nodeId==="g1");
      expect(t?.input.refPlan).toContainEqual({referenceId:r.id,key:r.storageKey});
    }
    expect(await balance(s.admin.id)).toBe(952);
  });
  it("100 个 SKU 全量预检与实际排队和点数一致",async()=>{
    const ids=(await getDb().insert(products).values(Array.from({length:100},(_,i)=>({sku:"LOAD-"+i,name:"测试 "+i,createdBy:s.admin.id,originalImageKey:s.p1.originalImageKey}))).returning({id:products.id})).map(r=>r.id);
    const canvas=await createCanvas(s.admin.id,"批量100");
    const g=chain(s.p1.id,s.scene.id);
    g.nodes.pop();g.edges.pop();
    const n=g.nodes[2]!;
    if(n.type==="generate")n.data.count=1;
    const wf=await publishWorkflow(s.admin.id,canvas.id,{name:"百款",description:"",graph:g,form:{outputs:[{node:"g1",label:"主图"}],fields:[]}});
    const batch=await createWorkflowBatch({userId:s.admin.id,name:"百款",workflowId:wf.id,productIds:ids,values:{}});
    const rows=await getDb().select().from(tasks).where(eq(tasks.batchId,batch.id));
    expect(new Set(rows.map(t=>t.input.productId))).toEqual(new Set(ids));
    expect(rows).toHaveLength(100);
    expect(await balance(s.admin.id)).toBe(200);
  });
  async function publish() {
    const canvas = await createCanvas(s.admin.id, "两步出图");
    const g = chain(s.p1.id, s.scene.id);
    return publishWorkflow(s.admin.id, canvas.id, {
      name: "场景 + 夜景",
      description: "",
      graph: g,
      form: { outputs: [{ node: "g2", label: "夜景" }], fields: [{ node: "t", key: "templateId", label: "场景" }] },
    });
  }

  it("发布后其他成员可以拿去批量：每个商品整张图跑一遍，中间步骤不进矩阵", async () => {
    const wf = await publish();
    const batch = await createWorkflowBatch({
      userId: s.member.id,
      name: "夜景素材",
      workflowId: wf.id,
      productIds: [s.p1.id, s.p2.id],
      values: { "t.templateId": s.scene2.id },
    });
    const rows = await getDb().select().from(tasks).where(eq(tasks.batchId, batch.id));
    expect(rows).toHaveLength(4);
    expect(rows.filter((t) => t.status === "blocked")).toHaveLength(2);
    expect(rows.every((t) => t.input.templateId === undefined || t.input.templateId === s.scene2.id)).toBe(true);
    expect(await balance(s.member.id)).toBe(500 - 2 * (16 + 8));

    await drain();
    const [summary] = await listBatches(s.member.id);
    expect(summary).toMatchObject({ cells: 2, succeeded: 2, active: 0 });
    // 重跑输出格：沿用这个商品已经出好的上游图，只跑一步
    const again = await rerunCell(s.member.id, batch.id, s.p1.id, "g2");
    expect(again.status).toBe("queued");
    expect(await getDb().select().from(tasks).where(eq(tasks.batchId, batch.id))).toHaveLength(5);
  });

  it("参数值不合法、商品不存在时拒绝", async () => {
    const wf = await publish();
    const base = { userId: s.member.id, name: "x", workflowId: wf.id, productIds: [s.p1.id] };
    await expect(createWorkflowBatch({ ...base, values: { "t.templateId": 123 } })).rejects.toThrow("「场景」的值不对");
    await expect(createWorkflowBatch({ ...base, productIds: [crypto.randomUUID()], values: {} })).rejects.toMatchObject({ code: "not_found" });
  });

  it("分组发布只包含上游，重命名只更新同一分组，原工作流仍可用于批次", async () => {
    const w = await publish();
    const graph = chain(s.p1.id, s.scene.id);
    const save = (groupId: string, name: string) =>
      publishWorkflow(s.admin.id, w.canvasId!, {
        groupId,
        name,
        description: "",
        graph: { ...graph, nodes: graph.nodes.map((n) => ({ ...n, groupId: n.id === "g1" ? "a" : n.id === "g2" ? "b" : undefined })) },
        form: { outputs: [{ node: groupId === "a" ? "g1" : "g2", label: "成图" }], fields: [] },
      });
    const a = await save("a", "早春");
    const b = await save("b", "夜景");
    expect(a.graph.nodes.map((n) => n.id)).not.toContain("g2");
    expect(b.graph.nodes.map((n) => n.id)).toContain("g1");
    expect(new Set([w.id, a.id, b.id]).size).toBe(3);
    expect(await save("a", "初夏")).toMatchObject({ id: a.id, version: 2 });
    const batch = await createWorkflowBatch({ userId: s.member.id, name: "旧版", workflowId: w.id, productIds: [s.p1.id], values: {} });
    expect(batch.workflowId).toBe(w.id);
  });

  it("再次发布同一个画布：版本号加一", async () => {
    const a = await publish();
    const canvasId = a.canvasId!;
    const b = await publishWorkflow(s.admin.id, canvasId, {
      name: "改名",
      description: "",
      graph: a.graph as never,
      form: a.form as never,
    });
    expect([b.id, b.version]).toEqual([a.id, a.version + 1]);
  });
});
