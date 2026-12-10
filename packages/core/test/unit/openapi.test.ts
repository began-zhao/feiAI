import { describe, expect, it } from "vitest";
import { buildOpenApi } from "../../src/api/openapi";
import { createBatchSchema, createEditSchema, createTaskSchema, createWorkflowBatchSchema } from "../../src/validation";

const doc = buildOpenApi("https://feiai.example.com/") as Record<string, any>;

function refs(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => refs(n, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k === "$ref" && typeof v === "string") out.push(v);
      else refs(v, out);
    }
  }
  return out;
}

const ops = Object.entries<Record<string, any>>(doc.paths).flatMap(([path, item]) =>
  Object.entries<Record<string, any>>(item).map(([method, op]) => ({ path, method, op })),
);

describe("OpenAPI 文档", () => {
  it("基本结构：3.1、服务器地址、Bearer 认证", () => {
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers).toEqual([{ url: "https://feiai.example.com/api/v1" }]);
    expect(doc.components.securitySchemes.bearer).toMatchObject({ type: "http", scheme: "bearer" });
    expect(buildOpenApi().servers).toEqual([{ url: "/api/v1" }]);
  });

  it("所有 $ref 都能解析", () => {
    const names = new Set(Object.keys(doc.components.schemas));
    for (const r of refs(doc)) expect(names.has(r.replace("#/components/schemas/", "")), r).toBe(true);
  });

  it("每个接口都有唯一的 operationId、标签、摘要和成功响应；路径参数都有声明", () => {
    const ids = ops.map((o) => o.op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const tags = new Set(doc.tags.map((t: { name: string }) => t.name));
    for (const { path, op } of ops) {
      expect(op.summary, path).toBeTruthy();
      expect(tags.has(op.tags?.[0]), path).toBe(true);
      expect(Object.keys(op.responses).some((c) => c.startsWith("2")), path).toBe(true);
      for (const [, name] of path.matchAll(/\{(\w+)\}/g)) {
        expect(op.parameters?.some((p: any) => p.in === "path" && p.name === name), `${path} 缺少路径参数 ${name}`).toBe(true);
      }
    }
  });

  it("请求示例能通过接口实际用的校验", () => {
    const example = (id: string) => ops.find((o) => o.op.operationId === id)!.op.requestBody.content["application/json"].example;
    expect(createTaskSchema.safeParse(example("createTask")).success).toBe(true);
    expect(createEditSchema.safeParse(example("createEdit")).success).toBe(true);
    expect(createBatchSchema.safeParse(example("createBatch")).success).toBe(true);
  });

  it("请求体 schema 由 zod 生成：必填字段和校验一致，并带上中文说明", () => {
    const task = doc.components.schemas.CreateTask;
    expect(task.required).toEqual(expect.arrayContaining(["tool", "providerId", "modelId", "aspectRatio", "count"]));
    expect(task.properties.tool.enum).toEqual(["scene", "white_bg", "free", "video"]);
    expect(task.properties.tool.description).toMatch(/场景图/);
    expect(task.properties.firstFrame.properties.kind.description).toBeTruthy();
    expect(task.$schema).toBeUndefined();
    expect(JSON.stringify(doc)).not.toContain('"pattern":"^([0-9a-fA-F]{8}');

    const edit = doc.components.schemas.CreateEdit;
    expect(edit.properties.mask.description).toMatch(/base64/);
    expect(edit.required).not.toContain("count"); // 有默认值，选填

    const wf = doc.components.schemas.CreateWorkflowBatch;
    expect(wf.properties.kind.const).toBe("workflow");
    expect(createWorkflowBatchSchema.safeParse({ kind: "workflow", name: "x", workflowId: crypto.randomUUID(), productIds: [crypto.randomUUID()] }).success).toBe(true);
  });
});
