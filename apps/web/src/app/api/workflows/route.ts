import { listWorkflows } from "@feiai/core";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { toWorkflowView } from "@/lib/views";

export const GET = route(async () => {
  const user = await apiUser();
  const workflows = await listWorkflows(user.id);
  return NextResponse.json({
    workflows: workflows.map(toWorkflowView),
    isAdmin: user.role === "admin",
  });
});
