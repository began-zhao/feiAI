import type { EditOp, TaskEdit, ToolKind, VideoMode } from "@feiai/db";

export type AspectRatio = "1:1" | "3:4" | "9:16" | "16:9";
export const ASPECT_RATIOS: AspectRatio[] = ["1:1", "3:4", "9:16", "16:9"];

export interface ModelInfo {
  id: string;
  name: string;
  /** 这个模型可以用在哪些工具上。 */
  tools: ToolKind[];
  /** 每张图消耗的额度（点）；视频模型是每秒的额度。 */
  creditsPerImage: number;
  /** 是否支持传入参考图（商品图）。 */
  supportsReference: boolean;
  /** 勾选了「图片编辑」时，这个模型能做哪些编辑操作（由协议和模型名决定，见 edit/ops.ts） */
  editOps?: EditOp[];
}

export interface ReferenceImage {
  data: Buffer;
  mime: string;
}

export interface GenerateImageRequest {
  model: string;
  prompt: string;
  aspectRatio: AspectRatio;
  count: number;
  seed?: number;
  /** 一般是商品的透明底图，要求模型保持商品外观不变。视频任务只有一张：已经按比例裁好的首帧。 */
  references: ReferenceImage[];
  /** 有这个字段就是图生视频任务 */
  video?: VideoOptions;
  /** 有这个字段就是图片编辑任务；references 里只有这张原图 */
  edit?: EditRequest;
}

/**
 * 编辑请求。image 已经转正、铺白底、缩放到 width×height（抠图除外：原样保留透明通道）；
 * mask 是同样尺寸的灰度 PNG，白色是要改的区域。结果的贴回、对齐由 worker 统一处理（edit/image.ts）。
 */
export interface EditRequest {
  op: EditOp;
  image: ReferenceImage;
  width: number;
  height: number;
  mask?: Buffer;
  /** 扩图：四边各扩多少（相对 width / height 的比例） */
  expand?: TaskEdit["expand"];
  /** 高清放大倍数 */
  scale?: number;
}

export interface VideoOptions {
  /** 秒 */
  duration: number;
  /** 让模型生成配音 / 音效（模型支持时） */
  audio: boolean;
  /** 生成模式：默认首帧生视频 */
  mode?: VideoMode;
}

export interface GeneratedFile {
  data: Buffer;
  mime: string;
  width?: number;
  height?: number;
  /** 视频时长；不填时从文件里读 */
  durationMs?: number;
  /** 视频封面（JPEG），由 worker 用首帧生成 */
  poster?: Buffer;
  /** false：不是生成式模型的产物（本机抠图），不写 AI 生成标识 */
  aigc?: false;
}

/**
 * 提交的结果：同步供应商直接返回文件；异步供应商返回任务 id，
 * worker 会在 pollAfterMs 之后调用 poll。
 */
export type SubmitOutcome =
  | { kind: "done"; files: GeneratedFile[] }
  | { kind: "pending"; providerTaskId: string; pollAfterMs: number };

/** 一个可以调用的供应商（渠道），由注册表把协议和渠道配置绑在一起得到。 */
export interface ImageProvider {
  id: string;
  name: string;
  models: ModelInfo[];
  submit(req: GenerateImageRequest): Promise<SubmitOutcome>;
  poll?(providerTaskId: string, req: GenerateImageRequest): Promise<SubmitOutcome>;
}

/** 渠道配置：服务地址和 Key。 */
export interface ChannelConfig {
  baseUrl: string;
  apiKey: string;
  /** 方舟：是否在图片上加「AI 生成」水印 */
  watermark?: boolean;
}

/**
 * 调用协议：同一个协议可以对应多个渠道（比如官方接口和公司内部网关）。
 * 新增一种协议：实现这个接口，加到 protocols/index.ts，并在数据库枚举里加上它的 id。
 */
/** 所有协议的 id。新增协议时加在这里，同时在数据库枚举 provider_protocol 里加上。 */
export const PROTOCOL_IDS = ["ark", "openai-images", "openai-chat-image", "dashscope"] as const;
export type ProtocolId = (typeof PROTOCOL_IDS)[number];

export interface Protocol {
  id: ProtocolId;
  name: string;
  /** 能出图还是能出视频；后台据此限制模型可以勾选的工具 */
  media: ("image" | "video")[];
  /** 新建渠道时预填的地址 */
  defaultBaseUrl: string;
  /** 后台表单里的说明 */
  hint: string;
  submit(cfg: ChannelConfig, req: GenerateImageRequest): Promise<SubmitOutcome>;
  poll?(cfg: ChannelConfig, providerTaskId: string, req: GenerateImageRequest): Promise<SubmitOutcome>;
  /** 拉取渠道上可用的模型名，同时用来测试连接 */
  discover?(cfg: ChannelConfig): Promise<string[]>;
}
