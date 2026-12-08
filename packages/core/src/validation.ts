import { z } from "zod";
import { EXPORT_PRESET_IDS } from "./export";

export const createTaskSchema = z.object({
  tool: z.enum(["scene", "white_bg", "free"]),
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  productId: z.uuid("id 无效").optional(),
  templateId: z.uuid("id 无效").optional(),
  userPrompt: z.string().max(1000).optional(),
  aspectRatio: z.enum(["1:1", "3:4", "9:16", "16:9"]),
  count: z.number().int().min(1).max(4),
});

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

export type CreateTaskBody = z.infer<typeof createTaskSchema>;
export type CreateProductBody = z.infer<typeof createProductSchema>;

const password = z.string().min(8, "密码至少 8 位").max(128);

export const loginSchema = z.object({
  email: z.string().trim().min(1, "请填写邮箱").max(200),
  password: z.string().min(1, "请填写密码").max(128),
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

export const rerunCellSchema = z.object({ productId: z.uuid("商品 id 无效"), templateId: z.uuid("模板 id 无效") });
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
});
export type ExportOptions = z.infer<typeof exportOptionsSchema>;

export const exportAssetsSchema = exportOptionsSchema.extend({
  resultIds: z.array(z.uuid("id 无效")).min(1, "请至少选择一张图").max(500, "一次最多导出 500 张"),
});

export const assetQuerySchema = z.object({
  scope: z.enum(["mine", "team"]).default("mine"),
  tool: z.enum(["scene", "white_bg", "free"], "未知的类型").optional(),
  q: z.string().trim().max(100).optional(),
  picked: z.enum(["1"]).optional(),
  cursor: z.string().max(100).optional(),
});
