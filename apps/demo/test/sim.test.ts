import type { TaskSpec } from "@feiai/core/task-spec";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DemoDataset } from "../src/sw/dataset";
import { NO_PRESET, advance, cancelStudioTask, enqueueTasks, me, releaseBlocked, resultsOf } from "../src/sw/sim";
import type { DemoState, PoolItem } from "../src/sw/store";

const T0 = new Date("2026-06-01T08:00:00Z").getTime();

function pool(productId: string | null, n: number, over: Partial<PoolItem> = {}): PoolItem[] {
  return Array.from({ length: n }, (_, i) => ({
    tool: "scene",
    templateId: "tpl",
    productId,
    ratio: "1:1",
    type: "image",
    storageKey: `results/${productId}/${over.ratio ?? "1:1"}/${i}.webp`,
    mime: "image/webp",
    width: 800,
    height: 800,
    posterKey: null,
    durationMs: null,
    ...over,
  }));
}

function state(credits = 1000, items: PoolItem[] = pool("P1", 3)): DemoState {
  const data = { meId: "u1", users: [{ id: "u1", creditBalance: credits }], tasks: [], results: [] } as unknown as DemoDataset;
  return { data, pool: items, clock: T0, finishAt: {}, counters: {} };
}

const spec = (over: Partial<TaskSpec> = {}, input: Partial<TaskSpec["input"]> = {}): TaskSpec => ({
  tool: "scene",
  provider: "mock",
  model: "m",
  cost: 10,
  input: { prompt: "p", productId: "P1", templateId: "tpl", aspectRatio: "1:1", count: 1, ...input },
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("演示站的模拟队列", () => {
  it("入队一次性预扣额度；额度不够时一个都不创建", () => {
    const s = state(25);
    enqueueTasks(s, [spec(), spec()]);
    expect(me(s).creditBalance).toBe(5);
    expect(s.data.tasks.map((t) => t.status)).toEqual(["queued", "queued"]);
    expect(() => enqueueTasks(s, [spec()])).toThrow("额度不足，本次需要 10 点");
    expect(s.data.tasks).toHaveLength(2);
  });

  it("并发 4 个，按完成时间推进；关掉页面再回来，进度照算", () => {
    const s = state(1000, pool("P1", 8));
    enqueueTasks(s, Array.from({ length: 6 }, () => spec()));
    advance(s, T0 + 10);
    expect(s.data.tasks.filter((t) => t.status === "running")).toHaveLength(4);
    // 图片单张约 2.6 秒：第一轮完成后，剩下的两个开始跑
    advance(s, T0 + 3000);
    expect(s.data.tasks.filter((t) => t.status === "succeeded")).toHaveLength(4);
    expect(s.data.tasks.filter((t) => t.status === "running")).toHaveLength(2);
    advance(s, T0 + 60_000);
    expect(s.data.tasks.every((t) => t.status === "succeeded")).toBe(true);
    expect(s.clock).toBe(T0 + 60_000);
    // 第二轮在第一轮完成的那一刻开始（同批任务错开 1 毫秒），而不是从 advance 被调用的时刻
    const first = s.data.tasks.slice(0, 2).map((t) => t.finishedAt!.getTime());
    const second = s.data.tasks.slice(4).map((t) => t.startedAt!.getTime());
    expect(second).toEqual(first);
    expect(first).toEqual([T0 + 2600, T0 + 2601]);
  });

  it("同样条件多次生成，轮流给不同的预置结果", () => {
    const s = state();
    enqueueTasks(s, [spec(), spec(), spec()]);
    advance(s, T0 + 60_000);
    const keys = [...resultsOf(s, s.data.tasks.map((t) => t.id)).values()].map((r) => r[0]!.storageKey);
    expect(new Set(keys).size).toBe(3);
  });

  it("比例没有完全对上时放宽条件，但一定是这个商品的图", () => {
    const s = state(1000, [...pool("P1", 1, { ratio: "3:4" }), ...pool("P2", 5)]);
    enqueueTasks(s, [spec({}, { count: 2 })]);
    advance(s, T0 + 60_000);
    const [t] = s.data.tasks;
    expect(t!.status).toBe("succeeded");
    const results = resultsOf(s, [t!.id]).get(t!.id)!;
    expect(results).toHaveLength(2);
    // 只有一张预置图：重复使用，不拿 P2 的图凑数
    expect(results.every((r) => r.storageKey!.startsWith("results/P1/"))).toBe(true);
  });

  it("新商品没有预置结果：失败并退回额度", () => {
    const s = state(100);
    enqueueTasks(s, [spec({}, { productId: "NEW" })]);
    advance(s, T0 + 60_000);
    expect(s.data.tasks[0]).toMatchObject({ status: "failed", errorCode: NO_PRESET });
    expect(me(s).creditBalance).toBe(100);
  });

  it("画布：上游出图后下游转为排队，参考图和签名都填好", () => {
    const s = state();
    const [up] = enqueueTasks(s, [spec({ id: "up" })]);
    enqueueTasks(s, [spec({ id: "down", status: "blocked" }, { refPlan: [{ task: up!.id }] })]);
    advance(s, T0 + 2000);
    expect(s.data.tasks.find((t) => t.id === "down")!.status).toBe("blocked");
    advance(s, T0 + 2700);
    const down = s.data.tasks.find((t) => t.id === "down")!;
    expect(down.status).toBe("running");
    const firstResult = resultsOf(s, ["up"]).get("up")![0]!;
    expect(down.input.referenceImageKeys).toEqual([firstResult.storageKey]);
    expect(down.input.sig).toMatch(/^[0-9a-z]+$/);
  });

  it("上游失败：下游跟着失败，两个都退额度", () => {
    const s = state(100, []);
    const [up] = enqueueTasks(s, [spec({ id: "up" })]);
    enqueueTasks(s, [spec({ id: "down", status: "blocked" }, { refPlan: [{ task: up!.id }] })]);
    expect(me(s).creditBalance).toBe(80);
    advance(s, T0 + 60_000);
    expect(s.data.tasks.map((t) => [t.id, t.status, t.errorCode])).toEqual([
      ["up", "failed", NO_PRESET],
      ["down", "failed", "upstream_failed"],
    ]);
    expect(me(s).creditBalance).toBe(100);
  });

  it("releaseBlocked 按 id 释放：上游早就成功了的任务直接排队", () => {
    const s = state();
    const [up] = enqueueTasks(s, [spec({ id: "up" })]);
    advance(s, T0 + 60_000);
    enqueueTasks(s, [spec({ id: "down", status: "blocked" }, { refPlan: [{ task: up!.id }] })]);
    releaseBlocked(s, { ids: ["down"] }, T0 + 60_000);
    expect(s.data.tasks.find((t) => t.id === "down")!.status).toBe("queued");
  });
});

describe("演示站的图片编辑", () => {
  const edit = (input: Partial<TaskSpec["input"]>): TaskSpec =>
    spec({ tool: "edit", cost: 8 }, { productId: undefined, templateId: undefined, ...input });

  it("编辑任务不挑预置结果：登记要画的图，尺寸按原图和操作估算", () => {
    const s = state();
    const [t] = enqueueTasks(s, [
      edit({ count: 2, referenceImageKeys: ["uploads/u1/a.png"], edit: { op: "outpaint", expand: { top: 0, bottom: 0, left: 0.5, right: 0.5 }, width: 600, height: 400 } }),
    ]);
    vi.advanceTimersByTime(10_000);
    advance(s);
    const rs = resultsOf(s, [t!.id]).get(t!.id)!;
    expect(t!.status).toBe("succeeded");
    expect(rs.map((r) => [r.storageKey, r.width, r.height])).toEqual([
      [`edits/out/${t!.id}-0.jpg`, 1200, 400],
      [`edits/out/${t!.id}-1.jpg`, 1200, 400],
    ]);
    expect(s.renders).toEqual(rs.map((r, index) => ({ resultId: r.id, taskId: t!.id, index })));
  });

  it("放大超过演示上限时按上限估算", () => {
    const s = state();
    const [t] = enqueueTasks(s, [edit({ referenceImageKeys: ["k"], edit: { op: "upscale", scale: 4, width: 2000, height: 1000 } })]);
    vi.advanceTimersByTime(10_000);
    advance(s);
    const [r] = resultsOf(s, [t!.id]).get(t!.id)!;
    expect([r!.width, r!.height]).toEqual([4096, 2048]);
  });

  it("画布里等上游的编辑：上游完成后补上原图和来源", () => {
    const s = state();
    const [up, down] = enqueueTasks(s, [
      spec({ id: "up" }),
      edit({ refPlan: [{ task: "up" }], referenceImageKeys: [], edit: { op: "remove_text" } }),
    ]);
    down!.status = "blocked";
    vi.advanceTimersByTime(10_000);
    advance(s);
    const [src] = resultsOf(s, [up!.id]).get(up!.id)!;
    expect(down!.sourceResultId).toBe(src!.id);
    expect(down!.input.referenceImageKeys).toEqual([src!.storageKey]);
    expect(down!.input.sig).toBeTruthy();
    vi.advanceTimersByTime(10_000);
    advance(s);
    expect(down!.status).toBe("succeeded");
    // 原图尺寸从上游结果里取
    expect(resultsOf(s, [down!.id]).get(down!.id)!.map((r) => [r.width, r.height])).toEqual([[800, 800]]);
  });
});

it("生成记录取消运行中的模拟任务只退一次，不影响批次或其他人的任务", () => {
  const s = state();
  const [task] = enqueueTasks(s, [spec()]);
  advance(s);
  expect(task!.status).toBe("running");
  expect(cancelStudioTask(s, task!.id)).toBe(10);
  expect(cancelStudioTask(s, task!.id)).toBeNull();
  expect(me(s).creditBalance).toBe(1000);
  advance(s, T0 + 60000);
  expect(s.data.results).toHaveLength(0);
  const [batch] = enqueueTasks(s,[spec()],{batchId:"b"});
  const [other] = enqueueTasks(s,[spec()]);
  other!.userId="u2";
  expect(cancelStudioTask(s,batch!.id)).toBeNull();
  expect(cancelStudioTask(s,other!.id)).toBeNull();
  expect(me(s).creditBalance).toBe(980);
});
