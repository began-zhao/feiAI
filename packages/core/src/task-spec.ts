/**
 * 任务参数校验和提示词拼装（纯函数，不访问数据库）。
 * 服务端提交任务时用它，演示站的模拟服务端也用它，保证校验、提示词和额度一致。
 */
import type { EditOp, Product, TaskEdit, TaskInput, TaskStatus, Template, ToolKind, VideoMode } from "@feiai/db";
import { EDIT_META, MAX_EXPAND, UPSCALE_FACTORS, editOutputSize, editPrompt, expandIsEmpty, nearestRatio, type Expand } from "./edit/ops";
import { buildPrompt } from "./prompt";
import type { ModelOption } from "./providers/registry";
import { taskCost } from "./shared";

export class AppError extends Error {
  constructor(
    readonly code: "insufficient_credits" | "not_found" | "invalid" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export interface TaskSpecArgs {
  tool: ToolKind;
  providerId: string;
  modelId: string;
  productId?: string;
  templateId?: string;
  userPrompt?: string;
  aspectRatio: TaskInput["aspectRatio"];
  count: number;
  seed?: number;
  /** 额外的参考图存储 key（已校验过权限），排在商品图后面。 */
  referenceKeys?: string[];
  /** 视频：时长（秒）、是否配音、生成模式（首帧 / 首尾帧 / 文生视频 / 全能参考）、尾帧 key */
  duration?: number;
  audio?: boolean;
  videoMode?: VideoMode;
  lastFrameKey?: string;
  /** 画布：首帧由连进来的节点提供（可能还没出图），这里不要求有首帧 */
  linkedFrame?: boolean;
}

/** 图生视频可选的时长（秒）和单次最多条数。 */
export const VIDEO_DURATIONS = [5, 10] as const;
export const MAX_VIDEO_COUNT = 2;

/** 画布里连到生成节点的图片：作品库里的结果，或者用户上传的图。 */
export interface ReferenceRef {
  kind: "result" | "upload";
  id: string;
}

/** 视频槽位引用：近期出图（result）、本地上传（upload）或商品库图（product）。 */
export type VideoFrameRef = ReferenceRef | { kind: "product"; id: string };

/** 商品图 + 最多 4 张连进来的参考图。 */
export const MAX_REFERENCES = 5;

export interface CreateTaskArgs extends TaskSpecArgs {
  userId: string;
}

/** 准备好、但还没入库的任务。 */
export interface TaskSpec {
  /** 画布需要提前知道 id（下游任务要引用它） */
  id?: string;
  status?: Extract<TaskStatus, "queued" | "blocked">;
  tool: ToolKind;
  provider: string;
  model: string;
  input: TaskInput;
  cost: number;
  /** 图片编辑：在哪张结果上编辑的 */
  sourceResultId?: string;
}

export interface EditSpecArgs {
  op: EditOp;
  providerId: string;
  modelId: string;
  /** 原图的存储 key。画布里原图来自还没出图的上游时为空（linkedSource） */
  sourceKey?: string;
  sourceResultId?: string;
  /** 原图是上传图 / 商品图时，它的来源 */
  origin?: TaskEdit["origin"];
  linkedSource?: boolean;
  /** 归档用：原图属于哪个商品 */
  productId?: string;
  maskKey?: string;
  expand?: Expand;
  scale?: number;
  userPrompt?: string;
  protect?: string[];
  count: number;
  width?: number;
  height?: number;
  seed?: number;
}

/** 校验图片编辑的参数，返回待入库的任务。 */
export function buildEditSpec(args: EditSpecArgs, models: ModelOption[]): TaskSpec {
  const meta = EDIT_META[args.op];
  const model = models.find((m) => m.providerId === args.providerId && m.id === args.modelId);
  if (!model) throw new AppError("invalid", "模型不可用，请检查供应商配置");
  if (!model.tools.includes("edit") || !model.editOps?.includes(args.op)) throw new AppError("invalid", `这个模型不支持「${meta.label}」`);
  if (!args.sourceKey && !args.linkedSource) throw new AppError("invalid", "请选择要编辑的图片");
  const text = args.userPrompt?.trim() ?? "";
  if (meta.prompt === "required" && !text) throw new AppError("invalid", args.op === "inpaint" ? "写上涂抹的区域要换成什么" : "写上要怎么改");
  if (meta.mask && !args.maskKey) throw new AppError("invalid", "先在图上涂抹要修改的区域");
  if (args.op === "outpaint") {
    const e = args.expand;
    if (!e || expandIsEmpty(e)) throw new AppError("invalid", "扩图至少要往一个方向扩");
    if ([e.top, e.bottom, e.left, e.right].some((v) => v < 0 || v > MAX_EXPAND)) throw new AppError("invalid", `每边最多扩出原图的 ${MAX_EXPAND * 100}%`);
  }
  if (args.op === "upscale" && !(UPSCALE_FACTORS as readonly number[]).includes(args.scale ?? 2)) throw new AppError("invalid", "放大倍数只能是 2、3、4 倍");
  if (args.count < 1 || args.count > 4) throw new AppError("invalid", "一次最多 4 张");
  const count = meta.multi ? args.count : 1;
  const size = args.width && args.height ? editOutputSize(args.op, args.width, args.height, { expand: args.expand, scale: args.scale }) : null;
  return {
    tool: "edit",
    provider: args.providerId,
    model: args.modelId,
    cost: taskCost(model, "edit", count),
    sourceResultId: args.sourceResultId,
    input: {
      prompt: editPrompt(args.op, text, args.protect) + (args.protect?.length ? "。请保留商品" + args.protect.join("、") : ""),
      userPrompt: meta.prompt === "none" ? undefined : text || undefined,
      productId: args.productId,
      aspectRatio: size ? nearestRatio(size.width, size.height) : "1:1",
      count,
      seed: args.seed,
      referenceImageKeys: args.sourceKey ? [args.sourceKey] : [],
      edit: {
        op: args.op,
        ...(meta.mask ? { maskKey: args.maskKey } : {}),
        ...(args.op === "outpaint" ? { expand: args.expand } : {}),
        ...(args.op === "upscale" ? { scale: args.scale ?? 2 } : {}),
        ...(args.origin ? { origin: args.origin } : {}),
        width: args.width,
        height: args.height,
      },
    },
  };
}

export type Lookup = { products: Map<string, Product>; templates: Map<string, Template>; models: ModelOption[] };

export function buildSpec(args: TaskSpecArgs, lookup: Lookup): TaskSpec {
  const model = lookup.models.find((m) => m.providerId === args.providerId && m.id === args.modelId);
  if (!model) throw new AppError("invalid", "模型不可用，请检查供应商配置");
  if (!model.tools.includes(args.tool)) throw new AppError("invalid", "该模型不支持这个工具");

  const product = args.productId ? lookup.products.get(args.productId) : undefined;
  if (args.productId && !product) throw new AppError("not_found", "商品不存在");
  const template = args.templateId ? lookup.templates.get(args.templateId) : undefined;
  if (args.templateId && !template) throw new AppError("not_found", "模板不存在");
  if (template && template.tool !== args.tool) throw new AppError("invalid", "模板和工具不匹配");

  const prompt = buildPrompt({ tool: args.tool, template, product, userPrompt: args.userPrompt, videoMode: args.videoMode });
  if (!prompt) throw new AppError("invalid", "请填写描述，或选择商品和模板");

  if (args.tool === "video") return buildVideoSpec(args, model, product, template, prompt);

  const productKey = product?.cutoutImageKey ?? product?.originalImageKey;
  const extra = args.referenceKeys ?? [];
  if (extra.length && !model.supportsReference) throw new AppError("invalid", "该模型不支持参考图");
  const refKeys = [...(productKey && model.supportsReference ? [productKey] : []), ...extra].slice(0, MAX_REFERENCES);
  return {
    tool: args.tool,
    provider: args.providerId,
    model: args.modelId,
    cost: taskCost(model, args.tool, args.count),
    input: {
      prompt,
      userPrompt: args.userPrompt?.trim() || undefined,
      productId: product?.id,
      templateId: template?.id,
      aspectRatio: args.aspectRatio,
      count: args.count,
      seed: args.seed,
      referenceImageKeys: refKeys,
    },
  };
}

function buildVideoSpec(args: TaskSpecArgs, model: ModelOption, product: Product | undefined, template: Template | undefined, prompt: string): TaskSpec {
  const duration = args.duration ?? 5;
  if (!(VIDEO_DURATIONS as readonly number[]).includes(duration)) throw new AppError("invalid", "视频时长只能是 5 秒或 10 秒");
  if (args.count > MAX_VIDEO_COUNT) throw new AppError("invalid", `一次最多生成 ${MAX_VIDEO_COUNT} 条视频`);
  const videoMode: VideoMode = args.videoMode ?? "first_frame";
  const productFrame = product?.originalImageKey ?? product?.cutoutImageKey;

  let referenceImageKeys: string[] = [];
  if (videoMode === "text_to_video") {
    referenceImageKeys = [];
  } else if (videoMode === "omni_ref") {
    referenceImageKeys = (args.referenceKeys?.length ? args.referenceKeys : productFrame ? [productFrame] : []).slice(0, 4);
    if (referenceImageKeys.length === 0 && !args.userPrompt?.trim() && !template && !args.linkedFrame) {
      throw new AppError("invalid", "请添加参考素材或填写画面描述");
    }
  } else if (videoMode === "first_last") {
    const first = args.referenceKeys?.[0] ?? productFrame;
    const last = args.lastFrameKey ?? args.referenceKeys?.[1];
    if (!first && !args.linkedFrame) throw new AppError("invalid", "请选择首帧图片");
    referenceImageKeys = [first, last].filter((k): k is string => Boolean(k));
  } else {
    // 默认首帧生视频：指定的图（作品库里的场景图、上传的图、商品图），否则用商品原图
    const frame = args.referenceKeys?.[0] ?? productFrame;
    if (!frame && !args.linkedFrame) throw new AppError("invalid", "请选择首帧图片");
    referenceImageKeys = frame ? [frame] : [];
  }

  return {
    tool: "video",
    provider: args.providerId,
    model: args.modelId,
    cost: taskCost(model, "video", args.count, duration),
    input: {
      prompt,
      userPrompt: args.userPrompt?.trim() || undefined,
      productId: videoMode === "text_to_video" ? undefined : product?.id,
      templateId: template?.id,
      aspectRatio: args.aspectRatio,
      count: args.count,
      seed: args.seed,
      duration,
      audio: args.audio ?? false,
      ...(args.videoMode ? { videoMode } : {}),
      referenceImageKeys,
    },
  };
}

