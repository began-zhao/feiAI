import { audioSchema, movieSchema } from "./canvas/movie";
import { z } from "zod";
import { EXPORT_PRESET_IDS } from "./shared";
import { LAYOUT_FONTS, MAX_LAYERS, MAX_SIDE, MIN_SIDE } from "./layout/doc";
import { PROTOCOL_IDS } from "./providers/types";

export const VIDEO_MODES = ["first_frame", "first_last", "text_to_video", "omni_ref"] as const;

const mediaRefSchema = z.object({ kind: z.enum(["result", "upload", "product"]), id: z.uuid("id 无效") });

export const createTaskSchema = z.object({
  tool: z.enum(["scene", "white_bg", "free", "video"]),
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  productId: z.uuid("id 无效").optional(),
  templateId: z.uuid("id 无效").optional(),
  userPrompt: z.string().max(1000).optional(),
  aspectRatio: z.enum(["1:1", "3:4", "9:16", "16:9"]),
  count: z.number().int().min(1).max(4),
  /** 视频生成参数 */
  duration: z.number().int().min(1).max(30).optional(),
  audio: z.boolean().optional(),
  videoMode: z.enum(VIDEO_MODES).optional(),
  /** 视频首帧：作品库结果、上传图或商品图；不填时用 productId 商品原图 */
  firstFrame: mediaRefSchema.optional(),
  /** 首尾帧模式的尾帧（可选） */
  lastFrame: mediaRefSchema.optional(),
  /** 全能参考模式的多图参考素材（最多 4 张） */
  references: z.array(mediaRefSchema).max(4).optional(),
});

const ratio = z.number().min(0).max(1);

/** 图片编辑。蒙版（消除、局部重绘）作为文件和这些字段一起提交。 */
const pct = z.number().min(0).max(100);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const localOps = ["crop","adjust","adapt","grid","background","shadow","match","replace"] as const;
const studioRatio=z.string().regex(/^(?:[1-9]\d?|100):(?:[1-9]\d?|100)$/);
export const studioStep = z.object({
  outputIndex: z.int().min(0).max(35).optional(),
  tool: z.enum([...localOps,"erase","inpaint","outpaint","upscale","instruct","remove_text","cutout","repair","light"]),
  ratio: z.union([studioRatio,z.literal("原图")]).optional(),
  sizes: z.array(studioRatio).min(1).max(7).optional(),
  rotate: z.int().min(0).max(3).optional(), flip:z.boolean().optional(), flipY:z.boolean().optional(),
  x:pct.optional(), y:pct.optional(), zoom:z.number().min(10).max(300).optional(),
  cols:z.int().min(1).max(10).optional(), rows:z.int().min(1).max(10).optional(),
  brightness:pct.optional(), contrast:pct.optional(), saturation:pct.optional(), warmth:pct.optional(), sharpen:pct.optional(),
  color:color.optional(), endColor:color.optional(), strength:pct.optional(), soft:pct.optional(),
  direction:z.number().min(-180).max(180).optional(), tone:pct.optional(),
  fill:z.enum(["透明","白色","纯色","渐变","上传背景","AI 场景"]).optional(),
  fit:z.enum(["裁剪","留白","扩图"]).optional(),
  scene:z.enum(["柔光展台","日落窗景","林间晨光","自定义"]).optional(),
  style:z.enum(["自然商业摄影","极简棚拍","暖调静物","接触阴影","投影","悬浮","倒影","柔光棚拍","自然窗光","高级轮廓光","硬光阴影","金属质感","通透逆光","暗调聚光","污点","划痕","褶皱","反光"]).optional(),
  protect:z.array(z.enum(["主体","包装文字与 Logo","原色","结构"])).max(4).optional(),
  scale:z.int().min(2).max(4).optional(),
  expand:z.object({top:ratio,bottom:ratio,left:ratio,right:ratio}).optional(),
});
export type StudioStep = z.infer<typeof studioStep>;
export const createEditSchema = z.object({
  source: z.object({
    kind: z.enum(["result", "upload", "product"]),
    id: z.uuid("id 无效"),
    /** 商品：编辑原图还是透明图 */
    image: z.enum(["original", "cutout"]).optional(),
  }),
  studio: studioStep.optional(),
  op: z.enum(["cutout", "erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text"]),
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  prompt: z.string().max(800).optional(),
  count: z.number().int().min(1).max(4).default(1),
  expand: z.object({ top: ratio, bottom: ratio, left: ratio, right: ratio }).optional(),
  scale: z.number().int().min(2).max(4).optional(),
}).refine(({op,studio:s})=>!s||op===(s.tool==="repair"?"inpaint":s.tool==="light"||s.tool==="background"&&s.fill==="AI 场景"?"instruct":s.tool==="adapt"&&s.fit==="扩图"?"outpaint":s.tool),"步骤与编辑操作不匹配");
export type CreateEditBody = z.infer<typeof createEditSchema>;

export const referenceAngles=["正面","侧面","45°","俯视","特写"] as const;
export const referenceSchema=z.object({angle:z.enum(referenceAngles),result:z.uuid().optional(),confirmed:z.literal("yes").optional()})
  .refine(r=>!r.result||r.confirmed==="yes","请先核对商品外观与包装");
export const createProductSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, "请填写 SKU")
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "SKU 只能包含字母、数字、- 和 _"),
  name: z.string().trim().min(1, "请填写商品名称").max(100),
  category: z.string().trim().max(50).optional(),
  sellingPoints: z.array(z.string().trim().min(1).max(30)).max(8).default([]),
});

/** 编辑商品：只改传了的字段。archived 为 true 归档、false 恢复。 */
export const updateProductSchema = createProductSchema
  .extend({ category: z.string().trim().max(50).nullable(), archived: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "没有要修改的内容");

export const PRODUCT_FILTERS = ["all", "no_image", "cutout_failed", "archived"] as const;

export const productQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(50).optional(),
  filter: z.enum(PRODUCT_FILTERS).catch("all").default("all"),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  /** 逗号分隔的商品 id：只返回这些（忽略其他筛选条件），页面用来刷新正在抠图的商品 */
  ids: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(",").filter(Boolean) : undefined))
    .pipe(z.array(z.uuid("无效的 id")).max(200).optional()),
});

/** 批量导入前查哪些 SKU 已存在（不区分大小写）。 */
export const productLookupSchema = z.object({ skus: z.array(z.string().trim().min(1).max(64)).max(20000) });

/**
 * 批量导入的一批商品（multipart 里的 items 字段，JSON）。image 是同一个请求里图片字段的名字。
 * 已存在的 SKU 只更新传了的字段；不存在的新建，必须有 name。
 */
export const importItemsSchema = z
  .array(
    z.object({
      sku: createProductSchema.shape.sku,
      name: createProductSchema.shape.name.optional(),
      category: z.string().trim().max(50).optional(),
      sellingPoints: createProductSchema.shape.sellingPoints.optional(),
      image: z.string().regex(/^f\d{1,4}$/).optional(),
    }),
  )
  .min(1)
  .max(50);

export const productCutoutSchema = z.object({
  /** 指定商品；不传时重试所有抠图失败的商品 */
  ids: z.array(z.uuid()).max(500).optional(),
});

const templateTools = ["scene", "white_bg", "video"] as const;
export const TEMPLATE_TOOLS = templateTools;

const swatchColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "颜色格式是 #RRGGBB");

export const createTemplateSchema = z.object({
  tool: z.enum(templateTools, "不支持的工具"),
  name: z.string().trim().min(1, "请填写模板名称").max(30, "模板名称最多 30 字"),
  prompt: z.string().trim().min(1, "请填写提示词").max(800, "提示词最多 800 字"),
  swatch: z.tuple([swatchColor, swatchColor]).optional(),
});

export const updateTemplateSchema = createTemplateSchema
  .omit({ tool: true })
  .extend({ archived: z.boolean(), move: z.enum(["up", "down"]) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "没有要修改的内容");

export type CreateTaskBody = z.infer<typeof createTaskSchema>;
export type CreateProductBody = z.infer<typeof createProductSchema>;
export type UpdateProductBody = z.infer<typeof updateProductSchema>;
export type ProductQuery = z.infer<typeof productQuerySchema>;
export type ImportItem = z.infer<typeof importItemsSchema>[number];
export type CreateTemplateBody = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateBody = z.infer<typeof updateTemplateSchema>;

const password = z.string().min(8, "密码至少 8 位").max(128);

export const loginSchema = z.object({
  email: z.string().trim().min(1, "请填写邮箱").max(200),
  password: z.string().min(1, "请填写密码").max(128),
});

/** 新建 API Token。expiresInDays 为空表示永不过期。 */
export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1, "给 Token 起个名字，方便以后辨认").max(40, "名字最多 40 个字"),
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable().default(90),
});

export const changePasswordSchema = z.object({
  current: z.string().min(1, "请填写当前密码"),
  next: password,
});

export const createBatchSchema = z.object({
  name: z.string().trim().min(1, "请填写批次名称").max(60),
  tool: z.enum(["scene", "white_bg"]),
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  productIds: z.array(z.uuid("id 无效")).min(1, "请至少选择一个商品").max(100),
  templateIds: z.array(z.uuid("id 无效")).min(1, "请至少选择一个模板").max(12),
  aspectRatio: z.enum(["1:1", "3:4", "9:16", "16:9"]),
  countPerItem: z.number().int().min(1).max(4),
  userPrompt: z.string().max(1000).optional(),
});

/** 列：模板矩阵是模板 id，工作流批次是输出节点 id。 */
export const rerunCellSchema = z.object({ productId: z.uuid("商品 id 无效"), column: z.string().min(1).max(64) });
export const batchVersionSchema = z.object({result:z.uuid(),replace:z.boolean().default(false)});
export const pickSchema = z.object({ picked: z.boolean() });

export const createMemberSchema = z.object({
  email: z.email("邮箱格式不对").max(200),
  name: z.string().trim().min(1, "请填写姓名").max(40),
  role: z.enum(["admin", "member"]).default("member"),
  initialCredits: z.number().int().min(0).max(1_000_000).default(0),
});

export const updateMemberSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  role: z.enum(["admin", "member"]).optional(),
  disabled: z.boolean().optional(),
});

export const adjustCreditsSchema = z.object({
  delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, "调整数量不能为 0"),
  note: z.string().max(100).optional(),
});

/** 导出选项：至少选一个尺寸（original 表示原图）。 */
export const exportOptionsSchema = z.object({
  presets: z
    .array(z.enum(EXPORT_PRESET_IDS, "未知的导出尺寸"))
    .min(1, "请至少选择一个导出尺寸")
    .max(EXPORT_PRESET_IDS.length)
    .transform((a) => [...new Set(a)]),
  fit: z.enum(["contain", "cover"]).default("contain"),
  /** 套用排版：每张图作为排版里的「主图」，按 SKU 填好文字后再输出 */
  layoutId: z.uuid("排版 id 无效").optional(),
});
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

export const exportAssetsSchema = exportOptionsSchema.extend({
  folders: z.record(z.uuid(), z.string().trim().min(1).max(120).refine(s => !/^\.+$/.test(s) && !/[\\/]/.test(s))).optional(),
  resultIds: z.array(z.uuid("id 无效")).min(1, "请至少选择一张图").max(500, "一次最多导出 500 张"),
});

export const assetQuerySchema = z.object({
  scope: z.enum(["mine", "team"]).default("mine"),
  tool: z.enum(["scene", "white_bg", "free", "edit", "video"], "未知的类型").optional(),
  /** 默认只返回图片（画布、排版里选图用）；作品库传 all */
  media: z.enum(["image", "video", "audio", "all"]).default("image"),
  q: z.string().trim().max(100).optional(),
  picked: z.enum(["1"]).optional(),
  cursor: z.string().max(100).optional(),
});

// ---------- 画布 ----------

const uuid = z.uuid("id 无效");
const pos = z.object({ x: z.number().finite(), y: z.number().finite() });
const nodeBase = {
  groupId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
  groupColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
  label: z.string().max(60).optional(), section: z.string().max(60).optional(), id: z.string().min(1).max(64), position: pos };
const promptText = z.string().max(2000, "提示词最多 2000 字");

/** 按节点类型校验 data，保证存下来和拿去运行的图结构都是对的。多余字段会被丢掉。 */
const graphNode = z.discriminatedUnion("type", [
  z.object({...nodeBase,type:z.literal("audio"),data:audioSchema}),
  z.object({...nodeBase,type:z.literal("movie"),data:movieSchema}),
  z.object({ ...nodeBase, type: z.literal("product"), data: z.object({ productId: uuid.optional() }) }),
  z.object({ ...nodeBase, type: z.literal("template"), data: z.object({ templateId: uuid.optional() }) }),
  z.object({ ...nodeBase, type: z.literal("prompt"), data: z.object({ text: promptText }) }),
  z.object({
    ...nodeBase,
    type:z.literal("media"), data:z.object({id:uuid,source:uuid.optional(),node:z.string().max(64).optional()})
  }),
  z.object({
    ...nodeBase,
    type: z.literal("image"),
    data: z.object({
      derived: z.object({ node: z.string().min(1).max(64), result: uuid.optional() }).optional(),
      binding: z.object({angle:z.enum(referenceAngles),productId:uuid.optional(),id:uuid.optional()}).optional(),
      ref: z.object({ kind: z.enum(["result", "upload"]), id: uuid, url: z.string().max(500).optional() }).optional(),
    }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("generate"),
    data: z.object({
      skill: z.object({ name: z.string().max(160), prompt: promptText }).optional(),
      prompt: promptText.optional(),
      modelKey: z.string().max(200).optional(),
      ratio: z.enum(["1:1", "3:4", "9:16", "16:9"]),
      count: z.number().int().min(1).max(4),
      taskIds: z.array(uuid).max(20),
      cursor: z.number().int().min(0).max(19).optional(),
      selected: uuid.optional(),
    }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("edit"),
    data: z.object({
      op: z.enum(["outpaint", "upscale", "instruct", "remove_text", "cutout"]),
      skill: z.object({ name: z.string().max(160), prompt: promptText }).optional(),
      prompt: promptText.optional(),
      modelKey: z.string().max(200).optional(),
      count: z.number().int().min(1).max(4),
      expand: z
        .object({ top: z.number().min(0).max(1), bottom: z.number().min(0).max(1), left: z.number().min(0).max(1), right: z.number().min(0).max(1) })
        .optional(),
      scale: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
      taskIds: z.array(uuid).max(20),
      cursor: z.number().int().min(0).max(19).optional(),
      selected: uuid.optional(),
    }),
  }),
  z.object({
    ...nodeBase,
    type: z.literal("video"),
    data: z.object({
      skill: z.object({ name: z.string().max(160), prompt: promptText }).optional(),
      prompt: promptText.optional(),
      modelKey: z.string().max(200).optional(),
      ratio: z.enum(["1:1", "3:4", "9:16", "16:9"]),
      count: z.number().int().min(1).max(2),
      duration: z.union([z.literal(5), z.literal(10)]),
      audio: z.boolean().optional(),
      taskIds: z.array(uuid).max(20),
      cursor: z.number().int().min(0).max(19).optional(),
      selected: uuid.optional(),
    }),
  }),
  z.object({ ...nodeBase, type: z.literal("export"), data: z.object({}) }),
], { error: "未知的节点类型" });
const graphEdge = z.object({
  subjectId: uuid.optional(),
  purpose: z.enum(["商品主体", "风格", "构图", "场景"]).optional(),
  id: z.string().min(1).max(160),
  source: z.string().min(1).max(64),
  target: z.string().min(1).max(64),
  sourceHandle: z.enum(["product", "template", "text", "image", "video", "audio"]).nullish(),
  targetHandle: z.enum(["product", "template", "text", "image", "video", "audio"]).nullish(),
});

export const canvasGraphSchema = z.object({
  nodes: z.array(graphNode).max(300, "一个画布最多 300 个节点"),
  edges: z.array(graphEdge).max(600),
  viewport: z.object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().positive() }).optional(),
});

/** 运行画布：mode 见 @feiai/core/canvas-graph 的 RunMode。 */
export const runCanvasSchema = z.object({
  graph: canvasGraphSchema,
  expected: z.object({ ids: z.array(z.string()).max(300), cost: z.number().int().nonnegative() }).optional(),
  mode: z.enum(["nodes", "changed", "all"]),
  nodeIds: z.array(z.string().min(1).max(64)).max(300).default([]),
});

export const createCanvasSchema = z.object({ name: z.string().trim().min(1).max(60).default("未命名画布") });
export const updateCanvasSchema = z
  .object({ name: z.string().trim().min(1, "名称不能为空").max(60).optional(), graph: canvasGraphSchema.optional() })
  .refine((v) => v.name !== undefined || v.graph !== undefined, "没有要更新的内容");

// ---------- 模型渠道（后台） ----------

const baseUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => /^https?:\/\/[^\s/]+/i.test(v), "服务地址要以 http:// 或 https:// 开头");

export const createChannelSchema = z.object({
  name: z.string().trim().min(1, "请填写渠道名称").max(40),
  protocol: z.enum(PROTOCOL_IDS, "未知的协议"),
  baseUrl,
  apiKey: z.string().max(500).optional(),
  enabled: z.boolean().optional(),
});
export const updateChannelSchema = createChannelSchema.partial();

const modelFields = {
  model: z.string().trim().min(1, "请填写模型名").max(200),
  name: z.string().trim().min(1, "请填写显示名称").max(40),
  tools: z
    .array(z.enum(["scene", "white_bg", "free", "edit", "video"]))
    .min(1, "至少选一个可用的工具")
    .refine((t) => !t.includes("video") || t.length === 1, "视频模型不能同时用于图片工具"),
  creditsPerImage: z.number().int().min(0).max(10_000),
  supportsReference: z.boolean(),
  enabled: z.boolean().optional(),
};
export const addModelsSchema = z.object({ models: z.array(z.object(modelFields)).min(1).max(100) });
export const updateModelSchema = z.object(modelFields).partial();

// ---------- 工作流 ----------

const label = z.string().trim().min(1, "名称不能为空").max(20, "名称最多 20 个字");
export const workflowFormSchema = z.object({
  outputs: z.array(z.object({ node: z.string().min(1).max(64), label })).min(1, "至少选一个输出").max(8, "输出最多 8 个"),
  fields: z
    .array(z.object({ node: z.string().min(1).max(64), key: z.enum(["text", "templateId", "prompt", "modelKey", "ratio", "count", "duration"]), label }))
    .max(12, "可调参数最多 12 个"),
});

export const publishWorkflowSchema = z.object({
  groupId: nodeBase.groupId,
  name: z.string().trim().min(1, "请填写工作流名称").max(40),
  description: z.string().trim().max(200).default(""),
  graph: canvasGraphSchema,
  form: workflowFormSchema,
});

export const createWorkflowBatchSchema = z.object({
  kind: z.literal("workflow"),
  name: z.string().trim().min(1, "请填写批次名称").max(60),
  workflowId: z.uuid("工作流 id 无效"),
  productIds: z.array(z.uuid("id 无效")).min(1, "请至少选择一个商品").max(100),
  values: z.record(z.string().max(100), z.union([z.string().max(2000), z.number()])).default({}),
});

// ---------- 排版 ----------

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "颜色格式不对");
const num = (min: number, max: number) => z.number().finite().min(min).max(max);
const fill = z.object({ color: hex, color2: hex.optional(), angle: num(-360, 360).optional(), opacity2: num(0, 1).optional() });
const stroke = z.object({ color: hex, width: num(0, 200) });
const shadow = z.object({ color: hex, opacity: num(0, 1), blur: num(0, 400), x: num(-1000, 1000), y: num(-1000, 1000) });
const layerBase = {
  id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  name: z.string().trim().max(30),
  x: num(-20000, 20000),
  y: num(-20000, 20000),
  w: num(1, 20000),
  h: num(1, 20000),
  rotation: num(-360, 360),
  opacity: num(0, 1),
  pinX: z.enum(["left", "center", "right", "stretch"]),
  pinY: z.enum(["top", "middle", "bottom", "stretch"]),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
};
const fontIds = LAYOUT_FONTS.map((f) => f.id) as [string, ...string[]];

export const layoutLayerSchema = z.discriminatedUnion("type", [
  z.object({
    ...layerBase,
    type: z.literal("text"),
    text: z.string().max(500, "文字最多 500 个字"),
    font: z.enum(fontIds, "未知的字体"),
    weight: z.number().int().min(100).max(900),
    size: num(4, 2000),
    minSize: num(4, 2000).optional(),
    color: hex,
    align: z.enum(["left", "center", "right"]),
    valign: z.enum(["top", "middle", "bottom"]),
    lineHeight: num(0.6, 4),
    letterSpacing: num(-0.5, 2),
    maxLines: z.number().int().min(1).max(50).optional(),
    decoration: z.enum(["underline", "line-through"]).optional(),
    stroke: stroke.optional(),
    shadow: shadow.optional(),
    box: z.object({ fill, radius: num(0, 10000), padX: num(0, 2000), padY: num(0, 2000), hug: z.boolean() }).optional(),
  }),
  z.object({
    ...layerBase,
    type: z.literal("image"),
    source: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("main") }),
      z.object({ kind: z.literal("cutout") }),
      z.object({ kind: z.literal("upload"), id: z.uuid("图片 id 无效"), url: z.string().max(500).optional() }),
    ]),
    fit: z.enum(["cover", "contain"]),
    radius: num(0, 10000),
    stroke: stroke.optional(),
    shadow: shadow.optional(),
  }),
  z.object({
    ...layerBase,
    type: z.literal("shape"),
    shape: z.enum(["rect", "ellipse"]),
    fill,
    radius: num(0, 10000),
    stroke: stroke.optional(),
    shadow: shadow.optional(),
  }),
]);

const side = z.number().int().min(MIN_SIDE, `边长至少 ${MIN_SIDE}`).max(MAX_SIDE, `边长最多 ${MAX_SIDE}`);
export const layoutDocSchema = z
  .object({
    v: z.literal(1),
    width: side,
    height: side,
    background: fill,
    layers: z.array(layoutLayerSchema).max(MAX_LAYERS, `图层最多 ${MAX_LAYERS} 个`),
    palette: z.array(hex).max(16).default([]),
  })
  .refine((d) => new Set(d.layers.map((l) => l.id)).size === d.layers.length, "图层 id 重复");

const layoutName = z.string().trim().min(1, "请填写名称").max(40, "名称最多 40 个字");
export const createLayoutSchema = z.object({
  name: layoutName.default("未命名排版"),
  width: side.default(800),
  height: side.default(800),
});
export const updateLayoutSchema = z
  .object({
    name: layoutName.optional(),
    doc: layoutDocSchema.optional(),
    sample: z.object({ productId: z.uuid().optional(), resultId: z.uuid().optional() }).optional(),
  })
  .refine((v) => v.name !== undefined || v.doc !== undefined || v.sample !== undefined, "没有要更新的内容");

export const audioRequest = z.object({
  requestId: z.uuid().optional(),
  canvasId: z.uuid().optional(),
  role: z.enum(["配音", "配乐", "音效", "字幕"]).default("配音"),
  pitch: z.number().int().min(-5).max(5).optional(),
  mood: z.enum(["舒缓", "活泼"]).optional(),
  seconds: z.number().min(0.5).max(30).optional(),
  source: z.uuid().optional(),
  model: z.string(),
  voice: z.string().max(100),
  purpose: z.enum(["商品配音", "成片旁白"]).optional(),
  brand: z.string().max(60).optional(),
  movie: z.string().min(1).max(128).optional(),
  clip: z.string().min(1).max(64).optional(),
  language: z.enum(["Chinese", "English", "Auto"]),
  text: z.string().trim().min(1).max(600),
  cost: z.number().int().positive(),
});
export const publicAudioRequest = audioRequest.omit({ purpose: true, brand: true, movie: true, clip: true }).strict();
export const filmRequest = z.object({ canvas: z.uuid(), node: z.string().min(1).max(100) });
