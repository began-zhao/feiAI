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
  getProvider,
  getStorage,
  markPending,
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
  return refs;
}

async function handle(task: Task): Promise<void> {
  const provider = getProvider(task.provider);
  if (!provider) {
    await failTask(task.id, `供应商 ${task.provider} 未配置`, "invalid_request");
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
    await completeTask(task, outcome.files);
    log(task, `完成，${outcome.files.length} 个文件`);
  } catch (err) {
    const pe = err instanceof ProviderError ? err : new ProviderError("upstream", (err as Error).message);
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
