import { z } from "zod";

export const createTaskSchema = z.object({
  tool: z.enum(["scene", "white_bg", "free"]),
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  productId: z.uuid().optional(),
  templateId: z.uuid().optional(),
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
