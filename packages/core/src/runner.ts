/**
 * 处理一个已领取的任务：提交或轮询供应商，出图后写入结果；出错时按错误类型重试或失败退额度。
 * worker 进程循环调用它；集成测试和演示数据脚本也直接调用，不用另起进程。
 */
import { getDb,results,tasks,eq,type Task } from "@feiai/db";
import { renderFilm, FilmInputError } from "./film";
import { speechConfig, speechCost } from "./speech";
import { authorizedVoice } from "./voices";
import { bailianMusic,synthesize,transcribe,pitchShift } from "./providers/speech";
import { ProviderError } from "./providers/errors";
import { getProvider } from "./providers/registry";
import type { GenerateImageRequest, ReferenceImage, SubmitOutcome } from "./providers/types";
import { getStorage } from "./storage";
import { MAX_ATTEMPTS, completeTask,completeTranscript, failTask, markPending, recordAttempt, renewTask, retryLater } from "./tasks";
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
  if (task.provider === "film") {
    if (task.attempts >= MAX_ATTEMPTS) return failTask(task, "合成中断次数过多，请重新导出", "media");
    if (!(await recordAttempt(task))) return;
    const controller = new AbortController();
    const cancel = setInterval(async () => {
      const [active] = await getDb().select({ status: tasks.status, locked: tasks.lockedAt }).from(tasks)
        .where(eq(tasks.id, task.id)).catch(() => [undefined]);
      if (active && (active.status !== "running" || active.locked?.getTime() !== task.lockedAt?.getTime())) controller.abort();
    }, 2000);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60_000)]);
    try {
      const file = await renderFilm(task, signal);
      signal.throwIfAborted();
      await completeTask(task, [file]);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof FilmInputError) return failTask(task, error.message, "invalid");
      const message = signal.aborted ? "合成超时，请缩短时长或减少片段" : "高清合成失败，请检查媒体文件和 Worker 配置";
      log(task, message + " " + (error instanceof Error ? error.message.slice(0, 350) : ""));
      if (task.attempts + 1 < MAX_ATTEMPTS) await retryLater(task, message, "media", retryDelay(task.attempts + 1));
      else await failTask(task, message, "media");
    } finally {
      clearInterval(cancel);
    }
    return;
  }
  if (task.input.speech) {
    const { voice, language, endpoint } = task.input.speech;
    const { role = "配音", seconds } = task.input.speech;
    const custom = role === "配音" && voice.startsWith("managed:");
    const ch = await speechConfig(custom ? "定制音色" : role).catch(() => undefined);
    if (
      !ch ||
      ch.model !== task.model ||
      task.provider !== (ch.channelId || "speech-" + ch.protocol) ||
      ch.endpoint !== endpoint ||
      (role === "配音" && !custom && !ch.voices.includes(voice)) ||
      (role === "配音" ? speechCost(task.input.prompt, ch.price) : ch.price) !== task.cost
    ) {
      await failTask(task, "语音渠道或音色已变更，请重新提交", "invalid_request");
      return;
    }
    const music = role === "配乐" && ch.protocol === "dashscope";
    if (task.attempts && !(music && task.providerTaskId)) {
      await failTask(task, role+"任务中断，未重复请求", "upstream");
      return;
    }
    if (!task.providerTaskId && !(await recordAttempt(task))) return;
    try {
      if (music) {
        const output = await bailianMusic(ch, task.input.prompt, seconds!, task.providerTaskId);
        if (typeof output === "string") await markPending(task, output, 5000);
        else await completeTask(task,[output]);
        return;
      }
      let video;
      if (role === "字幕" || (role === "音效" && task.sourceResultId)) {
        const [source] = await getDb().select().from(results).where(eq(results.id, task.sourceResultId!));
        if (!source?.storageKey || !(source.type === "video" || (role === "字幕" && source.type === "audio")))
          throw Error("素材已失效");
        const file = await getStorage().get(source.storageKey, { start: 0, end: 24 * 1024 * 1024 });
        if (!file || (file.range?.size ?? file.data.length) > 24 * 1024 * 1024) throw Error("素材已失效或超过 24 MB");
        if (role === "字幕") {
          const segments = await transcribe(ch, file);
          await completeTranscript(task, JSON.stringify(segments));
          return;
        }
        if (ch.protocol !== "dashscope") throw Error("音效渠道不支持视频参考");
        video = file;
      }
      const remote = custom ? await getDb().transaction(tx => authorizedVoice(tx, ch, task.userId, task.canvasId, task.input.speech!, task.id)) : undefined;
      if (custom && !remote)
        return failTask(task,"音色授权已失效，已退回点数","invalid_request");
      const audio = await synthesize(remote ? {...ch,voices:[remote]} : ch,
        task.input.prompt, remote ?? voice, language, role, seconds, { video, mood: task.input.speech.mood });
      const pitch = task.input.speech.pitch;
      await completeTask(task, [pitch ? await pitchShift(audio, pitch) : audio]);
    } catch (error) {
      // 仅已受理的异步配乐可以重查，提交失败时不能再次发起计费请求。
      if (music && task.providerTaskId && (error instanceof ProviderError ? error.retryable :
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError" || error.message === "fetch failed"))) {
        await markPending(task,task.providerTaskId,15000);
        return;
      }
      if (error instanceof ProviderError) return failTask(task,error.message,error.code);
      await failTask(
        task,
        role === "配乐" || role === "音效" ? role + "生成失败，请核对渠道权限、返回格式和时长" :
        role === "字幕" ? "字幕识别失败，请检查音轨、大小和分段时间戳支持" : "语音合成失败，请检查渠道、模型和音色",
        "upstream",
      );
    }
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
