/**
 * 模拟任务队列，对应 packages/core/src/tasks.ts 和 apps/worker：
 * 预扣额度 → queued（画布里等上游的先是 blocked）→ running → succeeded / failed（失败退额度），
 * 上游完成后释放下游。worker 并发 4 个，生成「结果」是从预置结果池里按条件挑选，不调用任何模型。
 *
 * 用离散事件推进：每次请求时把模拟时钟推进到当前时间，按完成时间依次处理。
 * 所以关掉页面再回来，进度和真的在后台跑一样。
 */
import { savedTaskSignature } from "@feiai/core/canvas-graph";
import { editOutputSize } from "@feiai/core/edit-ops";
import { AppError, type TaskSpec } from "@feiai/core/task-spec";
import type { Result, Task, TaskInput, TaskRefSlot } from "@feiai/db";
import type { DemoState, PoolItem } from "./store";

const CONCURRENCY = 4;
/** 演示里没有对应预置结果时的错误码，界面上显示的说明见 api.ts 的 taskView */
export const NO_PRESET = "demo_no_preset";

export type TaskWithResults = Task & { results: Result[] };

// ---------------------------------------------------------------- 查询

export function resultsOf(s: DemoState, taskIds: Iterable<string>): Map<string, Result[]> {
  const ids = new Set(taskIds);
  const by = new Map<string, Result[]>();
  for (const r of s.data.results) {
    if (!ids.has(r.taskId)) continue;
    by.set(r.taskId, [...(by.get(r.taskId) ?? []), r]);
  }
  for (const list of by.values()) list.sort((a, b) => a.index - b.index);
  return by;
}

/** 对应 listTasksWhere：按创建时间倒序，带上结果。 */
export function tasksWhere(s: DemoState, pred: (t: Task) => boolean, limit?: number): TaskWithResults[] {
  const rows = s.data.tasks.filter(pred).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const page = limit ? rows.slice(0, limit) : rows;
  const res = resultsOf(
    s,
    page.map((t) => t.id),
  );
  return page.map((t) => ({ ...t, results: res.get(t.id) ?? [] }));
}

export function me(s: DemoState) {
  const u = s.data.users.find((x) => x.id === s.data.meId);
  if (!u) throw new Error("演示数据里没有登录账号");
  return u;
}

// ---------------------------------------------------------------- 入队

/** 对应 enqueueTasks：一次性预扣全部额度，不够时一个都不创建。 */
export function enqueueTasks(
  s: DemoState,
  specs: TaskSpec[],
  opts: { batchId?: string; canvasId?: string; priority?: number } = {},
): Task[] {
  const user = me(s);
  const total = specs.reduce((n, x) => n + x.cost, 0);
  if (user.creditBalance < total) throw new AppError("insufficient_credits", `额度不足，本次需要 ${total} 点`);
  user.creditBalance -= total;

  // 同一次提交的任务按顺序错开 1 毫秒，排序稳定
  const base = Date.now();
  const rows = specs.map(
    (x, i): Task => ({
      id: x.id ?? crypto.randomUUID(),
      userId: user.id,
      tool: x.tool,
      provider: x.provider,
      model: x.model,
      status: x.status ?? "queued",
      sourceResultId: x.sourceResultId ?? null,
      apiTokenId: null,
      batchId: opts.batchId ?? null,
      canvasId: opts.canvasId ?? null,
      priority: opts.priority ?? 0,
      input: x.input,
      cost: x.cost,
      providerTaskId: null,
      error: null,
      errorCode: null,
      attempts: 0,
      runAfter: new Date(base + i),
      lockedAt: null,
      createdAt: new Date(base + i),
      startedAt: null,
      finishedAt: null,
    }),
  );
  s.data.tasks.push(...rows);
  return rows;
}

// ---------------------------------------------------------------- 完成 / 失败

export function cancelStudioTask(s: DemoState, taskId: string) {
  const t = s.data.tasks.find(t => t.id === taskId && t.userId === s.data.meId);
  if (!t || t.canvasId || t.batchId || t.apiTokenId || (t.status !== "queued" && t.status !== "running")) return null;
  t.status = "canceled";
  t.lockedAt = null;
  t.finishedAt = new Date();
  delete s.finishAt[t.id];
  me(s).creditBalance += t.cost;
  return t.cost;
}

function failTask(s: DemoState, t: Task, error: string, code: string, at: number) {
  if (t.status !== "blocked" && t.status !== "queued" && t.status !== "running") return;
  t.status = "failed";
  t.error = error;
  t.errorCode = code;
  t.lockedAt = null;
  t.finishedAt = new Date(at);
  delete s.finishAt[t.id];
  const user = s.data.users.find((u) => u.id === t.userId);
  if (user) user.creditBalance += t.cost;
  releaseBlocked(s, { dependsOn: t.id }, at);
}

const mediaOf = (tool: string) => (tool === "video" ? "video" : "image");

/**
 * 按条件从预置结果池里挑结果：越接近越优先（同工具 + 模板 + 商品 + 比例 → 逐级放宽）。
 * 有商品时一定是这个商品的图，不会拿别的商品的图冒充。
 */
function pickResults(s: DemoState, t: Task): PoolItem[] {
  const media = mediaOf(t.tool);
  const { templateId = null, aspectRatio } = t.input;
  let productId = t.input.productId ?? null;
  // 跨组图生图只连接上游作品时，按来源商品匹配预置图，不改变正式任务的输入或签名。
  const ref = t.input.refPlan?.length === 1 ? t.input.refPlan[0] : undefined;
  if (!productId && t.canvasId && t.tool === "free" && ref && "resultId" in ref && ref.resultId) {
    const source = s.data.results.find((r) => r.id === ref.resultId);
    productId = s.data.tasks.find((task) => task.id === source?.taskId)?.input.productId ?? null;
  }
  const same = (p: PoolItem) => p.type === media && p.productId === productId;
  const tiers: [string, (p: PoolItem) => boolean][] = productId
    ? [
        ["tpr", (p) => same(p) && p.tool === t.tool && p.templateId === templateId && p.ratio === aspectRatio],
        ["tp", (p) => same(p) && p.tool === t.tool && p.templateId === templateId],
        ["t", (p) => same(p) && p.tool === t.tool],
        // 自由生成带商品：这个商品的任意图片；视频演示兜底：池中任意视频素材
        ...(t.tool === "free" ? ([["any", same]] as [string, (p: PoolItem) => boolean][]) : []),
        ...(t.tool === "video" ? ([["any-video", (p: PoolItem) => p.type === "video"]] as [string, (p: PoolItem) => boolean][]) : []),
      ]
    : [
        ["tr", (p) => p.type === media && !p.productId && p.tool === t.tool && p.templateId === templateId && p.ratio === aspectRatio],
        ["t", (p) => p.type === media && !p.productId && p.tool === t.tool && p.templateId === templateId],
        ["any", (p) => p.type === media && !p.productId && p.tool === t.tool],
        ...(t.tool === "video" ? ([["any-video", (p: PoolItem) => p.type === "video"]] as [string, (p: PoolItem) => boolean][]) : []),
      ];

  const out: PoolItem[] = [];
  const used = new Set<string>();
  for (const [name, match] of tiers) {
    const cands = [...new Map(s.pool.filter((p) => match(p) && !used.has(p.storageKey)).map((p) => [p.storageKey, p])).values()];
    if (cands.length === 0) continue;
    const key = `${name}|${t.tool}|${productId}|${templateId}|${aspectRatio}`;
    let c = s.counters[key] ?? 0;
    while (out.length < t.input.count && cands.length) {
      const p = cands.splice(c % cands.length, 1)[0]!;
      used.add(p.storageKey);
      out.push(p);
      c++;
    }
    s.counters[key] = c;
    if (out.length >= t.input.count) break;
  }
  // 预置结果不够时重复使用已挑到的
  for (let i = 0; out.length > 0 && out.length < t.input.count; i++) out.push(out[i]!);
  return out;
}

/** 演示里编辑结果的边长上限（浏览器内存有限）；正式版是 8192 */
export const DEMO_MAX_SIDE = 4096;

/** 编辑任务：结果在浏览器里画（edits.ts 的 renderPending），这里先登记，尺寸按原图估算。 */
function completeEdit(s: DemoState, t: Task, at: number) {
  const e = t.input.edit!;
  let width: number | null = null;
  let height: number | null = null;
  const src = t.input.refPlan?.[0] ?? null;
  const known =
    e.width && e.height
      ? { width: e.width, height: e.height }
      : src && "resultId" in src
        ? s.data.results.find((r) => r.id === src.resultId)
        : undefined;
  if (known?.width && known.height) {
    const out = editOutputSize(e.op, known.width, known.height, { expand: e.expand, scale: e.scale });
    const k = Math.min(1, DEMO_MAX_SIDE / Math.max(out.width, out.height));
    width = Math.round(out.width * k);
    height = Math.round(out.height * k);
  }
  s.renders ??= [];
  for (let i = 0; i < t.input.count; i++) {
    const id = crypto.randomUUID();
    s.data.results.push({
      id,
      taskId: t.id,
      index: i,
      type: "image",
      storageKey: `edits/out/${t.id}-${i}.${e.op==="cutout"?"png":"jpg"}`,
      mime: "image/jpeg",
      width,
      height,
      posterKey: null,
      durationMs: null,
      text: null,
      favorite: false,
      picked: false,
      createdAt: new Date(at + i),
    });
    s.renders.push({ resultId: id, taskId: t.id, index: i });
  }
  t.status = "succeeded";
  t.lockedAt = null;
  t.finishedAt = new Date(at);
  delete s.finishAt[t.id];
  releaseBlocked(s, { dependsOn: t.id }, at);
}

function completeTask(s: DemoState, t: Task, at: number) {
  if (t.tool === "edit") return completeEdit(s, t, at);
  const picked = pickResults(s, t);
  if (picked.length === 0) {
    failTask(s, t, "演示站只有预置的示例结果，没有这个商品和模板组合的结果", NO_PRESET, at);
    return;
  }
  picked.forEach((p, i) =>
    s.data.results.push({
      id: crypto.randomUUID(),
      taskId: t.id,
      index: i,
      type: p.type,
      storageKey: p.storageKey,
      mime: p.mime,
      width: p.width,
      height: p.height,
      posterKey: p.posterKey,
      durationMs: p.durationMs,
      text: null,
      favorite: false,
      picked: false,
      createdAt: new Date(at + i),
    }),
  );
  t.status = "succeeded";
  t.lockedAt = null;
  t.finishedAt = new Date(at);
  t.error = null;
  t.errorCode = null;
  delete s.finishAt[t.id];
  releaseBlocked(s, { dependsOn: t.id }, at);
}

/** 对应 core 的 releaseBlocked：上游都成功就填好参考图、算签名、转为 queued；有上游失败就跟着失败。 */
export function releaseBlocked(s: DemoState, filter: { dependsOn: string } | { ids: string[] }, at = Date.now()) {
  const blocked = s.data.tasks.filter(
    (t) =>
      t.status === "blocked" &&
      ("ids" in filter ? filter.ids.includes(t.id) : (t.input.refPlan ?? []).some((x) => "task" in x && x.task === filter.dependsOn)),
  );
  if (blocked.length === 0) return;
  const byId = new Map(s.data.tasks.map((t) => [t.id, t]));
  const first = new Map<string, Result>();
  for (const r of s.data.results) if (r.index === 0) first.set(r.taskId, r);

  for (const t of blocked) {
    if (t.status !== "blocked") continue;
    const plan = t.input.refPlan ?? [];
    const waiting = plan.flatMap((x) => ("task" in x ? [x.task] : []));
    const broken = waiting.some((id) => {
      const st = byId.get(id)?.status;
      return !st || st === "failed" || st === "canceled" || (st === "succeeded" && !first.get(id)?.storageKey);
    });
    if (broken) {
      failTask(s, t, "上游节点没有生成成功", "upstream_failed", at);
      continue;
    }
    if (!waiting.every((id) => byId.get(id)?.status === "succeeded")) continue;

    const resolved: TaskRefSlot[] = plan.map((x) => {
      if (!("task" in x)) return x;
      const r = first.get(x.task)!;
      return { key: r.storageKey!, resultId: r.id };
    });
    const input: TaskInput = {
      ...t.input,
      refPlan: resolved,
      referenceImageKeys: resolved.map((x) => ("key" in x ? x.key : "")),
      sig: savedTaskSignature(t, resolved),
    };
    t.input = input;
    // 编辑任务的原图来自上游节点：补上来源，编辑记录才能串起来
    const src = resolved[0];
    if (t.tool === "edit" && src && "resultId" in src && src.resultId) t.sourceResultId = src.resultId;
    t.status = "queued";
    t.runAfter = new Date(at);
  }
}

// ---------------------------------------------------------------- 推进

/** 模拟的生成耗时：图片 3 秒左右，每多一张加 0.4 秒；视频 8～10 秒。带一点随机，看起来更自然。 */
function duration(t: Task): number {
  const jitter = Math.random() * 1200;
  if (t.tool === "video") return 7800 + (t.input.duration === 10 ? 1500 : 0) + jitter;
  return 2600 + (t.input.count - 1) * 400 + jitter;
}

/** 把模拟时钟推进到 now：依次开始排队的任务、完成到点的任务（完成时释放下游）。 */
export function advance(s: DemoState, now = Date.now()) {
  let clock = s.clock;
  for (;;) {
    const running = s.data.tasks.filter((t) => t.status === "running");
    if (running.length < CONCURRENCY) {
      const queued = s.data.tasks
        .filter((t) => t.status === "queued" && t.runAfter.getTime() <= now)
        .sort((a, b) => a.priority - b.priority || a.runAfter.getTime() - b.runAfter.getTime());
      for (const t of queued.slice(0, CONCURRENCY - running.length)) {
        const start = Math.max(clock, t.runAfter.getTime());
        t.status = "running";
        t.startedAt = new Date(start);
        t.lockedAt = new Date(start);
        t.attempts = 1;
        s.finishAt[t.id] = start + duration(t);
        running.push(t);
      }
    }
    const next = running.map((t) => ({ t, at: s.finishAt[t.id] ?? now })).sort((a, b) => a.at - b.at)[0];
    if (!next || next.at > now) break;
    clock = Math.max(clock, next.at);
    completeTask(s, next.t, next.at);
  }
  // 之后排队的任务 runAfter 都不早于 now；占满的槽位要等到比 now 晚的完成事件才会空出来
  s.clock = Math.max(clock, now);
}
