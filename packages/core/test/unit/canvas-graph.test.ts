import { describe, expect, it } from "vitest";
import {
  MAX_REFS,
  defaultData,
  downstreamGenerates,
  exportInputs,
  generateOrder,
  isMultiInput,
  nodeRatio,
  nodeState,
  outputOf,
  planRun,
  portOf,
  resolveInputs,
  taskSignature,
  wouldCycle,
  type GraphEdge,
  type GraphNode,
  type Lookups,
  type ModelLike,
  type NodeDataMap,
  type NodeKind,
  type TaskLike,
} from "../../src/canvas/graph";

// ---------- 构造画布 ----------

let y = 0;
function node<K extends NodeKind>(id: string, type: K, data: Partial<NodeDataMap[K]> = {}): GraphNode {
  return { id, type, position: { x: 0, y: (y += 100) }, data: { ...defaultData(type), ...data } } as GraphNode;
}
function edge(source: string, target: string, port: string): GraphEdge {
  return { id: `${source}-${target}-${port}`, source, target, sourceHandle: port === "image" ? "image" : port, targetHandle: port };
}

const imageModel: ModelLike = { providerId: "mock", id: "img", tools: ["scene", "white_bg", "free"], creditsPerImage: 8, supportsReference: true };
const videoModel: ModelLike = { providerId: "mock", id: "vid", tools: ["video"], creditsPerImage: 2, supportsReference: true };

function lk(tasks: TaskLike[] = [], models: ModelLike[] = [imageModel, videoModel]): Lookups {
  return {
    templates: new Map([
      ["scene", { tool: "scene" }],
      ["white", { tool: "white_bg" }],
      ["push", { tool: "video" }],
    ]),
    models,
    tasks: new Map(tasks.map((t) => [t.id, t])),
  };
}
const done = (id: string, sig: string | null, results = [`${id}-r0`, `${id}-r1`]): TaskLike => ({
  id,
  status: "succeeded",
  sig,
  results: results.map((r) => ({ id: r, url: `/api/files/${r}.jpg` })),
});

/** 商品 + 场景模板 → g1 → g2（g1 的图当参考），g1 → v1（首帧） */
function chain() {
  y = 0;
  const nodes = [
    node("p", "product", { productId: "P1" }),
    node("t", "template", { templateId: "scene" }),
    node("g1", "generate", { count: 2 }),
    node("g2", "generate", { prompt: "换成夜景" }),
    node("tv", "template", { templateId: "push" }),
    node("v1", "video"),
  ];
  const edges = [
    edge("p", "g1", "product"),
    edge("t", "g1", "template"),
    edge("g1", "g2", "image"),
    edge("g1", "v1", "image"),
    edge("tv", "v1", "template"),
  ];
  return { nodes, edges };
}

/** 把 g1 设成已经跑过一次、结果是最新的。 */
function withFreshG1(nodes: GraphNode[], edges: GraphEdge[]) {
  const sig = resolveInputs("g1", nodes, edges, lk()).sig;
  const g1 = nodes.find((n) => n.id === "g1")!;
  (g1.data as NodeDataMap["generate"]).taskIds = ["T1"];
  return [done("T1", sig)];
}

// ---------- 测试 ----------

describe("端口与连线", () => {
  it("portOf 只认识五种端口", () => {
    expect(portOf("image")).toBe("image");
    expect(portOf("bogus")).toBeNull();
    expect(portOf(null)).toBeNull();
  });

  it("视频节点的首帧只能连一条，其他图片/文本端口可以多条", () => {
    expect(isMultiInput("image", "generate")).toBe(true);
    expect(isMultiInput("image", "video")).toBe(false);
    expect(isMultiInput("text")).toBe(true);
    expect(isMultiInput("product")).toBe(false);
  });

  it("wouldCycle", () => {
    const edges = [edge("a", "b", "image"), edge("b", "c", "image")];
    expect(wouldCycle(edges, "c", "a")).toBe(true);
    expect(wouldCycle(edges, "a", "a")).toBe(true);
    expect(wouldCycle(edges, "a", "c")).toBe(false);
  });

  it("defaultData 每次返回新对象", () => {
    const a = defaultData("generate");
    a.taskIds.push("x");
    expect(defaultData("generate").taskIds).toEqual([]);
  });
});

describe("resolveInputs", () => {
  it("技能独立于商品，参考用途按画布顺序跟随图片", () => {
    const nodes = [
      node("a", "image", { ref: {kind: "result", id: "a", url: "/a"} }),
      node("b", "image", { ref: {kind: "result", id: "b", url: "/b"} }),
      node("g", "generate", { skill: { name: "静物", prompt: "柔光" }, prompt: "留白" }),
    ];
    const edges = [{ ...edge("b", "g", "image"), purpose: "构图" as const }, edge("a", "g", "image")];
    const r = resolveInputs("g", nodes, edges, lk());
    expect(r.text).toBe("柔光，留白，参考图2用于构图参考");
    expect(r.sig).not.toBe(resolveInputs("g", nodes, edges.map(e => ({ ...e, purpose: undefined })), lk()).sig);
  });

  it("商品 + 场景模板：工具是 scene，按张计费，可以运行", () => {
    const { nodes, edges } = chain();
    const r = resolveInputs("g1", nodes, edges, lk());
    expect(r).toMatchObject({ tool: "scene", productId: "P1", templateId: "scene", problems: [], cost: 16 });
    expect(r.model?.id).toBe("img");
    expect(r.sig).toMatch(/^[0-9a-z]+$/);
  });

  it("没有模板时是自由生成，必须有提示词；提示词节点按位置拼接", () => {
    y = 0;
    const nodes = [node("a", "prompt", { text: "第一段" }), node("b", "prompt", { text: "  " }), node("c", "prompt", { text: "第二段" }), node("g", "generate", { prompt: "自带" })];
    const edges = [edge("c", "g", "text"), edge("a", "g", "text"), edge("b", "g", "text")];
    const r = resolveInputs("g", nodes, edges, lk());
    expect(r).toMatchObject({ tool: "free", text: "自带，第一段，第二段", linkedTexts: 2, problems: [] });

    const empty = resolveInputs("g", [node("g", "generate")], [], lk());
    expect(empty.problems).toContain("写提示词，或者连一个模板");
  });

  it("上游已出图：参考图是选中的那张，默认第一张", () => {
    const { nodes, edges } = chain();
    const tasks = withFreshG1(nodes, edges);
    expect(resolveInputs("g2", nodes, edges, lk(tasks)).refs).toEqual([{ kind: "result", id: "T1-r0", url: "/api/files/T1-r0.jpg" }]);
    (nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"]).selected = "T1-r1";
    expect(resolveInputs("g2", nodes, edges, lk(tasks)).refs[0]).toMatchObject({ id: "T1-r1" });
  });

  it("上游正在跑：用 { task } 占位，签名为空；同批要跑的上游用 { node } 占位", () => {
    const { nodes, edges } = chain();
    (nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"]).taskIds = ["T1"];
    const running = resolveInputs("g2", nodes, edges, lk([{ id: "T1", status: "running", results: [] }]));
    expect(running.refs).toEqual([{ task: "T1" }]);
    expect(running.sig).toBeNull();
    expect(running.problems).toEqual([]);

    const pending = resolveInputs("g2", nodes, edges, lk(), new Set(["g1"]));
    expect(pending.refs).toEqual([{ node: "g1" }]);
    expect(pending.sig).toBeNull();
  });

  it("上游失败或没跑过：报「还没有出图」", () => {
    const { nodes, edges } = chain();
    expect(resolveInputs("g2", nodes, edges, lk()).problems).toContain("上游生成节点还没有出图");
  });

  it("视频节点：工具是 video，按秒计费，签名包含时长", () => {
    const { nodes, edges } = chain();
    const tasks = withFreshG1(nodes, edges);
    const v = nodes.find((n) => n.id === "v1")!;
    const r5 = resolveInputs("v1", nodes, edges, lk(tasks));
    expect(r5).toMatchObject({ tool: "video", problems: [], cost: 2 * 1 * 5 });
    expect(r5.model?.id).toBe("vid");
    (v.data as NodeDataMap["video"]).duration = 10;
    const r10 = resolveInputs("v1", nodes, edges, lk(tasks));
    expect(r10.cost).toBe(20);
    expect(r10.sig).not.toBe(r5.sig);
  });

  it("视频节点的各种缺输入", () => {
    y = 0;
    const nodes = [node("v", "video")];
    expect(resolveInputs("v", nodes, [], lk()).problems).toEqual(
      expect.arrayContaining(["连一张图当首帧，或者连商品（用商品图）", "连一个镜头模板，或者写画面里的运动"]),
    );
    const withScene = [node("t", "template", { templateId: "scene" }), node("p", "product", { productId: "P" }), node("v", "video")];
    const e = [edge("t", "v", "template"), edge("p", "v", "product")];
    expect(resolveInputs("v", withScene, e, lk()).problems).toContain("视频节点要连镜头模板");
    expect(resolveInputs("v", withScene, e, lk([], [imageModel])).problems).toContain("还没有可用的视频模型");
  });

  it("镜头模板连到生成节点会报错", () => {
    y = 0;
    const nodes = [node("t", "template", { templateId: "push" }), node("g", "generate", { prompt: "x" })];
    expect(resolveInputs("g", nodes, [edge("t", "g", "template")], lk()).problems).toContain("镜头模板只能连到视频节点");
  });

  it("商品/模板节点没选、模板被删、参考图过多、模型不支持参考图", () => {
    y = 0;
    const imgs = Array.from({ length: MAX_REFS + 1 }, (_, i) => node(`i${i}`, "image", { ref: { kind: "upload", id: `u${i}` } }));
    const nodes = [node("p", "product"), node("t", "template", { templateId: "deleted" }), ...imgs, node("g", "generate", { prompt: "x" })];
    const edges = [edge("p", "g", "product"), edge("t", "g", "template"), ...imgs.map((i) => edge(i.id, "g", "image"))];
    const r = resolveInputs("g", nodes, edges, lk());
    expect(r.problems).toEqual(expect.arrayContaining(["商品节点还没有选商品", "模板已被删除", `参考图最多 ${MAX_REFS} 张`]));
    const noRef = resolveInputs("g", nodes, edges, lk([], [{ ...imageModel, supportsReference: false }]));
    expect(noRef.problems).toContain("这个模型不支持参考图");
  });

  it("节点指定的模型优先，找不到时用第一个可用的", () => {
    const other = { ...imageModel, id: "img2" };
    y = 0;
    const g = node("g", "generate", { prompt: "x", modelKey: "mock::img2" });
    expect(resolveInputs("g", [g], [], lk([], [imageModel, other])).model?.id).toBe("img2");
    expect(resolveInputs("g", [g], [], lk([], [imageModel])).model?.id).toBe("img");
  });
});

describe("编辑节点", () => {
  const editModel: ModelLike = { ...imageModel, id: "edit", tools: ["edit"], editOps: ["outpaint", "upscale", "instruct", "remove_text"] };
  const cutoutModel: ModelLike = { providerId: "local", id: "cutout", tools: ["edit"], creditsPerImage: 0, supportsReference: true, editOps: ["cutout"] };
  const models = [imageModel, videoModel, editModel, cutoutModel];

  function editChain(data: Partial<NodeDataMap["edit"]> = {}) {
    y = 0;
    const nodes = [node("p", "product", { productId: "P1" }), node("t", "template", { templateId: "scene" }), node("g1", "generate", { ratio: "3:4" }), node("e", "edit", data)];
    const edges = [edge("p", "g1", "product"), edge("t", "g1", "template"), edge("g1", "e", "image")];
    return { nodes, edges };
  }

  it("原图只能连一张；按操作挑能做的模型；不需要提示词的操作忽略提示词", () => {
    expect(isMultiInput("image", "edit")).toBe(false);
    const { nodes, edges } = editChain({ op: "upscale", prompt: "随便写的", scale: 3 });
    const inp = resolveInputs("e", nodes, edges, lk([], models), new Set(["g1"]));
    expect(inp.tool).toBe("edit");
    expect(inp.model?.id).toBe("edit");
    expect(inp.text).toBe("");
    expect(inp.refs).toEqual([{ node: "g1" }]);
    expect(inp.problems).toEqual([]);

    const cut = resolveInputs("e", nodes.map((n) => (n.id === "e" ? node("e", "edit", { op: "cutout" }) : n)), edges, lk([], models), new Set(["g1"]));
    expect(cut.model?.id).toBe("cutout");
    expect(cut.cost).toBe(0);
  });

  it("单张输出的操作按 1 张计费；扩图按张数", () => {
    const up = editChain({ op: "upscale", count: 4 });
    expect(resolveInputs("e", up.nodes, up.edges, lk([], models), new Set(["g1"]))).toMatchObject({ count: 1, cost: 8 });
    const out = editChain({ op: "outpaint", count: 2 });
    expect(resolveInputs("e", out.nodes, out.edges, lk([], models), new Set(["g1"]))).toMatchObject({ count: 2, cost: 16 });
  });

  it("缺原图、指令改图没写提示词、没有模型时报问题", () => {
    y = 0;
    const lone = [node("e", "edit", { op: "instruct" })];
    expect(resolveInputs("e", lone, [], lk([], models)).problems).toEqual(["连一张要编辑的图", "写上要怎么改"]);
    const { nodes, edges } = editChain({ op: "cutout" });
    expect(resolveInputs("e", nodes, edges, lk([], [imageModel]), new Set(["g1"])).problems).toContain("没有支持「抠图」的模型");
  });

  it("签名带操作参数、不带比例；上游出图后才有签名", () => {
    const { nodes, edges } = editChain({ op: "upscale", scale: 2 });
    expect(resolveInputs("e", nodes, edges, lk([], models), new Set(["g1"])).sig).toBeNull();
    const g1 = nodes.find((n) => n.id === "g1")!;
    (g1.data as { taskIds: string[] }).taskIds = ["t1"];
    const tasks = [done("t1", null)];
    const a = resolveInputs("e", nodes, edges, lk(tasks, models)).sig;
    expect(a).toBe(
      taskSignature({ tool: "edit", providerId: "mock", modelId: "edit", ratio: "", count: 1, text: "", refIds: ["t1-r0"], extra: "upscale:2" }),
    );
    const scaled = nodes.map((n) => (n.id === "e" ? node("e", "edit", { op: "upscale", scale: 4 }) : n));
    expect(resolveInputs("e", scaled, edges, lk(tasks, models)).sig).not.toBe(a);
  });

  it("编辑节点的输出可以接给下游生成节点，计划里排在它后面", () => {
    const { nodes, edges } = editChain({ op: "remove_text" });
    nodes.push(node("g2", "generate", { prompt: "换成夜景" }));
    edges.push(edge("e", "g2", "image"));
    expect(generateOrder(nodes, edges)).toEqual(["g1", "e", "g2"]);
    expect(planRun(nodes, edges, lk([], models), "all").run).toEqual(["g1", "e", "g2"]);
    expect(resolveInputs("g2", nodes, edges, lk([], models), new Set(["g1", "e"])).refs).toEqual([{ node: "e" }]);
  });

  it("nodeRatio：跟着上游走，扩图按扩出的边换算", () => {
    const up = editChain({ op: "upscale" });
    expect(nodeRatio("e", up.nodes, up.edges)).toBe("3:4");
    const wide = editChain({ op: "outpaint", expand: { top: 0, bottom: 0, left: 0.5, right: 0.5 } });
    // 3:4 左右各扩 50% → 6:4，最接近 16:9
    expect(nodeRatio("e", wide.nodes, wide.edges)).toBe("16:9");
  });
});

describe("taskSignature", () => {
  it("同一商品换图、改卖点或同一模板改提示词后，原结果过期", () => {
    const { nodes, edges } = chain();
    const lookup = lk();
    const product = { name: "杯子", sellingPoints: ["保温"], imageUrl: "a.png", originalUrl: "a.png" };
    lookup.products = new Map([["P1", product]]);
    lookup.templates.set("scene", { tool: "scene", prompt: "海边" });
    lookup.tasks.set("T1", done("T1", resolveInputs("g1", nodes, edges, lookup).sig));
    (nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"]).taskIds = ["T1"];
    expect(nodeState("g1", nodes, edges, lookup)).toBe("fresh");
    product.imageUrl = "b.png";
    expect(nodeState("g1", nodes, edges, lookup)).toBe("stale");
    product.imageUrl = "a.png";
    product.sellingPoints = ["轻巧"];
    expect(nodeState("g1", nodes, edges, lookup)).toBe("stale");
    product.sellingPoints = ["保温"];
    lookup.templates.set("scene", { tool: "scene", prompt: "雪山" });
    expect(planRun(nodes, edges, lookup, "changed").run).toEqual(["g1", "g2", "v1"]);
  });

  const base = { tool: "scene", providerId: "mock", modelId: "img", ratio: "1:1", count: 2, productId: "P", templateId: "T", text: "", refIds: ["a"] };

  it("相同输入相同签名，任何字段变化签名都变", () => {
    expect(taskSignature(base)).toBe(taskSignature({ ...base }));
    for (const change of [{ ratio: "3:4" }, { count: 3 }, { text: "x" }, { refIds: ["b"] }, { productId: null }, { extra: "5s" }]) {
      expect(taskSignature({ ...base, ...change })).not.toBe(taskSignature(base));
    }
  });

  it("productId 为 null 和 undefined 等价", () => {
    expect(taskSignature({ ...base, productId: null })).toBe(taskSignature({ ...base, productId: undefined }));
  });
});

describe("运行计划", () => {
  it("generateOrder：上游在前", () => {
    const { nodes, edges } = chain();
    const order = generateOrder(nodes, edges);
    expect(order.indexOf("g1")).toBeLessThan(order.indexOf("g2"));
    expect(order.indexOf("g1")).toBeLessThan(order.indexOf("v1"));
    expect(downstreamGenerates("g1", nodes, edges).sort()).toEqual(["g2", "v1"]);
  });

  it("nodeState：fresh / stale / active / empty；翻到历史运行时算 fresh", () => {
    const { nodes, edges } = chain();
    expect(nodeState("g1", nodes, edges, lk())).toBe("empty");
    const tasks = withFreshG1(nodes, edges);
    expect(nodeState("g1", nodes, edges, lk(tasks))).toBe("fresh");

    const g1 = nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"];
    g1.ratio = "3:4";
    expect(nodeState("g1", nodes, edges, lk(tasks))).toBe("stale");

    g1.taskIds = ["T1", "T2"];
    expect(nodeState("g1", nodes, edges, lk([...tasks, { id: "T2", status: "queued", results: [] }]))).toBe("active");
    g1.cursor = 0;
    expect(nodeState("g1", nodes, edges, lk([...tasks, done("T2", "other")]))).toBe("fresh");
  });

  it("all：全部跑，下游在同一批里等上游", () => {
    const { nodes, edges } = chain();
    expect(planRun(nodes, edges, lk(), "all")).toEqual({ run: ["g1", "g2", "v1"], skipped: [] });
  });

  it("changed：只跑过期的节点和它们的下游", () => {
    const { nodes, edges } = chain();
    const tasks = withFreshG1(nodes, edges);
    // g1 是最新的，g2 / v1 还没跑过
    expect(planRun(nodes, edges, lk(tasks), "changed")).toEqual({ run: ["g2", "v1"], skipped: [] });
    // g1 输入变了：三个都要跑
    (nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"]).count = 1;
    expect(planRun(nodes, edges, lk(tasks), "changed").run).toEqual(["g1", "g2", "v1"]);
  });

  it("changed：缺输入的节点跳过，依赖它的下游也跳过", () => {
    const { nodes, edges } = chain();
    // 断开 g1 的模板和商品：g1 变成没有提示词的自由生成
    const cut = edges.filter((e) => e.target !== "g1");
    expect(planRun(nodes, cut, lk(), "changed")).toEqual({ run: [], skipped: ["g1", "g2", "v1"] });
  });

  it("changed：上游有旧结果但这次被跳过，下游也跳过（不拿过期的图继续跑）", () => {
    const { nodes, edges } = chain();
    const tasks = withFreshG1(nodes, edges);
    const cut = edges.filter((e) => e.target !== "g1");
    expect(planRun(nodes, cut, lk(tasks), "changed")).toEqual({ run: [], skipped: ["g1", "g2", "v1"] });
  });

  it("nodes：点名的节点一定跑；上游没图时带上上游", () => {
    const { nodes, edges } = chain();
    expect(planRun(nodes, edges, lk(), "nodes", ["g2"]).run).toEqual(["g1", "g2"]);
    const tasks = withFreshG1(nodes, edges);
    expect(planRun(nodes, edges, lk(tasks), "nodes", ["g2"]).run).toEqual(["g2"]);
    expect(planRun(nodes, edges, lk(), "nodes", ["nope"]).run).toEqual([]);
  });
});

describe("输出", () => {
  it("outputOf：只有成功的运行有输出", () => {
    const data = { ...defaultData("generate"), taskIds: ["A"] };
    expect(outputOf(data, new Map([["A", { id: "A", status: "running", results: [] }]]))).toBeUndefined();
    expect(outputOf(data, new Map([["A", done("A", null)]]))?.id).toBe("A-r0");
  });

  it("exportInputs：上游当前运行的全部结果 + 作品库里的图，去重", () => {
    y = 0;
    const nodes = [
      node("g", "generate", { taskIds: ["A"] }),
      node("i", "image", { ref: { kind: "result", id: "A-r1" } }),
      node("u", "image", { ref: { kind: "upload", id: "U" } }),
      node("e", "export"),
    ];
    const edges = [edge("g", "e", "image"), edge("i", "e", "image"), edge("u", "e", "image")];
    expect(exportInputs("e", nodes, edges, new Map([["A", done("A", null)]]))).toEqual(["A-r0", "A-r1"]);
  });
});
