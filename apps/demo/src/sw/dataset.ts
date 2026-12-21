/**
 * 演示数据集：从一个正式部署的 feiAI 导出（scripts/export-data.ts），放在 public/demo/data.json，
 * 文件在 public/demo/files/<存储 key>。行的结构和数据库表一致，日期在 JSON 里是 ISO 字符串。
 * public/demo/version.json 只有版本号，Service Worker 启动时用它判断要不要重新载入。
 */
import type { ChannelRow, ProtocolOption } from "@/components/admin/channels";
import type { ModelOption } from "@feiai/core";
import type { Batch, Canvas, Layout, Product, Result, Task, Template, Upload, User, Workflow } from "@feiai/db";

/** 导出时去掉了密码哈希 */
export type DemoUser = Omit<User, "passwordHash">;

export interface DemoDataset {
  /** 数据集版本（内容哈希）。浏览器里保存的演示数据和它不一致时，重新载入 */
  version: string;
  builtAt: string;
  /** 演示时登录的账号（管理员） */
  meId: string;
  users: DemoUser[];
  departments: { id: string; name: string }[];
  products: Product[];
  templates: Template[];
  /** 导出时可选的模型（渠道配置 + 内置 Mock），演示里不会真的调用 */
  models: ModelOption[];
  /** 管理后台「模型渠道」页的展示数据（不含 Key） */
  admin: {
    channels: ChannelRow[];
    protocols: ProtocolOption[];
    providerName: Record<string, string>;
    envChannel: { model: string } | null;
    mockVisible: boolean;
  };
  tasks: Task[];
  results: Result[];
  batches: Batch[];
  canvases: Canvas[];
  workflows: Workflow[];
  layouts: Layout[];
  uploads: Upload[];
  /** 排版缩略图（导出时渲染好的 WebP），at 是当时排版的 updatedAt（毫秒）。排版在演示里改过之后，改为在浏览器里渲染 */
  layoutPreviews: Record<string, { key: string; at: number }>;
  /** 首页展示的结果 id */
  showcase: string[];
  books?: import("@/lib/library").Books;
}

const DATE_KEY = /At$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** JSON 里的日期字段（createdAt、updatedAt…）转回 Date，和数据库查出来的行一致。 */
export function reviveDates(key: string, value: unknown) {
  return typeof value === "string" && DATE_KEY.test(key) && ISO.test(value) ? new Date(value) : value;
}
