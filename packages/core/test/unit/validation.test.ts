import { providerProtocol } from "@feiai/db";
import { describe, expect, it } from "vitest";
import { NODE_KINDS, defaultData } from "../../src/canvas/graph";
import { MAX_LAYERS, defaultLayoutDoc, newImageLayer, newShapeLayer, newTextLayer } from "../../src/layout";
import { PROTOCOLS } from "../../src/providers/protocols";
import { PROTOCOL_IDS } from "../../src/providers/types";
import {
  adjustCreditsSchema,
  canvasGraphSchema,
  createChannelSchema,
  createMemberSchema,
  createProductSchema,
  createTaskSchema,
  exportAssetsSchema,
  exportOptionsSchema,
  layoutDocSchema,
  updateCanvasSchema,
  updateLayoutSchema,
} from "../../src/validation";

const ID = "6f1c2b9e-8a7d-4e3f-9b2a-1c0d9e8f7a6b";
const firstError = (r: { success: boolean; error?: { issues: { message: string }[] } }) => r.error?.issues[0]?.message;

describe("协议列表一致", () => {
  it("校验、协议实现、数据库枚举三处的协议相同", () => {
    expect([...PROTOCOL_IDS].sort()).toEqual([...providerProtocol.enumValues].sort());
    expect(Object.keys(PROTOCOLS).sort()).toEqual([...PROTOCOL_IDS].sort());
  });

  it("每种协议都能新建渠道（含百炼）", () => {
    for (const protocol of PROTOCOL_IDS) {
      expect(createChannelSchema.safeParse({ name: "渠道", protocol, baseUrl: "https://x.com" }).success).toBe(true);
    }
    expect(firstError(createChannelSchema.safeParse({ name: "渠道", protocol: "nope", baseUrl: "https://x.com" }))).toBe("未知的协议");
    expect(firstError(createChannelSchema.safeParse({ name: "渠道", protocol: "ark", baseUrl: "ftp://x.com" }))).toMatch(/http/);
  });
});

describe("任务和商品", () => {
  it("createTask：张数 1~4，比例只能是四种", () => {
    const ok = { tool: "scene", providerId: "mock", modelId: "m", aspectRatio: "1:1", count: 4 };
    expect(createTaskSchema.safeParse(ok).success).toBe(true);
    expect(createTaskSchema.safeParse({ ...ok, count: 5 }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...ok, aspectRatio: "2:1" }).success).toBe(false);
    expect(createTaskSchema.safeParse({ ...ok, productId: "not-a-uuid" }).success).toBe(false);
  });

  it("createProduct：SKU 只允许字母数字和 -_，卖点去空白、默认空数组", () => {
    expect(createProductSchema.parse({ sku: " A-1_b ", name: " 杯子 " })).toEqual({ sku: "A-1_b", name: "杯子", sellingPoints: [] });
    expect(firstError(createProductSchema.safeParse({ sku: "a/b", name: "x" }))).toBe("SKU 只能包含字母、数字、- 和 _");
    expect(createProductSchema.safeParse({ sku: "a", name: "x", sellingPoints: Array(9).fill("点") }).success).toBe(false);
  });
});

describe("成员和额度", () => {
  it("createMember 默认普通成员、0 额度", () => {
    expect(createMemberSchema.parse({ email: "a@b.co", name: "小王" })).toMatchObject({ role: "member", initialCredits: 0 });
    expect(firstError(createMemberSchema.safeParse({ email: "nope", name: "x" }))).toBe("邮箱格式不对");
  });

  it("调整额度不能为 0，必须是整数", () => {
    expect(firstError(adjustCreditsSchema.safeParse({ delta: 0 }))).toBe("调整数量不能为 0");
    expect(adjustCreditsSchema.safeParse({ delta: 1.5 }).success).toBe(false);
    expect(adjustCreditsSchema.safeParse({ delta: -100 }).success).toBe(true);
  });
});

describe("导出", () => {
  it("尺寸去重，默认 contain；未知尺寸报错", () => {
    expect(exportOptionsSchema.parse({ presets: ["original", "original", "xhs-3x4"] })).toEqual({ presets: ["original", "xhs-3x4"], fit: "contain" });
    expect(firstError(exportOptionsSchema.safeParse({ presets: ["huge"] }))).toBe("未知的导出尺寸");
    expect(firstError(exportOptionsSchema.safeParse({ presets: [] }))).toBe("请至少选择一个导出尺寸");
  });

  it("一次最多导出 500 张", () => {
    const ids = Array(501).fill(ID);
    expect(firstError(exportAssetsSchema.safeParse({ presets: ["original"], resultIds: ids }))).toBe("一次最多导出 500 张");
  });
});

describe("画布", () => {
  const graph = () => ({
    nodes: NODE_KINDS.map((type, i) => ({ id: `n${i}`, type, position: { x: i, y: i }, data: defaultData(type) })),
    edges: [{ id: "e", source: "n0", target: "n4", sourceHandle: "product", targetHandle: "product" }],
  });

  it("每种节点的默认数据都能通过校验", () => {
    const r = canvasGraphSchema.safeParse(graph());
    expect(r.error?.issues).toBeUndefined();
  });

  it("未知节点、非法端口、坐标不是有限数都会被拒绝", () => {
    const g = graph();
    expect(firstError(canvasGraphSchema.safeParse({ ...g, nodes: [{ id: "x", type: "evil", position: { x: 0, y: 0 }, data: {} }] }))).toBe("未知的节点类型");
    expect(canvasGraphSchema.safeParse({ ...g, edges: [{ ...g.edges[0], targetHandle: "script" }] }).success).toBe(false);
    expect(canvasGraphSchema.safeParse({ ...g, nodes: [{ ...g.nodes[0], position: { x: Infinity, y: 0 } }] }).success).toBe(false);
  });

  it("更新画布至少要改一样", () => {
    expect(firstError(updateCanvasSchema.safeParse({}))).toBe("没有要更新的内容");
  });
});

describe("排版", () => {
  it("新建排版的默认内容和各种新图层都能通过校验", () => {
    const doc = defaultLayoutDoc(1080, 1440);
    doc.layers.push(newTextLayer(), newImageLayer({ source: { kind: "cutout" } }), newShapeLayer({ shape: "ellipse" }));
    const r = layoutDocSchema.safeParse(doc);
    expect(r.error?.issues).toBeUndefined();
  });

  it("颜色必须是 #RRGGBB，图层 id 只能是安全字符（防止注入 SVG）", () => {
    const doc = defaultLayoutDoc();
    const bad = structuredClone(doc);
    (bad.layers[1] as { color: string }).color = "red";
    expect(firstError(layoutDocSchema.safeParse(bad))).toBe("颜色格式不对");
    const badId = structuredClone(doc);
    badId.layers[0]!.id = '"><script>';
    expect(layoutDocSchema.safeParse(badId).success).toBe(false);
  });

  it("图层 id 不能重复，图层数量和边长有上限", () => {
    const doc = defaultLayoutDoc();
    const dup = { ...doc, layers: [doc.layers[0]!, doc.layers[0]!] };
    expect(firstError(layoutDocSchema.safeParse(dup))).toBe("图层 id 重复");
    const many = { ...doc, layers: Array.from({ length: MAX_LAYERS + 1 }, (_, i) => ({ ...doc.layers[0]!, id: `l${i}` })) };
    expect(firstError(layoutDocSchema.safeParse(many))).toBe(`图层最多 ${MAX_LAYERS} 个`);
    expect(layoutDocSchema.safeParse({ ...doc, width: 100 }).success).toBe(false);
  });

  it("未知字体被拒绝", () => {
    const doc = defaultLayoutDoc();
    (doc.layers[1] as { font: string }).font = "comic-sans";
    expect(firstError(layoutDocSchema.safeParse(doc))).toBe("未知的字体");
  });

  it("更新排版至少要改一样", () => {
    expect(firstError(updateLayoutSchema.safeParse({}))).toBe("没有要更新的内容");
  });
});
