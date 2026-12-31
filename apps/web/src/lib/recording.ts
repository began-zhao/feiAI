import { nearestRatio } from "@feiai/core/edit-ops";
import { AppError } from "@feiai/core/task-spec";
import type { TaskInput } from "@feiai/db";
import { z } from "zod";

const metadata = z
  .object({
    source: z.uuid().optional(),
    sources:z.array(z.uuid()).max(300).optional(),
    operation: z.enum(["片段截取", "画面裁切", "视频静音", "提取原声","成片合成","音频导入"]),
    from: z.number().min(0),
    to: z.number().positive(),
  })
  .refine(m=>m.operation==="成片合成"? !m.source&&m.from===0&&!!m.sources?.length : !m.sources&&(m.operation==="音频导入"? !m.source&&m.from===0 : !!m.source),"素材来源无效")
  .refine((m) => m.to > m.from && m.to - m.from <= 120, "录制范围应在 120 秒内");

export async function recording(form: FormData) {
  const raw = form.get("body");
  const body = metadata.parse(JSON.parse(String(raw)));
  const file = form.get("file");
  const audio = body.operation === "提取原声" || body.operation==="音频导入";
  const mime = audio ? "audio/webm" : "video/webm";
  if (!(file instanceof Blob) || file.type !== mime || file.size > 60 * 1024 * 1024 || !file.size)
    throw new AppError("invalid", "请选择 60 MB 内的 WebM 文件");
  const bytes = await file.arrayBuffer();
  const result = await inspectRecording(bytes, body);
  return { body, result, bytes, ext: audio ? "weba" : "webm" };
}

export async function inspectRecording(bytes: ArrayBuffer, body: Omit<z.infer<typeof metadata>, "source">) {
  const { Input, BufferSource, WEBM } = await import("mediabunny");
  const audio = body.operation === "提取原声" || body.operation==="音频导入";
  const mime = audio ? "audio/webm" : "video/webm";
  const input = new Input({ source: new BufferSource(bytes), formats: [WEBM] });
  try {
    const v = await input.getPrimaryVideoTrack();
    const a = await input.getPrimaryAudioTrack();
    if (audio ? v || !a : !v || (body.operation === "视频静音" && a)) throw Error();
    const width = v ? await v.getDisplayWidth() : null;
    const height = v ? await v.getDisplayHeight() : null;
    const duration = await input.computeDuration();
    if (!(duration > 0 && duration <= 122) || Math.abs(duration - (body.to - body.from)) > 2 || (width ?? 0) > 8192 || (height ?? 0) > 8192)
      throw Error();
    // 导入时 Opus 末包可能补齐约一帧，循环选区应以编码前的音频长度为准。
    const end = body.operation === "音频导入" && duration >= body.to && duration - body.to <= 0.03 ? body.to : duration;
    return { type: audio ? ("audio" as const) : ("video" as const), width, height, mime, durationMs: Math.round(end * 1000) };
  } catch {
    throw new AppError("invalid", "无法识别媒体轨道或时长，请重新处理");
  } finally {
    input.dispose();
  }
}

export function compositionProduct(inputs: Pick<TaskInput,"productId">[]) {
  const ids=new Set(inputs.flatMap(x=>x.productId?[x.productId]:[]));
  return ids.size===1?[...ids][0]:undefined;
}

export function recordingSpec(
  { source,sources, ...edit }: z.infer<typeof metadata>,
  original: TaskInput|undefined,
  durationMs: number | null,
  size: { width: number | null; height: number | null },
) {
  if (durationMs && edit.to > durationMs / 1000 + 0.5) throw new AppError("invalid", "截取范围超出原片");
  const input: TaskInput = {
    prompt: edit.operation,
    userPrompt: edit.operation,
    productId: original?.productId,
    ...(edit.operation==="成片合成"?{composition:{sources:sources??[]}}:{}),
    count: 1,
    aspectRatio: size.width && size.height ? nearestRatio(size.width, size.height) : original?.aspectRatio??"9:16",
    mediaEdit: edit,
  };
  return { tool: "video" as const, provider: "local", model: edit.operation, input, cost: 0, sourceResultId: source };
}
