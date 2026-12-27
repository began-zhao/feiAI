import { runCanvas, runCanvasSchema } from "@feiai/core";
import type { GraphEdge, GraphNode } from "@feiai/core/canvas-graph";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toTaskView } from "@/lib/views";

type Ctx = { params: Promise<{ id: string }> };
const MAX_BYTES = 1024 * 1024;

/**
 * 运行画布。浏览器把当前的图一起发过来（可能还没自动保存），服务端按图编译成任务一次提交；
 * 返回每个节点的新任务，浏览器把它们记到节点的运行历史里。
 */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const text = await req.text();
  if (text.length > MAX_BYTES) throw new HttpError(413, "画布内容太大，请拆分成多个画布");
  const body = runCanvasSchema.parse(JSON.parse(text));
  const graph = body.graph as { nodes: GraphNode[]; edges: GraphEdge[] };
  const result = await runCanvas(user.id, id, graph, body.mode, body.nodeIds, body.expected);
  return NextResponse.json({ runs: result.runs, skipped: result.skipped, tasks: result.tasks.map(toTaskView) }, { status: 201 });
});
