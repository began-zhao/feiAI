/**
 * 演示状态：数据集（相当于数据库）+ 模拟 worker 的进度，保存在 IndexedDB。
 *
 * Service Worker 空闲一会儿就会被浏览器停掉，所以每次请求都从内存或 IndexedDB 取状态，
 * 改完立即写回。所有请求串行处理（相当于每个请求一个事务），不会互相覆盖。
 */
import { fetchStatic } from "./files";
import { files, kv } from "./idb";
import { reviveDates, type DemoDataset } from "./dataset";
import type { DemoToken } from "./tokens";

/** 预置结果池里的一张图 / 一条视频：模拟生成时从这里挑 */
export interface PoolItem {
  tool: string;
  templateId: string | null;
  productId: string | null;
  ratio: string;
  type: "image" | "video";
  storageKey: string;
  mime: string | null;
  width: number | null;
  height: number | null;
  posterKey: string | null;
  durationMs: number | null;
}

export interface DemoState {
  productRefs?:Record<string,import("@/lib/types").ProductReference[]>;
  data: DemoDataset;
  books?: import("@/lib/library").Books;
  /** 预置结果池（载入数据集时算好，之后不变） */
  pool: PoolItem[];
  /** 模拟 worker 处理到的时间点（毫秒） */
  clock: number;
  /** 运行中的任务预计完成的时间 */
  finishAt: Record<string, number>;
  /** 同样的条件多次生成时轮流挑不同的预置结果 */
  counters: Record<string, number>;
  /** 编辑任务完成后还没画出来的结果（见 edits.ts 的 renderPending） */
  renders?: { resultId: string; taskId: string; index: number }[];
  /** 新建的 API Token（见 tokens.ts） */
  tokens?: DemoToken[];
}

const STATE_KEY = "state";

let cached: DemoState | null = null;
/** 这次 Service Worker 启动后是否已经检查过数据集版本 */
let checked = false;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetchStatic(url, { cache: "no-cache" });
  if (!res) throw new Error(`演示数据 ${url} 不存在，先执行 pnpm demo:export 导出数据集`);
  return JSON.parse(await res.text(), reviveDates) as T;
}

function buildPool(d: DemoDataset): PoolItem[] {
  const tasks = new Map(d.tasks.map((t) => [t.id, t]));
  const pool: PoolItem[] = [];
  for (const r of d.results) {
    const t = tasks.get(r.taskId);
    if (!t || t.status !== "succeeded" || !r.storageKey || (r.type !== "image" && r.type !== "video")) continue;
    pool.push({
      tool: t.tool,
      templateId: t.input.templateId ?? null,
      productId: t.input.productId ?? null,
      ratio: t.input.aspectRatio,
      type: r.type,
      storageKey: r.storageKey,
      mime: r.mime,
      width: r.width,
      height: r.height,
      posterKey: r.posterKey,
      durationMs: r.durationMs,
    });
  }
  return pool;
}

function normalizeSamples(data: DemoDataset, pool?: PoolItem[]) {
  const cutout = data.models.find(m => m.editOps?.includes("cutout"));
  if (!cutout || cutout.creditsPerImage > 0) {
    if (cutout) cutout.editOps = cutout.editOps?.filter(op => op !== "cutout");
    data.models.push({...data.models[0]!,providerId:"local",providerName:"浏览器演示",name:"本地抠图 · 演示",id:"demo-cutout",tools:["edit"],editOps:["cutout"],creditsPerImage:0});
  }
  // 修正旧样例中香薰蜡烛误用的水杯视频，保留本地精选和批次。
  const candle = data.results.find(r => r.id === "70000001-1111-4111-8111-000000000035");
  if (candle?.storageKey === "results/60000001-1111-4111-8111-000000000098/0.webm") {
    const task = data.tasks.find(t => t.id === candle.taskId);
    const cachedVideo = pool?.find(v => v.productId === task?.input.productId && v.storageKey === candle.storageKey);
    candle.storageKey = "batch-samples/candle.webm";
    candle.posterKey = "batch-samples/candle.webp";
    if (cachedVideo) {
      cachedVideo.storageKey = candle.storageKey;
      cachedVideo.posterKey = candle.posterKey;
    }
  }
  // 早期样例记录的是任务预设的 5 秒，剪辑边界应与交付的视频文件一致。
  for (const item of [...data.results, ...(pool ?? [])]) {
    if (item.type !== "video" || !item.storageKey) continue;
    if (/^samples\/move-(0|2|3|4|7|12|17|23|26)\.mp4$/.test(item.storageKey)) item.durationMs = 6000;
    if (item.storageKey === "results/60000001-1111-4111-8111-000000000098/0.webm") item.durationMs = 2000;
  }
  // 旧演示数据和浏览器中已保存的副本使用逗号分隔主辅色。
  for (const t of data.templates) {
    if (t.swatch?.includes(",")) t.swatch = t.swatch.replace(",", "/");
  }
}

async function seed(): Promise<DemoState> {
  const data = await fetchJson<DemoDataset>("/demo/data.json");
  normalizeSamples(data);
  await files.clear();
  return { data, books:data.books, pool: buildPool(data), clock: Date.now(), finishAt: {}, counters: {} };
}

async function load(): Promise<DemoState> {
  if (cached && checked) return cached;
  const saved = cached ?? (await kv.get<DemoState>(STATE_KEY)) ?? null;
  if (saved) normalizeSamples(saved.data, saved.pool);
  let state = saved;
  if (!checked) {
    try {
      const { version } = await fetchJson<{ version: string }>("/demo/version.json");
      if (!saved || saved.data.version !== version) {
        state = await seed();
        await kv.set(STATE_KEY, state);
      }
      checked = true;
    } catch (err) {
      // 离线时沿用已保存的数据
      if (!saved) throw err;
    }
  }
  cached = state!;
  return cached;
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * 串行访问状态。fn 返回后把状态写回 IndexedDB（只读请求也可能推进了模拟进度）。
 * fn 抛错时丢弃内存里的改动，下次从 IndexedDB 重新读，相当于事务回滚。
 */
export function withState<T>(fn: (s: DemoState) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const s = await load();
    try {
      const out = await fn(s);
      await kv.set(STATE_KEY, s);
      return out;
    } catch (err) {
      cached = null;
      throw err;
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** 恢复初始数据：清掉浏览器里的改动和上传的文件。 */
export function resetState(): Promise<void> {
  const run = queue.then(async () => {
    cached = await seed();
    checked = true;
    await kv.set(STATE_KEY, cached);
  });
  queue = run.catch(() => undefined);
  return run;
}
