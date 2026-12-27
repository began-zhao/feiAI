import { MAX_MASK_BYTES, createEditSchema, createEditTask } from "@feiai/core";
import { NextResponse } from "next/server";
import { z } from "zod";
import { V1Error, v1 } from "@/lib/api-v1";
import { toV1Task } from "@/lib/v1-views";

/** JSON 方式提交时，蒙版是 base64 编码的 PNG（可以带 data:image/png;base64, 前缀）。 */
const jsonBody = createEditSchema.safeExtend({ mask: z.string().max(Math.ceil((MAX_MASK_BYTES * 4) / 3) + 64, "蒙版文件太大").optional() });

function decodeMask(b64: string): Buffer {
  const data = Buffer.from(b64.replace(/^data:image\/png;base64,/, ""), "base64");
  if (data.length === 0) throw new V1Error(400, "invalid_request", "mask 不是合法的 base64");
  return data;
}

/**
 * 提交一次图片编辑。两种写法：
 * - application/json：参数和 mask（base64 PNG）一起放在 JSON 里；
 * - multipart/form-data：body 字段是参数 JSON，mask 字段是蒙版 PNG 文件。
 * 消除、局部重绘需要蒙版：和原图一样大，白色是要改的区域。
 */
export const POST = v1(async ({ user, tokenId, req, origin }) => {
  const type = req.headers.get("content-type") ?? "";
  let body: z.infer<typeof createEditSchema>;
  let mask: Buffer | undefined;
  if (type.includes("multipart/form-data")) {
    const form = await req.formData();
    const raw = form.get("body");
    if (typeof raw !== "string") throw new V1Error(400, "invalid_request", "缺少 body 字段（参数 JSON）");
    body = createEditSchema.parse(JSON.parse(raw));
    const file = form.get("mask");
    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_MASK_BYTES) throw new V1Error(400, "invalid_request", "蒙版文件太大");
      mask = Buffer.from(await file.arrayBuffer());
    }
  } else if (type.includes("application/json")) {
    const { mask: m, ...rest } = jsonBody.parse(await req.json());
    body = rest;
    mask = m ? decodeMask(m) : undefined;
  } else {
    throw new V1Error(415, "invalid_request", "请用 application/json 或 multipart/form-data 提交");
  }
  const task = await createEditTask(user.id, body, mask, { apiTokenId: tokenId });
  return NextResponse.json({ task: toV1Task({ ...task, results: [] }, origin) }, { status: 201 });
});
