/**
 * 生成任务的执行进程。可以起多个实例，任务通过 Postgres 行锁分配，不会重复执行。
 */
import { setTimeout as sleep } from "node:timers/promises";
import { claimTask, processTask } from "@feiai/core";
import { closeDb, loadRootEnv, type Task } from "@feiai/db";

loadRootEnv();

const CONCURRENCY = Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 4));
const IDLE_MS = 800;
let stopping = false;

function log(task: Task, msg: string) {
  console.log(`[${new Date().toISOString()}] ${task.id.slice(0, 8)} ${task.provider}/${task.model} ${msg}`);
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
    // processTask 内部已处理供应商错误；这里兜住数据库等意外错误，任务会在锁超时后被重新领取。
    await processTask(task, log).catch((err) => console.error(`[loop ${n}] 处理任务 ${task.id} 出错`, err));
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
