/**
 * 浏览器和服务端共用的纯函数与常量：不碰数据库、文件和 sharp。
 * 演示站（apps/demo）在浏览器里模拟服务端时也用这里的代码，保证和正式版算法一致。
 */
import type { Batch, Result, TaskInput } from "@feiai/db";

export { describeErrorCode } from "../providers/errors";

// ---------- 文件 ----------

/** 浏览器访问存储文件的地址，由 web 的 /api/files 路由提供。 */
export function fileUrl(key: string | null | undefined): string | null {
  return key ? `/api/files/${key}` : null;
}

// ---------- 额度 ----------

/** 一个任务预扣的额度：图片按张，视频按秒。 */
export function taskCost(model: { creditsPerImage: number }, tool: string, count: number, duration?: number): number {
  return model.creditsPerImage * count * (tool === "video" ? (duration ?? 5) : 1);
}

// ---------- 导出尺寸 ----------

export interface ExportPreset {
  id: string;
  platform: string;
  name: string;
  width: number;
  height: number;
}

/**
 * 各平台常用的主图规格。平台规则会调整，以平台后台的最新要求为准；
 * 需要新增或修改尺寸时改这里即可。
 */
export const EXPORT_PRESETS: ExportPreset[] = [
  { id: "taobao-1x1", platform: "淘宝/天猫", name: "主图 1:1", width: 800, height: 800 },
  { id: "taobao-3x4", platform: "淘宝/天猫", name: "主图 3:4", width: 750, height: 1000 },
  { id: "jd-1x1", platform: "京东", name: "主图 1:1", width: 800, height: 800 },
  { id: "pdd-1x1", platform: "拼多多", name: "主图 1:1", width: 750, height: 750 },
  { id: "douyin-1x1", platform: "抖店", name: "主图 1:1", width: 800, height: 800 },
  { id: "douyin-3x4", platform: "抖店", name: "主图 3:4", width: 750, height: 1000 },
  { id: "xhs-3x4", platform: "小红书", name: "笔记 3:4", width: 1080, height: 1440 },
  { id: "amazon-1x1", platform: "Amazon", name: "Main 1:1", width: 2000, height: 2000 },
];

export const ORIGINAL_PRESET = "original";
export const EXPORT_PRESET_IDS = [ORIGINAL_PRESET, ...EXPORT_PRESETS.map((p) => p.id)] as const;

/** contain：完整保留画面，空白处补白；cover：铺满画面，超出部分居中裁掉。 */
export type ExportFit = "contain" | "cover";

/** 压缩包里平台尺寸的目录名。 */
export function presetFolder(p: ExportPreset): string {
  return `${p.platform.replace("/", "-")} ${p.name} ${p.width}x${p.height}`;
}

// ---------- 批量审核矩阵 ----------

type BatchShape = Partial<Pick<Batch,"tool">> & Pick<Batch, "kind" | "templateIds" | "workflow">;

/** 审核矩阵的列 id：模板 id，或工作流的输出节点 id。 */
export function batchColumns(batch: BatchShape): string[] {
  if(batch.tool==="edit")return ["retouch"];
  return batch.kind === "workflow" ? (batch.workflow?.form.outputs.map((o) => o.node) ?? []) : batch.templateIds;
}

/** 任务属于矩阵的哪一格；工作流的中间步骤返回 null。 */
export function cellKeyOf(batch: BatchShape, input: TaskInput): string | null {
  const col = batch.tool==="edit"?"retouch":batch.kind === "workflow" ? input.nodeId : input.templateId;
  if (!input.productId || !col || !batchColumns(batch).includes(col)) return null;
  return `${input.productId}|${col}`;
}

/** 每格最新的任务。 */
export function latestPerCell<T extends { input: TaskInput; createdAt: Date }>(batch: BatchShape, list: T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const t of list) {
    if (t.input.batchSource) continue;
    const key = cellKeyOf(batch, t.input);
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || prev.createdAt < t.createdAt) map.set(key, t);
  }
  return map;
}

export type BatchMedia = Pick<Result, "type" | "storageKey" | "posterKey" | "picked">;
type SummaryTask = { input: TaskInput; createdAt: Date; status: string; results: BatchMedia[] };

export function batchStats(batch: BatchShape, list: SummaryTask[]) {
  const pickedCells = new Set<string>();
  let picked = 0;
  let works = 0;
  const latest = latestPerCell(batch, list);
  const candidates: { media: BatchMedia; product: string; column: string; key: string }[] = [];
  for (const task of list) {
    const key = cellKeyOf(batch, task.input);
    if (!key) continue;
    for (const r of task.results) {
      if (!r.storageKey) continue;
      if (latest.get(key) === task ? task.status === "succeeded" : r.picked || task.input.batchSource) {
        works++;
        const column = batch.tool==="edit"?"retouch":batch.kind === "workflow" ? task.input.nodeId! : task.input.templateId!;
        candidates.push({ media: r, product: task.input.productId!, column, key });
      }
      if (!r.picked) continue;
      picked++;
      pickedCells.add(key);
    }
  }
  let succeeded = 0, failed = 0, active = 0, pending = 0;
  for (const [key, task] of latest) {
    if (task.status === "failed") failed++;
    else if (task.status === "succeeded") {
      succeeded++;
      const media = task.results.filter((r) => r.storageKey);
      if (media.length && !pickedCells.has(key)) pending++;
    } else if (["blocked", "queued", "running"].includes(task.status)) active++;
  }
  // 优先覆盖不同商品、风格和媒体类型，同等条件下优先展示精选。
  const previews: BatchMedia[] = [];
  const products = new Set<string>();
  const columns = new Set<string>();
  const types = new Set<string>();
  const cells = new Set<string>();
  const seen = new Set<string>();
  let previousProduct: string | undefined;
  while (previews.length < 7) {
    let best: (typeof candidates)[number] | undefined;
    let score = -1;
    for (const candidate of candidates) {
      const { media, product, column } = candidate;
      if (seen.has(media.storageKey!)) continue;
      const rank =
        (types.has(media.type) ? 0 : 32) +
        (products.has(product) ? 0 : 16) +
        (columns.has(column) ? 0 : 8) +
        (cells.has(candidate.key) ? 0 : 4) +
        (previousProduct === product ? 0 : 2) +
        Number(media.picked);
      if (rank > score) {
        best = candidate;
        score = rank;
      }
    }
    if (!best) break;
    previews.push(best.media);
    seen.add(best.media.storageKey!);
    previousProduct = best.product;
    cells.add(best.key);
    products.add(best.product);
    columns.add(best.column);
    types.add(best.media.type);
  }
  return { succeeded, failed, active, pending, picked, works, covers: previews };
}

export function batchSourceOf(result:string,batchId:string,root:string|null,versions:{batchId:string|null;sourceResultId:string|null;input:TaskInput;results:{id:string}[]}[]){
  let parent=versions.find(t=>t.results.some(r=>r.id===result))?.sourceResultId;
  const seen=new Set<string>();
  while(parent&&!seen.has(parent)){
    seen.add(parent);
    const task=versions.find(t=>t.results.some(r=>r.id===parent));
    if(!task)break;
    if(task.batchId===batchId&&!task.input.batchSource)return parent;
    parent=task.sourceResultId;
  }
  return root;
}
