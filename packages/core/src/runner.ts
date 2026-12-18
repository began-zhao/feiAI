/**
 * 处理一个已领取的任务：提交或轮询供应商，出图后写入结果；出错时按错误类型重试或失败退额度。
 * worker 进程循环调用它；集成测试和演示数据脚本也直接调用，不用另起进程。
 */
import type { Task } from "@feiai/db";
import { ProviderError } from "./providers/errors";
import { getProvider } from "./providers/registry";
import type { GenerateImageRequest, ReferenceImage, SubmitOutcome } from "./providers/types";
import { getStorage } from "./storage";
import { MAX_ATTEMPTS, completeTask, failTask, markPending, recordAttempt, renewTask, retryLater } from "./tasks";
import { finishVideoFiles, prepareFirstFrame } from "./video";
import { EditInputError, prepareEdit, type PreparedEdit } from "./edit/image";

export type TaskLog = (task: Task, msg: string) => void;

/** 异步任务最多轮询 6 小时，超时后不再重新提交。 */
export const POLL_GRACE_MS = 6 * 60 * 60 * 1000;

/** 第 n 次（从 1 开始）可重试错误之后，等多久再提交。 */
export const retryDelay = (attempts: number) => 2000 * 2 ** (attempts - 1);

async function loadReferences(task: Task): Promise<ReferenceImage[]> {
  const storage = getStorage();
  const refs: ReferenceImage[] = [];
  for (const key of task.input.referenceImageKeys ?? []) {
    const file = await storage.get(key);
    if (file) refs.push(file);
  }
  // 视频生成：按模式准备首帧 / 尾帧 / 全能参考（文生视频无需参考图）
  if (task.tool === "video") {
    const mode = task.input.videoMode ?? "first_frame";
    if (mode === "text_to_video") return [];
    if (mode === "omni_ref") {
      return Promise.all(refs.slice(0, 4).map((r) => prepareFirstFrame(r, task.input.aspectRatio)));
    }
    if (!refs[0]) throw new ProviderError("invalid_request", "首帧图片已被删除");
    return Promise.all(refs.slice(0, mode === "first_last" ? 2 : 1).map((r) => prepareFirstFrame(r, task.input.aspectRatio)));
  }
  return refs;
}

async function loadEdit(task: Task): Promise<PreparedEdit> {
  const edit = task.input.edit;
  if (!edit) throw new EditInputError("缺少编辑参数");
  const storage = getStorage();
  const key = task.input.referenceImageKeys?.[0];
  const source = key ? await storage.get(key) : null;
  if (!source) throw new EditInputError("原图已被删除");
  const mask = edit.maskKey ? await storage.get(edit.maskKey) : null;
  if (edit.maskKey && !mask) throw new EditInputError("蒙版已被删除");
  try {
    return await prepareEdit(edit, source.data, mask?.data);
  } catch (err) {
    if (err instanceof EditInputError) throw err;
    throw new EditInputError(`原图无法处理：${(err as Error).message}`);
  }
}

export async function processTask(task: Task, log: TaskLog = () => {}): Promise<void> {
  const heartbeat = setInterval(() => {
    renewTask(task).catch((err) => log(task, `续期失败：${(err as Error).message}`));
  }, 60_000);
  try {
    await runClaimedTask(task, log);
  } finally {
    clearInterval(heartbeat);
  }
}

async function runClaimedTask(task: Task, log: TaskLog): Promise<void> {
  const startedAt = task.startedAt?.getTime() ?? Date.now();
  if (task.providerTaskId && Date.now() - startedAt >= POLL_GRACE_MS) {
    await failTask(task, "供应商任务轮询超时", "upstream");
    return;
  }
  const provider = await getProvider(task.provider);
  if (!provider) {
    await failTask(task, "模型渠道已被删除或停用", "invalid_request");
    return;
  }

  let outcome: SubmitOutcome | undefined;
  try {
    // 图片编辑：原图转正、缩放，蒙版二值化；结果出来后再贴回原图（见 edit/image.ts）
    const edit = task.tool === "edit" ? await loadEdit(task) : undefined;
    const req: GenerateImageRequest = {
      model: task.model,
      prompt: task.input.prompt,
      aspectRatio: task.input.aspectRatio,
      count: task.input.count,
      seed: task.input.seed,
      references: edit ? [edit.edit.image] : await loadReferences(task),
      ...(task.tool === "video"
        ? { video: { duration: task.input.duration ?? 5, audio: task.input.audio ?? false, mode: task.input.videoMode ?? "first_frame" } }
        : {}),
      ...(edit ? { edit: edit.edit } : {}),
    };
    if (task.providerTaskId) {
      if (!provider.poll) throw new ProviderError("invalid_request", "当前渠道不支持查询已提交的任务");
      outcome = await provider.poll(task.providerTaskId, req);
    } else {
      if (!(await recordAttempt(task))) return;
      log(task, `提交（第 ${task.attempts + 1} 次）`);
      outcome = await provider.submit(req);
    }

    if (outcome.kind === "pending") {
      await markPending(task, outcome.providerTaskId, outcome.pollAfterMs);
      return;
    }
    const files = req.video ? await finishVideoFiles(outcome.files, req.references[0]) : edit ? await edit.finish(outcome.files) : outcome.files;
    await completeTask(task, files);
    log(task, `完成，${outcome.files.length} 个文件`);
  } catch (err) {
    const pe =
      err instanceof ProviderError
        ? err
        : err instanceof EditInputError
          ? new ProviderError("invalid_request", err.message)
          : new ProviderError("upstream", (err as Error).message);
    // 供应商那边的任务还在跑，只是这次查询失败：稍后接着查，而不是重新提交
    const pendingId = outcome?.kind === "pending" ? outcome.providerTaskId : task.providerTaskId;
    if (pendingId && pe.retryable && Date.now() - startedAt < POLL_GRACE_MS) {
      log(task, `查询进度失败（${pe.code}）：${pe.message}，15 秒后再查`);
      await markPending(task, pendingId, 15_000);
      return;
    }
    const attempts = task.attempts + 1;
    // 供应商已经返回结果后，本地处理或保存失败不能触发再次付费生成。
    if (!outcome && !task.providerTaskId && pe.retryable && attempts < MAX_ATTEMPTS) {
      const delay = retryDelay(attempts);
      log(task, `可重试错误（${pe.code}）：${pe.message}，${delay}ms 后重试`);
      await retryLater(task, pe.message, pe.code, delay);
    } else {
      log(task, `失败（${pe.code}）：${pe.message}，已退回额度`);
      await failTask(task, pe.message, pe.code);
    }
  }
}
