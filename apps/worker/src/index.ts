/**
 * 生成任务的执行进程。可以起多个实例，任务通过 Postgres 行锁分配，不会重复执行。
 */
import { setTimeout as sleep } from "node:timers/promises";
import {
  MAX_ATTEMPTS,
  ProviderError,
  claimTask,
  completeTask,
  failTask,
  finishVideoFiles,
  getProvider,
  getStorage,
  markPending,
  prepareFirstFrame,
  recordAttempt,
  retryLater,
  type GenerateImageRequest,
  type ReferenceImage,
  type SubmitOutcome,
} from "@feiai/core";
import { closeDb, loadRootEnv, type Task } from "@feiai/db";

loadRootEnv();

const CONCURRENCY = Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 4));
const IDLE_MS = 800;
let stopping = false;

function log(task: Task, msg: string) {
  console.log(`[${new Date().toISOString()}] ${task.id.slice(0, 8)} ${task.provider}/${task.model} ${msg}`);
}

async function loadReferences(task: Task): Promise<ReferenceImage[]> {
  const storage = getStorage();
  const refs: ReferenceImage[] = [];
  for (const key of task.input.referenceImageKeys ?? []) {
    const file = await storage.get(key);
    if (file) refs.push(file);
  }
  // 图生视频：首帧按所选比例裁好、铺白底，各家模型出来的比例一致，封面也用它
  if (task.tool === "video") {
    if (!refs[0]) throw new ProviderError("invalid_request", "首帧图片已被删除");
    return [await prepareFirstFrame(refs[0], task.input.aspectRatio)];
  }
  return refs;
}

/** 轮询供应商时遇到网络问题，在这个时间内继续轮询（不重新提交，避免重复扣费）。 */
const POLL_GRACE_MS = 6 * 60 * 60 * 1000;

async function handle(task: Task): Promise<void> {
  const provider = await getProvider(task.provider);
  if (!provider) {
    await failTask(task.id, "模型渠道已被删除或停用", "invalid_request");
    return;
  }

  try {
    const req: GenerateImageRequest = {
      model: task.model,
      prompt: task.input.prompt,
      aspectRatio: task.input.aspectRatio,
      count: task.input.count,
      seed: task.input.seed,
      references: await loadReferences(task),
      ...(task.tool === "video" ? { video: { duration: task.input.duration ?? 5, audio: task.input.audio ?? false } } : {}),
    };
    let outcome: SubmitOutcome;
    if (task.providerTaskId && provider.poll) {
      outcome = await provider.poll(task.providerTaskId, req);
    } else {
      await recordAttempt(task.id);
      log(task, `提交（第 ${task.attempts + 1} 次）`);
      outcome = await provider.submit(req);
    }

    if (outcome.kind === "pending") {
      await markPending(task.id, outcome.providerTaskId, outcome.pollAfterMs);
      return;
    }
    const files = req.video ? await finishVideoFiles(outcome.files, req.references[0]) : outcome.files;
    await completeTask(task, files);
    log(task, `完成，${outcome.files.length} 个文件`);
  } catch (err) {
    const pe = err instanceof ProviderError ? err : new ProviderError("upstream", (err as Error).message);
    // 供应商那边的任务还在跑，只是这次查询失败：稍后接着查，而不是重新提交
    const startedAt = task.startedAt?.getTime() ?? Date.now();
    if (task.providerTaskId && pe.retryable && Date.now() - startedAt < POLL_GRACE_MS) {
      log(task, `查询进度失败（${pe.code}）：${pe.message}，15 秒后再查`);
      await markPending(task.id, task.providerTaskId, 15_000);
      return;
    }
    const attempts = task.attempts + (task.providerTaskId ? 0 : 1);
    if (pe.retryable && attempts < MAX_ATTEMPTS) {
      const delay = 2000 * 2 ** (attempts - 1);
      log(task, `可重试错误（${pe.code}）：${pe.message}，${delay}ms 后重试`);
      await retryLater(task.id, pe.message, pe.code, delay);
    } else {
      log(task, `失败（${pe.code}）：${pe.message}，已退回额度`);
      await failTask(task.id, pe.message, pe.code);
    }
  }
}

async function loop(n: number): Promise<void> {
  while (!stopping) {
    let task: Task | null = null;
    try {
      task = await claimTask();
    } catch (err) {
      console.error(`[loop ${n}] 领取任务失败`, err);
      await sleep(3000);
      continue;
    }
    if (!task) {
      await sleep(IDLE_MS);
      continue;
    }
    // handle 内部已处理供应商错误；这里兜住数据库等意外错误，任务会在锁超时后被重新领取。
    await handle(task).catch((err) => console.error(`[loop ${n}] 处理任务 ${task.id} 出错`, err));
  }
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log("正在停止 worker，等待当前任务处理完…");
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log(`feiAI worker 已启动，并发 ${CONCURRENCY}`);
await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => loop(i)));
await closeDb();
console.log("worker 已停止");
