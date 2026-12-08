import { sql } from "drizzle-orm";
import {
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
export const taskStatus = pgEnum("task_status", ["queued", "running", "succeeded", "failed", "canceled"]);
export const creditReason = pgEnum("credit_reason", ["grant", "reserve", "refund", "adjust"]);
/** 工作台里的工具，对应左侧工具格。 */
export const toolKind = pgEnum("tool_kind", ["scene", "white_bg", "model", "video", "copy", "free"]);
export const resultType = pgEnum("result_type", ["image", "video", "text"]);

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
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("products_sku_idx").on(t.sku)],
);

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
  createdAt: createdAt(),
});

export const batches = pgTable(
  "batches",
  {
    id: id(),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    tool: toolKind("tool").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    aspectRatio: text("aspect_ratio").notNull(),
    countPerItem: integer("count_per_item").notNull(),
    userPrompt: text("user_prompt"),
    /** 行（商品）与列（模板）的顺序，审核矩阵按这个顺序展示。 */
    productIds: jsonb("product_ids").$type<string[]>().notNull(),
    templateIds: jsonb("template_ids").$type<string[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("batches_user_idx").on(t.userId, t.createdAt)],
);

export type TaskInput = {
  prompt: string;
  /** 用户自己写的补充描述，用于界面展示。 */
  userPrompt?: string;
  productId?: string;
  templateId?: string;
  aspectRatio: "1:1" | "3:4" | "9:16" | "16:9";
  count: number;
  referenceImageKeys?: string[];
  seed?: number;
};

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
    /** 越小越先执行。工作台单次生成为 0，批量为 10，避免批量任务堵住交互。 */
    priority: integer("priority").notNull().default(0),
    input: jsonb("input").$type<TaskInput>().notNull(),
    /** 提交时预扣的额度。失败会全额退回。 */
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
    index("tasks_user_idx").on(t.userId, t.createdAt),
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
export type Task = typeof tasks.$inferSelect;
export type Batch = typeof batches.$inferSelect;
export type Result = typeof results.$inferSelect;
export type ToolKind = (typeof toolKind.enumValues)[number];
export type TaskStatus = (typeof taskStatus.enumValues)[number];
