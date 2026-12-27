import { z } from "zod";
import { NextResponse } from "next/server";
import { route } from "@/lib/http";
import { apiUser } from "@/lib/session";
import { loadEditHistory } from "@/lib/edit-views";

/** 一张图的编辑记录（团队内可见，和作品库一致）：?result=结果 id */
export const GET = route(async (req: Request) => {
  const user=await apiUser();
  const id = z.uuid("id 无效").parse(new URL(req.url).searchParams.get("result"));
  return NextResponse.json(await loadEditHistory(id,user.id));
});
