import { listWorkflows } from "@feiai/core";
import type { GraphEdge, GraphNode } from "@feiai/core/canvas-graph";
import { fieldDefault, fieldId } from "@feiai/core/canvas-workflow";
import { NextResponse } from "next/server";
import { v1 } from "@/lib/api-v1";

/**
 * 团队发布的工作流。批量生产时用 workflowId 引用；fields 是可以调的参数（values 的 key 是 field.id），
 * outputs 是每个商品会产出的图。
 */
export const GET = v1(async ({ user }) => {
  const list = await listWorkflows(user.id);
  return NextResponse.json({
    workflows: list.map((w) => {
      const graph = w.graph as { nodes: GraphNode[]; edges: GraphEdge[] };
      return {
      id: w.id,
      scope: w.scope,
      name: w.name,
      description: w.description,
      version: w.version,
      author: w.author,
      fields: w.form.fields.map((f) => ({ id: fieldId(f), key: f.key, label: f.label, default: fieldDefault(graph, f) ?? null })),
      outputs: w.form.outputs.map((o) => ({ node: o.node, label: o.label })),
      updatedAt: w.updatedAt.toISOString(),
      };
    }),
  });
});
