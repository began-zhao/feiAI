/**
 * 生成任务的执行进程。可以起多个实例，任务通过 Postgres 行锁分配，不会重复执行。
 * 同时负责商品自动抠图（本地模型，CUTOUT_MODEL=off 关闭）。
 */
import { setTimeout as sleep } from "node:timers/promises";
import { claimCutout, claimTask, processVoiceGrant, startFilmWorker, cutoutEnabled, processTask, registerLocalProvider, releaseBlocked } from "@feiai/core";
import { closeDb, loadRootEnv, type Task } from "@feiai/db";

loadRootEnv();

const CONCURRENCY = Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 4));
const IDLE_MS = 800;
let stopping = false;

function log(task: Task, msg: string) {
  console.log(`[${new Date().toISOString()}] ${task.id.slice(0, 8)} ${task.provider}/${task.model} ${msg}`);
}

async function voiceLoop() {
  while (!stopping) {
    await processVoiceGrant().catch(() => console.warn("处理音色授权失败，请检查数据库迁移和 Worker 配置"));
    await sleep(3000);
  }
}

let nextRecovery = 0;

async function loop(n: number, queue: "generation" | "film" = "generation"): Promise<void> {
  while (!stopping) {
    let task: Task | null = null;
    try {
      if (n === 0 && Date.now() >= nextRecovery) {
        nextRecovery = Date.now() + 60_000;
        // 上游已落库、下游尚未唤醒时进程可能退出。
        await releaseBlocked();
      }
      task = await claimTask(queue);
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

function cutoutLog(msg: string) {
  console.log(`[${new Date().toISOString()}] 抠图 ${msg}`);
}

/** 抠图很吃 CPU 和内存，默认一个 worker 进程只同时处理一张。 */
async function cutoutLoop(): Promise<void> {
  const { prepareCutout, processCutout, releaseSegmenter } = await import("@feiai/cutout");
  while (!stopping) {
    try {
      // 先确保模型文件就绪（第一次会下载，不载入内存）；失败时商品保持排队，过一会再试
      await prepareCutout(cutoutLog);
    } catch (err) {
      console.error(`[抠图] ${err instanceof Error ? err.message : err}，60 秒后重试`);
      await sleep(60_000);
      continue;
    }
    let product = null;
    try {
      product = await claimCutout();
    } catch (err) {
      console.error("[抠图] 领取失败", err);
      await sleep(3000);
      continue;
    }
    if (!product) {
      await sleep(IDLE_MS * 2);
      continue;
    }
    try {
      await processCutout(product, cutoutLog);
    } catch (err) {
      // 模型载入失败：商品已放回排队
      console.error(`[抠图] ${err instanceof Error ? err.message : err}，60 秒后重试`);
      await sleep(60_000);
    }
  }
  await releaseSegmenter();
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  console.log("正在停止 worker，等待当前任务处理完…");
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

const cutout = cutoutEnabled() && process.env.WORKER_CUTOUT !== "off";
if (cutout) {
  // 图片编辑里的「抠图」也由这个 worker 用本机模型处理；没开抠图的 worker 不会领取这类任务
  const { cutoutSubmit } = await import("@feiai/cutout");
  registerLocalProvider((req) => cutoutSubmit(req, cutoutLog));
}
console.log(`feiAI worker 已启动，并发 ${CONCURRENCY}${cutout ? "，自动抠图已开启" : ""}`);
const film = process.env.WORKER_FILM === "on"
  ? await startFilmWorker().catch((err) => {
      console.error("高清合成未启动，请检查 FFmpeg、ffprobe 和数据库迁移", err.message);
    })
  : undefined;
if (film) console.log("高清成片队列已开启，并发 1");
await Promise.all([voiceLoop(), ...Array.from({ length: CONCURRENCY }, (_, i) => loop(i)), ...(cutout ? [cutoutLoop()] : []),
  ...(film ? [loop(CONCURRENCY, "film")] : [])]);
await film?.();
await closeDb();
console.log("worker 已停止");
