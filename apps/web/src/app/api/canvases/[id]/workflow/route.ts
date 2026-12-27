import { publishWorkflow, publishWorkflowSchema } from "@feiai/core";
import type { GraphEdge, GraphNode } from "@feiai/core/canvas-graph";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };
const MAX_BYTES = 1024 * 1024;

/** 把画布发布为工作流；这个画布已经发布过时覆盖更新，版本号加一。 */
export const POST = route(async (req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const text = await req.text();
  if (text.length > MAX_BYTES) throw new HttpError(413, "画布内容太大，请拆分成多个画布");
  const body = publishWorkflowSchema.parse(JSON.parse(text));
  const wf = await publishWorkflow(user.id, id, {
    groupId: body.groupId,
    name: body.name,
    description: body.description,
    graph: body.graph as { nodes: GraphNode[]; edges: GraphEdge[] },
    form: body.form,
  });
  return NextResponse.json({ id: wf.id, version: wf.version }, { status: 201 });
});
