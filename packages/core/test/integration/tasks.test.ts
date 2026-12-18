import { creditLedger, eq, getDb, results, sql, tasks, users } from "@feiai/db";
import { beforeEach, describe, expect, it } from "vitest";
import { AppError, claimTask, completeTask, createTask, failTask, markPending, processTask, recordAttempt, renewTask, findAigcLabel, getStorage, listTasks, retryLater } from "../../src";
import { balance, drain, ledgerSum, seed, taskRow, type Seed } from "./helpers";

let s: Seed;
beforeEach(async () => {
  s = await seed();
});

describe("生成任务", () => {
  it("提交时预扣额度并记账，出图后结果写入存储且带隐式标识", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "scene", ...s.image, productId: s.p1.id, templateId: s.scene.id, aspectRatio: "3:4", count: 2 });
    expect(t).toMatchObject({ status: "queued", cost: 16 });
    expect(t.input.referenceImageKeys).toEqual([s.p1.cutoutImageKey]);
    expect(await balance(s.admin.id)).toBe(984);

    await drain();
    const [done] = await listTasks(s.admin.id);
    expect(done!.status).toBe("succeeded");
    expect(done!.results).toHaveLength(2);
    expect(done!.results[0]).toMatchObject({ type: "image", mime: "image/jpeg", width: 960, height: 1280 });
    const file = await getStorage().get(done!.results[0]!.storageKey!);
    expect(findAigcLabel(file!.data)).toMatchObject({ ContentProducer: "feiAI 测试", ProduceID: done!.results[0]!.id });

    expect(await balance(s.admin.id)).toBe(984);
    expect(await ledgerSum(s.admin.id)).toBe(984);
  });

  it("额度不够时不创建任务，余额不变", async () => {
    const run = () => createTask({ userId: s.member.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 4 });
    await getDb().update(users).set({ creditBalance: 31 }).where(eq(users.id, s.member.id));
    await expect(run()).rejects.toMatchObject({ code: "insufficient_credits" });
    expect(await getDb().select().from(tasks)).toHaveLength(0);
    expect(await balance(s.member.id)).toBe(31);
  });

  it("参数不对时报错（模板和工具不匹配）", async () => {
    await expect(createTask({ userId: s.admin.id, tool: "scene", ...s.image, productId: s.p1.id, templateId: s.white.id, aspectRatio: "1:1", count: 1 })).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it("内容审核失败：不重试，直接失败并退回额度", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "审核测试", aspectRatio: "1:1", count: 1 });
    await drain();
    expect(await taskRow(t.id)).toMatchObject({ status: "failed", errorCode: "content_policy", attempts: 1 });
    expect(await balance(s.admin.id)).toBe(1000);
    expect(await ledgerSum(s.admin.id)).toBe(1000);
    const ledger = await getDb().select().from(creditLedger).where(eq(creditLedger.taskId, t.id));
    expect(ledger.map((l) => [l.reason, l.delta]).sort()).toEqual([
      ["refund", 8],
      ["reserve", -8],
    ]);
  });

  it("failTask 重复调用只退一次", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 1 });
    await failTask(t.id, "a", "upstream");
    await failTask(t.id, "b", "upstream");
    expect(await balance(s.admin.id)).toBe(1000);
    expect((await taskRow(t.id)).error).toBe("a");
  });

  it("图生视频：首帧裁成所选比例，结果带时长和封面", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "video", ...s.video, productId: s.p1.id, templateId: s.push.id, aspectRatio: "3:4", count: 1, duration: 5 });
    expect(t.cost).toBe(2 * 5);
    await drain();
    const [r] = await getDb().select().from(results).where(eq(results.taskId, t.id));
    expect(r).toMatchObject({ type: "video", mime: "video/webm" });
    expect(r!.posterKey).toMatch(/\.poster\.jpg$/);
    expect(await getStorage().get(r!.posterKey!)).not.toBeNull();
  });
});

describe("队列", () => {
  it("续期后不可重领，超时重领后旧 worker 不能再提交、结算或改状态", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 2 });
    await claimTask();
    const [old] = await getDb().update(tasks).set({ lockedAt: sql`date_trunc('milliseconds', now() - interval '6 minutes')` })
      .where(eq(tasks.id, t.id)).returning();
    expect(await renewTask(old!)).toBe(true);
    expect(await claimTask()).toBeNull();
    await getDb().update(tasks).set({ runAfter: sql`now()` }).where(eq(tasks.id, t.id));
    const current = await claimTask();
    expect(current!.lockedAt).not.toEqual(old!.lockedAt);
    expect(await recordAttempt(old!)).toBe(false);
    await markPending(old!, "obsolete", 1000);
    await retryLater(old!, "旧任务", "upstream", 500);
    await failTask(old!, "旧任务", "upstream");
    const file = { data: Buffer.from("test"), mime: "image/png", aigc: false as const };
    await completeTask(old!, [file]);
    expect(await taskRow(t.id)).toMatchObject({ status: "running", providerTaskId: null, attempts: 0, lockedAt: current!.lockedAt });
    expect(await balance(s.admin.id)).toBe(984);

    await Promise.all([completeTask(current!, [file]), completeTask(current!, [file])]);
    expect(await taskRow(t.id)).toMatchObject({ status: "succeeded", cost: 8 });
    expect(await balance(s.admin.id)).toBe(992);
    expect(await ledgerSum(s.admin.id)).toBe(992);
    expect(await getDb().select().from(results)).toHaveLength(1);
  });

  it("异步任务轮询超时后退回额度，不重新提交", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 1 });
    await getDb().update(tasks).set({ startedAt: sql`now() - interval '7 hours'`, providerTaskId: "pending", attempts: 1 }).where(eq(tasks.id, t.id));
    await processTask((await claimTask())!);
    expect(await taskRow(t.id)).toMatchObject({ status: "failed", attempts: 1 });
    expect(await balance(s.admin.id)).toBe(1000);
  });

  it("多个 worker 同时领取，每个任务只被领一次（SKIP LOCKED）", async () => {
    for (let i = 0; i < 6; i++) await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: `x${i}`, aspectRatio: "1:1", count: 1 });
    const claimed = await Promise.all(Array.from({ length: 12 }, () => claimTask()));
    const ids = claimed.flatMap((t) => (t ? [t.id] : []));
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(await claimTask()).toBeNull();
  });

  it("单次生成优先于批量（priority 小的先领）", async () => {
    const low = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "批量", aspectRatio: "1:1", count: 1 });
    await getDb().update(tasks).set({ priority: 10 }).where(eq(tasks.id, low.id));
    const high = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "单次", aspectRatio: "1:1", count: 1 });
    expect((await claimTask())!.id).toBe(high.id);
  });

  it("重试要等到退避时间之后；worker 崩溃留下的锁超时后可以重新领取", async () => {
    const t = await createTask({ userId: s.admin.id, tool: "free", ...s.image, userPrompt: "x", aspectRatio: "1:1", count: 1 });
    const claim = await claimTask();
    await retryLater(claim!, "限流", "rate_limited", 60_000);
    expect(await claimTask()).toBeNull();

    await getDb().update(tasks).set({ runAfter: sql`now()`, status: "running", lockedAt: sql`now() - interval '6 minutes'` }).where(eq(tasks.id, t.id));
    expect((await claimTask())!.id).toBe(t.id);
    // 刚被领走的任务锁是新的，别的 worker 拿不到
    expect(await claimTask()).toBeNull();
  });
});
