import { describe, expect, it } from "vitest";
import { resolveInputs, defaultData, type GraphEdge, type GraphNode, type Lookups, type ModelLike, type NodeDataMap, type NodeKind } from "../../src/canvas/graph";
import {
  MAX_OUTPUTS,
  SAMPLE_PRODUCT,
  checkForm,
  cleanValues,
  defaultOutputs,
  exposableFields,
  fieldDefault,
  graphKey,
  initialForm,
  instantiate,
  planWorkflow,
  stripRuns,
  suggestFieldLabel,
  suggestOutputLabel,
  workflowScope,
  type WorkflowForm,
} from "../../src/canvas/workflow";

let y = 0;
function node<K extends NodeKind>(id: string, type: K, data: Partial<NodeDataMap[K]> = {}): GraphNode {
  return { id, type, position: { x: 0, y: (y += 100) }, data: { ...defaultData(type), ...data } } as GraphNode;
}
const edge = (source: string, target: string, port: string): GraphEdge => ({ id: `${source}-${target}-${port}`, source, target, sourceHandle: port, targetHandle: port });

const models: ModelLike[] = [
  { providerId: "mock", id: "img", tools: ["scene", "white_bg", "free"], creditsPerImage: 8, supportsReference: true },
  { providerId: "mock", id: "vid", tools: ["video"], creditsPerImage: 2, supportsReference: true },
];
const lk: Lookups = {
  templates: new Map([
    ["scene", { tool: "scene" }],
    ["night", { tool: "scene" }],
    ["push", { tool: "video" }],
  ]),
  models,
  tasks: new Map(),
};

/** 商品 + 模板 → 场景图（g1）→ 视频（v1）→ 导出；另有一个提示词节点连到 g1。 */
function graph() {
  y = 0;
  const nodes = [
    node("p", "product", { productId: "draft" }),
    node("t", "template", { templateId: "scene" }),
    node("txt", "prompt", { text: "木纹桌面" }),
    node("g1", "generate", { count: 2, taskIds: ["old"], selected: "r", cursor: 0 }),
    node("tv", "template", { templateId: "push" }),
    node("v1", "video", { taskIds: ["old2"] }),
    node("e", "export"),
  ];
  const edges = [
    edge("p", "g1", "product"),
    edge("t", "g1", "template"),
    edge("txt", "g1", "text"),
    edge("g1", "v1", "image"),
    edge("tv", "v1", "template"),
    edge("p", "v1", "product"),
    edge("g1", "e", "image"),
    edge("v1", "e", "video"),
  ];
  return { nodes, edges };
}

const form = (over: Partial<WorkflowForm> = {}): WorkflowForm => ({
  outputs: [
    { node: "g1", label: "场景图" },
    { node: "v1", label: "推近视频" },
  ],
  fields: [],
  ...over,
});

describe("商品引用", () => {
  function resolve(purpose: GraphEdge["purpose"], productId: string, label?: string) {
    const g = graph();
    const ref = { kind: "upload" as const, id: "original", url: "/original" };
    g.nodes.push({ ...node("ref", "image", { ref }), label });
    g.edges.push({ ...edge("ref", "g1", "image"), purpose });
    const instance = instantiate(g, form(), productId, {});
    return resolveInputs("g1", instance.nodes, instance.edges, {
      ...lk, references: new Map([["next", [{ angle: "正面", id: "new" }]]]),
    });
  }
  it("旧版角度引用按目标商品重新匹配，缺失时不能回退到上传图", () => {
    expect(resolve("商品主体", "next", "正面参考图").refs).toEqual([{ reference: true, id: "new" }]);
    expect(resolve("商品主体", "next", "侧面参考图").problems.join()).toContain("侧面参考图");
  });
  it("手动主体只在原商品保留，固定参考不随商品替换", () => {
    expect(resolve("商品主体", "draft").refs[0]).toMatchObject({ id: "original" });
    expect(resolve("商品主体", "next").problems.join()).toContain("重新选择商品主体图");
    for (const purpose of ["风格", "构图", "场景"] as const)
      expect(resolve(purpose, "next").refs[0]).toMatchObject({ id: "original" });
  });
});

describe("结构", () => {
  it("stripRuns 去掉运行记录，保留参数", () => {
    const g1 = stripRuns(graph().nodes).find((n) => n.id === "g1")!.data as NodeDataMap["generate"];
    expect(g1).toMatchObject({ taskIds: [], count: 2 });
    expect(g1.cursor).toBeUndefined();
    expect(g1.selected).toBeUndefined();
  });

  it("默认输出：连到导出节点的生成节点；没有导出节点时取末端节点", () => {
    const g = graph();
    expect(defaultOutputs(g)).toEqual(["g1", "v1"]);
    expect(defaultOutputs({ nodes: g.nodes, edges: g.edges.filter((e) => e.target !== "e") })).toEqual(["v1"]);
  });

  it("可开放的参数：模板、提示词在前，视频节点不开放张数", () => {
    const fields = exposableFields(graph());
    expect(fields[0]).toEqual({ node: "t", key: "templateId" });
    expect(fields.some((f) => f.node === "v1" && f.key === "count")).toBe(false);
    expect(fields.some((f) => f.node === "v1" && f.key === "duration")).toBe(true);
    expect(fields.some((f) => f.node === "g1" && f.key === "duration")).toBe(false);
  });

  it("checkForm 能发布", () => {
    expect(checkForm(graph(), form())).toEqual([]);
  });

  it.each(["audio", "movie"] as const)("发布时拦截 %s 草稿，其他分组仍可独立发布", (kind) => {
    const g = graph();
    g.nodes = g.nodes.map((n) => ({ ...n, groupId: "visual" }));
    g.nodes.push(node("draft", kind));
    expect(planWorkflow(g, form(), {}, lk).problems[0]?.message).toContain("暂不支持音频和成片节点");
    expect(checkForm(workflowScope(g, "visual"), form())).toEqual([]);
  });

  it("checkForm 的各种问题", () => {
    const g = graph();
    const noProduct = { nodes: g.nodes.filter((n) => n.type !== "product"), edges: g.edges };
    expect(checkForm(noProduct, form())).toContain("至少要有一个商品节点：批量时它会换成选中的每个商品");
    expect(checkForm(g, form({ outputs: [] }))).toContain("至少选一个输出：它的结果会进入审核矩阵");
    const many = Array.from({ length: MAX_OUTPUTS + 1 }, (_, i) => ({ node: "g1", label: `o${i}` }));
    expect(checkForm(g, form({ outputs: many }))).toEqual(expect.arrayContaining([`输出最多 ${MAX_OUTPUTS} 个`, "同一个节点不能重复作为输出"]));
    expect(
      checkForm(
        g,
        form({
          outputs: [
            { node: "t", label: "a" },
            { node: "g1", label: " " },
            { node: "v1", label: " " },
          ],
        }),
      ),
    ).toEqual(expect.arrayContaining(["输出必须是生成、编辑或视频节点", "每个输出都要有名称", "输出的名称不能重复"]));
    expect(
      checkForm(
        g,
        form({
          fields: [
            { node: "p", key: "templateId", label: "模板" },
            { node: "gone", key: "text", label: "x" },
            { node: "g1", key: "ratio", label: "比例" },
            { node: "g1", key: "ratio", label: "比例2" },
          ],
        }),
      ),
    ).toEqual(expect.arrayContaining(["「模板」不能用在商品节点上", "可调参数对应的节点不存在", "同一个参数不能开放两次"]));
  });
});

describe("参数", () => {
  const fields: WorkflowForm["fields"] = [
    { node: "txt", key: "text", label: "提示词" },
    { node: "t", key: "templateId", label: "场景" },
    { node: "g1", key: "ratio", label: "比例" },
    { node: "g1", key: "count", label: "张数" },
    { node: "v1", key: "duration", label: "时长" },
  ];

  it("fieldDefault 读当前图里的值", () => {
    const g = graph();
    expect(fields.map((f) => fieldDefault(g, f))).toEqual(["木纹桌面", "scene", "1:1", 2, 5]);
    expect(fieldDefault(g, { node: "gone", key: "text" })).toBeUndefined();
  });

  it("cleanValues 只保留开放的字段并校验范围", () => {
    const f = form({ fields });
    expect(cleanValues(f, { "g1.ratio": "3:4", "g1.count": 4, "v1.duration": 10, "g1.prompt": "没开放" })).toEqual({
      "g1.ratio": "3:4",
      "g1.count": 4,
      "v1.duration": 10,
    });
    expect(() => cleanValues(f, { "g1.ratio": "2:1" })).toThrow("「比例」的值不对");
    expect(() => cleanValues(f, { "g1.count": 5 })).toThrow("「张数」的值不对");
    expect(() => cleanValues(f, { "g1.count": 1.5 })).toThrow();
    expect(() => cleanValues(f, { "v1.duration": 7 })).toThrow("「时长」的值不对");
    expect(() => cleanValues(f, { "txt.text": "x".repeat(2001) })).toThrow();
    expect(() => cleanValues(f, { "t.templateId": 3 })).toThrow();
  });

  it("instantiate：换商品、套参数、去掉运行记录", () => {
    const g = instantiate(graph(), form({ fields }), "P9", { "txt.text": "大理石", "t.templateId": "night", "g1.ratio": "3:4", "v1.duration": 10 });
    const by = (id: string) => g.nodes.find((n) => n.id === id)!.data as Record<string, unknown>;
    expect(by("p")).toEqual({ productId: "P9" });
    expect(by("txt")).toEqual({ text: "大理石" });
    expect(by("t")).toEqual({ templateId: "night" });
    expect(by("g1")).toMatchObject({ ratio: "3:4", count: 2, taskIds: [] });
    expect(by("v1")).toMatchObject({ duration: 10, taskIds: [] });
  });

  it("模板参数传空字符串表示不用模板", () => {
    const g = instantiate(graph(), form({ fields }), "P", { "t.templateId": "" });
    expect(g.nodes.find((n) => n.id === "t")!.data).toEqual({ templateId: undefined });
  });
});

describe("planWorkflow", () => {
  it("每个商品的运行计划、消耗和输出", () => {
    const plan = planWorkflow(graph(), form(), {}, lk);
    expect(plan.problems).toEqual([]);
    expect(plan.run).toEqual(["g1", "v1"]);
    expect(plan).toMatchObject({ cost: 2 * 8 + 1 * 2 * 5, images: 2, videos: 1 });
    expect(plan.outputs.get("g1")).toEqual({ ratio: "1:1", count: 2, model: "mock::img", duration: undefined });
    expect(plan.outputs.get("v1")).toMatchObject({ duration: 5, model: "mock::vid" });
    expect((plan.nodes.find((n) => n.id === "p")!.data as { productId: string }).productId).toBe(SAMPLE_PRODUCT);
  });

  it("参数改变消耗", () => {
    const f = form({ fields: [{ node: "v1", key: "duration", label: "时长" }] });
    expect(planWorkflow(graph(), f, { "v1.duration": 10 }, lk).cost).toBe(16 + 20);
  });

  it("缺输入的节点和它的下游作为问题返回，带上节点名", () => {
    const g = graph();
    g.edges = g.edges.filter((e) => !(e.target === "g1" && e.source !== "p"));
    const plan = planWorkflow(g, form(), {}, lk);
    expect(plan.run).toEqual([]);
    expect(plan.problems.map((p) => p.node)).toEqual(["g1", "v1"]);
    expect(plan.problems[0]!.message).toBe("场景图：写提示词，或者连一个模板");
    expect(plan.problems[1]!.message).toMatch(/^推近视频：/);
  });
});

describe("发布面板", () => {
  it("graphKey 不受位置和运行记录影响", () => {
    const a = graph();
    const b = graph();
    b.nodes = b.nodes.map((n) => ({ ...n, position: { x: 999, y: 1 } }));
    (b.nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"]).taskIds = ["new"];
    expect(graphKey(a)).toBe(graphKey(b));
    (b.nodes.find((n) => n.id === "g1")!.data as NodeDataMap["generate"]).ratio = "3:4";
    expect(graphKey(a)).not.toBe(graphKey(b));
  });

  const names = (id: string) => ({ scene: "北欧暖木", push: "缓慢推近" })[id];

  it("输出的默认名称：模板名 > 描述 > 节点编号", () => {
    const g = graph();
    expect(suggestOutputLabel(g, "g1", names)).toBe("北欧暖木");
    y = 0;
    const solo = { nodes: [node("g", "generate", { prompt: "大理石台面，柔光" }), node("g2", "generate")], edges: [] };
    expect(suggestOutputLabel(solo, "g", names)).toBe("大理石台面");
    expect(suggestOutputLabel(solo, "g2", names)).toMatch(/^生成 \d$/);
  });

  it("参数的默认名称：多个生成节点时带上节点名", () => {
    const g = graph();
    const f = form();
    expect(suggestFieldLabel(g, f, { node: "g1", key: "ratio" })).toBe("场景图 · 比例");
    expect(suggestFieldLabel(g, f, { node: "txt", key: "text" })).toBe("提示词");
    expect(suggestFieldLabel(g, f, { node: "t", key: "templateId" })).toBe("模板 1");
  });

  it("initialForm：沿用已发布的表单并去掉已删除的节点；新表单名称不重复", () => {
    const g = graph();
    const published = form({ outputs: [{ node: "gone", label: "x" }, { node: "v1", label: "视频" }], fields: [{ node: "gone", key: "text", label: "x" }] });
    expect(initialForm(g, published, names)).toEqual({ outputs: [{ node: "v1", label: "视频" }], fields: [] });
    y = 0;
    const twins = {
      nodes: [node("t", "template", { templateId: "scene" }), node("a", "generate"), node("b", "generate")],
      edges: [edge("t", "a", "template"), edge("t", "b", "template")],
    };
    expect(initialForm(twins, null, names).outputs.map((o) => o.label)).toEqual(["北欧暖木", "北欧暖木 2"]);
  });
});
