import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum("user_role", ["admin", "member"]);
/** blocked：画布里等上游节点出图，上游成功后转为 queued，失败则跟着失败并退额度。 */
export const taskStatus = pgEnum("task_status", ["blocked", "queued", "running", "succeeded", "failed", "canceled"]);
export const creditReason = pgEnum("credit_reason", ["grant", "reserve", "refund", "adjust"]);
/** 工作台里的工具，对应左侧工具格。edit：图片编辑（消除、重绘、扩图、放大……），具体操作在 input.edit.op。 */
export const toolKind = pgEnum("tool_kind", ["scene", "white_bg", "model", "video", "copy", "free", "edit"]);
export const resultType = pgEnum("result_type", ["image", "video", "text", "audio"]);
/**
 * 商品透明图的状态。none：没有图或没开自动抠图；pending / running：排队、处理中（worker 用本地模型抠图）；
 * done：自动抠图完成；failed：失败（cutoutError 有原因）；manual：用户自己上传的透明图，换原图前不会被覆盖。
 */
export const cutoutStatus = pgEnum("cutout_status", ["none", "pending", "running", "done", "failed", "manual"]);

export const departments = pgTable("departments", {
  id: id(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: userRole("role").notNull().default("member"),
    departmentId: uuid("department_id").references(() => departments.id),
    /** 可用额度（点）。每次变动都必须同时写一条 credit_ledger。 */
    creditBalance: integer("credit_balance").notNull().default(0),
    /** scrypt 哈希，格式见 packages/core/src/auth.ts。为空表示还不能登录。 */
    passwordHash: text("password_hash"),
    disabled: boolean("disabled").notNull().default(false),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email)],
);

export const sessions = pgTable(
  "sessions",
  {
    /** 会话 token 的 SHA-256。数据库泄露也拿不到可用的 token。 */
    id: text("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * 个人 API Token（开放接口、MCP 用）。数据库只存 token 的 SHA-256，明文只在创建时显示一次。
 * 用 token 发起的任务记在 token 主人名下、扣主人的额度。主人或管理员可以吊销；账号停用后 token 也失效。
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** token 的 SHA-256（hex） */
    tokenHash: text("token_hash").notNull(),
    /** 明文开头几位，列表里用来辨认（如 feiai_AbC1…） */
    prefix: text("prefix").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    /** 为空表示永不过期 */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** 谁吊销的（主人自己或管理员） */
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("api_tokens_hash_idx").on(t.tokenHash), index("api_tokens_user_idx").on(t.userId, t.createdAt)],
);

export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    delta: integer("delta").notNull(),
    reason: creditReason("reason").notNull(),
    taskId: uuid("task_id"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [index("credit_ledger_user_idx").on(t.userId, t.createdAt)],
);

export const products = pgTable(
  "products",
  {
    id: id(),
    sku: text("sku").notNull(),
    name: text("name").notNull(),
    category: text("category"),
    sellingPoints: jsonb("selling_points").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** 存储里的 key，不是 URL。 */
    originalImageKey: text("original_image_key"),
    cutoutImageKey: text("cutout_image_key"),
    cutoutStatus: cutoutStatus("cutout_status").notNull().default("none"),
    cutoutError: text("cutout_error"),
    /** worker 领取抠图时写入；超时未完成视为 worker 崩溃，会被重新领取 */
    cutoutLockedAt: timestamp("cutout_locked_at", { withTimezone: true }),
    /** 归档的商品不出现在选择器里，已有的任务、批次、排版照常引用 */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("products_sku_idx").on(t.sku),
    index("products_list_idx").on(t.createdAt.desc(), t.id.desc()),
    index("products_cutout_idx").on(t.cutoutStatus).where(sql`${t.cutoutStatus} in ('pending', 'running')`),
  ],
);

/** 模板团队共享：所有人都能新建，创建者和管理员能修改、归档（内置模板没有创建者，只有管理员能改）。 */
export const templates = pgTable("templates", {
  id: id(),
  tool: toolKind("tool").notNull(),
  name: text("name").notNull(),
  /** 场景描述，会和商品信息、用户补充描述拼成最终提示词。 */
  prompt: text("prompt").notNull(),
  /** 占位色，用来在没有封面图时画缩略图。 */
  swatch: text("swatch"),
  coverKey: text("cover_key"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id),
  /** 归档的模板不再出现在工作台和批量里，已有任务和批次照常显示它的名字 */
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** matrix：商品 × 模板；workflow：商品 × 工作流的输出。 */
export const batchKind = pgEnum("batch_kind", ["matrix", "workflow"]);

/** 工作流批次保存的快照：之后修改或删除工作流，不影响这个批次的重跑和打包。 */
export type BatchWorkflow = {
  id: string;
  name: string;
  version: number;
  graph: CanvasGraph;
  form: WorkflowFormData;
  values: Record<string, string | number>;
};

export const batches = pgTable(
  "batches",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    kind: batchKind("kind").notNull().default("matrix"),
    /** 以下 5 个字段只有模板矩阵批次有；工作流批次每个节点各自决定 */
    tool: toolKind("tool"),
    provider: text("provider"),
    model: text("model"),
    aspectRatio: text("aspect_ratio"),
    countPerItem: integer("count_per_item"),
    userPrompt: text("user_prompt"),
    /** 行（商品）与列（模板）的顺序，审核矩阵按这个顺序展示。工作流批次的列是 workflow.form.outputs。 */
    productIds: jsonb("product_ids").$type<string[]>().notNull(),
    templateIds: jsonb("template_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    workflowId: uuid("workflow_id").references(() => workflows.id, { onDelete: "set null" }),
    workflow: jsonb("workflow").$type<BatchWorkflow>(),
    createdAt: createdAt(),
  },
  (t) => [index("batches_user_idx").on(t.userId, t.createdAt)],
);

/** 画布的图结构，由前端定义，后端只做大小和基本形状校验后原样保存。 */
export type CanvasGraph = {
  nodes: { id: string; type: string; label?: string; section?: string; groupId?: string; groupColor?: string; position: { x: number; y: number }; data: Record<string, unknown> }[];
  edges: { id: string; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null; purpose?: "商品主体" | "风格" | "构图" | "场景" }[];
  viewport?: { x: number; y: number; zoom: number };
};

export const canvases = pgTable(
  "canvases",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    graph: jsonb("graph").$type<CanvasGraph>().notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("canvases_user_idx").on(t.userId, t.updatedAt)],
);

/** 工作流的表单：见 @feiai/core/canvas-workflow。 */
export type WorkflowFormData = {
  fields: { node: string; key: "text" | "templateId" | "prompt" | "modelKey" | "ratio" | "count" | "duration"; label: string }[];
  outputs: { node: string; label: string }[];
};

/**
 * 工作流：从画布发布、团队共享的流程（借鉴 InvokeAI 的工作流 + 表单）。
 * 整张画布使用空作用域，每个分组独立发布。
 */
export const workflows = pgTable(
  "workflows",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    canvasId: uuid("canvas_id").references(() => canvases.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    scope: text("scope").notNull().default(""),
    /** 去掉运行记录的图 */
    graph: jsonb("graph").$type<CanvasGraph>().notNull(),
    form: jsonb("form").$type<WorkflowFormData>().notNull(),
    version: integer("version").notNull().default(1),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("workflows_canvas_scope_idx").on(t.canvasId, t.scope),
    index("workflows_updated_idx").on(t.updatedAt),
  ],
);

/** 排版文档，结构见 packages/core/src/layout/doc.ts（db 包不依赖 core，这里只写外形）。 */
export type LayoutDocData = { v: 1; width: number; height: number; [key: string]: unknown };
/** 编辑器里预览用的示例：哪个商品、哪张图当主图。 */
export type LayoutSample = { productId?: string; resultId?: string };

/** 排版模板：团队共享，创建者和管理员可以修改、删除，其他人可以复制一份再改。 */
export const layouts = pgTable(
  "layouts",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    doc: jsonb("doc").$type<LayoutDocData>().notNull(),
    sample: jsonb("sample").$type<LayoutSample>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("layouts_updated_idx").on(t.updatedAt)],
);

/** 用户上传的参考图（画布里的图片节点等），和商品图分开存。 */
export const uploads = pgTable("uploads", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id),
  storageKey: text("storage_key").notNull(),
  mime: text("mime").notNull(),
  width: integer("width"),
  height: integer("height"),
  createdAt: createdAt(),
});

/** 模型渠道的调用协议，对应 packages/core/src/providers/protocols 里的实现。 */
export const providerProtocol = pgEnum("provider_protocol", ["ark", "openai-images", "openai-chat-image", "dashscope"]);

/**
 * 模型渠道：管理员在后台配置的一个服务地址 + API Key（借鉴 infinite-canvas 的渠道设计）。
 * 同一个协议可以配多个渠道，比如官方接口和公司内部的 new-api 网关。Key 用 FEIAI_SECRET 加密保存。
 */
export const channels = pgTable("channels", {
  id: id(),
  name: text("name").notNull(),
  protocol: providerProtocol("protocol").notNull(),
  baseUrl: text("base_url").notNull(),
  apiKeyEnc: text("api_key_enc"),
  /** Key 的末 4 位，界面上用来辨认 */
  apiKeyHint: text("api_key_hint"),
  enabled: boolean("enabled").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 渠道下的模型：价格、能用在哪些工具、是否支持参考图都由管理员设置。 */
export const channelModels = pgTable(
  "channel_models",
  {
    id: id(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    /** 调用时传给供应商的模型名 */
    model: text("model").notNull(),
    /** 界面上显示的名字 */
    name: text("name").notNull(),
    tools: toolKind("tools").array().notNull(),
    /** 每张图的额度；视频模型是每秒的额度 */
    creditsPerImage: integer("credits_per_image").notNull(),
    supportsReference: boolean("supports_reference").notNull().default(true),
    enabled: boolean("enabled").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("channel_models_unique").on(t.channelId, t.model)],
);

export const audioRoutes = pgTable("audio_routes", {
  role: text("role").primaryKey(),
  channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
  protocol: text("protocol").notNull(),
  model: text("model").notNull(),
  voices: text("voices").array().notNull(),
  price: integer("price").notNull(),
  enabled: boolean("enabled").notNull().default(false),
});

export const voiceGrants = pgTable("voice_grants", {
  id: id(),
  owner: uuid("owner").notNull().references(() => users.id),
  kind: text("kind").$type<"设计" | "复刻">().notNull(),
  name: text("name").notNull(),
  brand: text("brand").notNull(),
  canvas: uuid("canvas").notNull(),
  purpose: text("purpose").notNull(),
  expires: timestamp("expires", { withTimezone: true }).notNull(),
  status: text("status").notNull(),
  model: text("model").notNull(),
  endpoint: text("endpoint").notNull(),
  sample: text("sample"),
  proof: text("proof"),
  remote: text("remote"),
  prompt: text("prompt"),
  nextCheck: timestamp("next_check", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
}, t => [index("voice_grants_owner_idx").on(t.owner), index("voice_grants_check_idx").on(t.status, t.nextCheck)]);

export const voiceEvents = pgTable("voice_events", {
  id: id(),
  grant: uuid("grant_id").notNull().references(() => voiceGrants.id),
  actor: uuid("actor").references(() => users.id),
  action: text("action").notNull(),
  task: uuid("task_id"),
  createdAt: createdAt(),
}, t => [index("voice_events_grant_idx").on(t.grant, t.createdAt)]);

export type VideoMode = "first_frame" | "first_last" | "text_to_video" | "omni_ref";

type StudioFrame = { kind: "result" | "upload" | "product"; id: string };

export const mediaWorkers = pgTable("media_workers", {
  id: uuid("id").primaryKey(),
  lastSeen: timestamp("last_seen", { withTimezone: true }).notNull().defaultNow(),
});

export type TaskInput = {
  speech?: { pitch?:number; mood?:"舒缓"|"活泼"; movie?:string; clip?:string; brand?:string; purpose?:string; voice:string; language:string; endpoint:string; role?:"配音"|"配乐"|"音效"|"字幕";seconds?:number };
  composition?: { sources: string[]; node?: string; timeline?: unknown };
  mediaEdit?:{operation:string;from:number;to:number};
  /** 工作台保留可重新校验的素材引用，复用时不能直接提交存储路径。 */
  frames?: { firstFrame?: StudioFrame; lastFrame?: StudioFrame; references?: StudioFrame[] };
  prompt: string;
  /** 用户自己写的补充描述，用于界面展示。 */
  userPrompt?: string;
  /** 用到的商品。工作流批次里是这一行的商品（即使这一步只用了上一步的图），方便按 SKU 归档 */
  productId?: string;
  templateId?: string;
  aspectRatio: "1:1" | "3:4" | "9:16" | "16:9";
  count: number;
  /** 视频：时长（秒）、是否配音、生成模式（首帧 / 首尾帧 / 文生视频 / 全能参考） */
  duration?: number;
  audio?: boolean;
  videoMode?: VideoMode;
  referenceImageKeys?: string[];
  seed?: number;
  /** 画布 / 工作流任务：发起的节点 id */
  nodeId?: string;
  /** 返回批次的精修候选，保留原任务作为该格的生成记录。 */
  batchSource?: string;
  /**
   * 画布任务的参考图，按顺序。{ task } 是还没出图的上游任务，出图后换成它的第一张结果，
   * 然后写入 referenceImageKeys 并转为 queued。
   */
  refPlan?: TaskRefSlot[];
  /** 画布任务的输入签名（见 @feiai/core/canvas-graph 的 taskSignature），用来判断结果是否过期 */
  sig?: string;
  /** 图片编辑任务的参数 */
  edit?: TaskEdit;
};

/** 图片编辑的操作。见 @feiai/core 的 edit/ops.ts。 */
export type EditOp = "cutout" | "erase" | "inpaint" | "outpaint" | "upscale" | "instruct" | "remove_text";

/** 编辑任务的参数。原图是 referenceImageKeys 的第一张。 */
export type TaskEdit = {
  studio?: Record<string, unknown>;
  op: EditOp;
  /** 蒙版（灰度 PNG，白色是要改的区域），消除和局部重绘用 */
  maskKey?: string;
  /** 扩图：四边各向外扩多少（相对原图宽 / 高的比例，0～1） */
  expand?: { top: number; bottom: number; left: number; right: number };
  /** 高清放大的倍数 */
  scale?: number;
  /** 原图不是作品库里的结果时，记下它是哪张上传图 / 哪个商品的图（编辑记录里显示、继续编辑用） */
  origin?: { kind: "upload" | "product"; id: string; image?: "original" | "cutout" };
  /** 原图的尺寸（提交时读出来的，用于显示）。画布里原图来自还没出图的上游时为空，执行时以实际的图为准 */
  width?: number;
  height?: number;
};

export type TaskRefSlot =
  | { key: string; resultId?: string; uploadId?: string; referenceId?: string; product?: true }
  | { task: string };

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    tool: toolKind("tool").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: taskStatus("status").notNull().default("queued"),
    batchId: uuid("batch_id").references(() => batches.id, { onDelete: "cascade" }),
    /** 从画布发起的任务。删除画布时保留任务和结果（作品库里还能找到）。 */
    canvasId: uuid("canvas_id").references(() => canvases.id, { onDelete: "set null" }),
    /** 图片编辑：在哪张结果上编辑的（编辑记录按它串起来）。原图是上传的图或商品图时为空。 */
    sourceResultId: uuid("source_result_id").references((): AnyPgColumn => results.id, { onDelete: "set null" }),
    /** 通过开放接口（API Token）发起的任务。删除 token 后保留任务。 */
    apiTokenId: uuid("api_token_id").references(() => apiTokens.id, { onDelete: "set null" }),
    /** 越小越先执行。工作台单次生成为 0，批量为 10，避免批量任务堵住交互。 */
    priority: integer("priority").notNull().default(0),
    input: jsonb("input").$type<TaskInput>().notNull(),
    /** 提交时预扣的额度。成功后按实际交付结算，失败全额退回。 */
    cost: integer("cost").notNull(),
    /** 供应商侧的异步任务 id，用于轮询。 */
    providerTaskId: text("provider_task_id"),
    error: text("error"),
    errorCode: text("error_code"),
    attempts: integer("attempts").notNull().default(0),
    /** 下次可以被 worker 处理的时间（排队、轮询间隔、重试退避都靠它）。 */
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    /** worker 领取任务时写入；超时未释放视为 worker 崩溃，任务会被重新领取。 */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    createdAt: createdAt(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("tasks_claim_idx").on(t.status, t.priority, t.runAfter),
    index("tasks_batch_idx").on(t.batchId),
    index("tasks_canvas_idx").on(t.canvasId, t.createdAt),
    index("tasks_user_idx").on(t.userId, t.createdAt),
    index("tasks_source_idx").on(t.sourceResultId).where(sql`${t.sourceResultId} is not null`),
    index("tasks_api_token_idx").on(t.apiTokenId, t.createdAt).where(sql`${t.apiTokenId} is not null`),
  ],
);

export const results = pgTable(
  "results",
  {
    id: id(),
    taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
    index: integer("index").notNull(),
    type: resultType("type").notNull(),
    storageKey: text("storage_key"),
    mime: text("mime"),
    width: integer("width"),
    height: integer("height"),
    /** 视频：封面图（首帧）和时长 */
    posterKey: text("poster_key"),
    durationMs: integer("duration_ms"),
    text: text("text"),
    favorite: boolean("favorite").notNull().default(false),
    /** 批量审核时是否勾选，打包下载只包含勾选的结果。 */
    picked: boolean("picked").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("results_task_idx").on(t.taskId, t.index),
    // 作品库按时间倒序翻页
    index("results_created_idx").on(t.createdAt.desc(), t.id.desc()),
  ],
);

export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Template = typeof templates.$inferSelect;
export const productReferences = pgTable("product_references", {
  id:id(),
  productId:uuid("product_id").notNull().references(()=>products.id,{onDelete:"cascade"}),
  angle:text("angle").notNull(),
  storageKey:text("storage_key").notNull(),
  resultId:uuid("result_id").references(()=>results.id,{onDelete:"cascade"}),
  addedBy:uuid("added_by").notNull().references(()=>users.id),
  createdAt:createdAt(),
},t=>[uniqueIndex("product_ref_result_idx").on(t.productId,t.resultId)]);

export type Task = typeof tasks.$inferSelect;
export type Batch = typeof batches.$inferSelect;
export type Canvas = typeof canvases.$inferSelect;
export type Workflow = typeof workflows.$inferSelect;
export type BatchKind = (typeof batchKind.enumValues)[number];
export type Upload = typeof uploads.$inferSelect;
export type Layout = typeof layouts.$inferSelect;
export type Result = typeof results.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type Channel = typeof channels.$inferSelect;
export type ChannelModel = typeof channelModels.$inferSelect;
export type ProviderProtocol = (typeof providerProtocol.enumValues)[number];
export type ToolKind = (typeof toolKind.enumValues)[number];
export type TaskStatus = (typeof taskStatus.enumValues)[number];
export type CutoutStatus = (typeof cutoutStatus.enumValues)[number];

export const studioLibraries = pgTable("studio_libraries", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  content: jsonb("content").notNull(),
});
