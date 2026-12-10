/**
 * 商品自动抠图（worker 用）。模型在第一次抠图时载入，空闲一段时间后释放内存。
 * 网站进程不依赖这个包：网站只把商品标成「排队中」，worker 领取后在这里处理。
 */
import { ProviderError, finishCutout, getStorage, requeueCutout, type GenerateImageRequest, type SubmitOutcome } from "@feiai/core";
import type { Product } from "@feiai/db";
import { randomUUID } from "node:crypto";
import { ensureModel } from "./download";
import { CutoutError, cutoutImage, mockSegmenter, onnxSegmenter, type Segmenter } from "./engine";
import { CUTOUT_MODELS, configuredModel } from "./models";

export { CUTOUT_MODELS, DEFAULT_CUTOUT_MODEL, configuredModel, modelUrl, type CutoutModel } from "./models";
export { CutoutError, cutoutImage, mockSegmenter, onnxSegmenter, threads, type CutoutOutput, type Segmenter } from "./engine";
export { ensureModel, modelDir } from "./download";

type Log = (msg: string) => void;

const IDLE_RELEASE_MS = 5 * 60_000;
let engine: Promise<Segmenter> | null = null;
let idleTimer: NodeJS.Timeout | null = null;

/** 载入当前配置的模型（需要时先下载）。失败时下次调用会重试。 */
export function getSegmenter(log: Log = () => {}): Promise<Segmenter> {
  if (idleTimer) clearTimeout(idleTimer);
  if (!engine) {
    engine = (async () => {
      const id = configuredModel();
      if (id === "off") throw new Error("自动抠图已关闭（CUTOUT_MODEL=off）");
      if (id === "mock") return mockSegmenter();
      const model = CUTOUT_MODELS[id]!;
      const file = await ensureModel(model, log);
      const started = Date.now();
      const seg = await onnxSegmenter(model, file);
      log(`抠图模型 ${model.label} 已载入（${Date.now() - started}ms）`);
      return seg;
    })();
    engine.catch(() => {
      engine = null;
    });
  }
  return engine;
}

let prepared: Promise<void> | null = null;

/**
 * 确认模型文件就绪（需要时下载），但不载入内存。worker 领取任务前调用：
 * 下载失败时商品保持排队，不会被领取后卡住。
 */
export function prepareCutout(log: Log = () => {}): Promise<void> {
  if (!prepared) {
    prepared = (async () => {
      const id = configuredModel();
      if (id === "off") throw new Error("自动抠图已关闭（CUTOUT_MODEL=off）");
      if (id !== "mock") await ensureModel(CUTOUT_MODELS[id]!, log);
    })();
    prepared.catch(() => {
      prepared = null;
    });
  }
  return prepared;
}

/** 一段时间没有抠图任务就释放模型占用的内存，下次用到再载入。 */
function scheduleRelease(log: Log) {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const current = engine;
    engine = null;
    void current?.then((s) => s.release()).then(() => log("抠图模型空闲，已释放内存"), () => {});
  }, IDLE_RELEASE_MS);
  idleTimer.unref();
}

export async function releaseSegmenter(): Promise<void> {
  if (idleTimer) clearTimeout(idleTimer);
  const current = engine;
  engine = null;
  await current?.then((s) => s.release()).catch(() => {});
}

/**
 * 处理一个已领取（claimCutout）的商品。模型载入失败时把商品放回排队并抛出，由调用方决定等多久再试；
 * 单张图的问题记为抠图失败。
 */
export async function processCutout(product: Product, log: Log = () => {}): Promise<"done" | "failed" | "stale"> {
  let seg: Segmenter;
  try {
    seg = await getSegmenter(log);
  } catch (err) {
    await requeueCutout(product);
    throw err;
  }
  try {
    const key = product.originalImageKey;
    const file = key ? await getStorage().get(key) : null;
    if (!key || !file) {
      const saved = await finishCutout(product, { error: "原图不存在" });
      return saved ? "failed" : "stale";
    }
    const started = Date.now();
    const out = await cutoutImage(file.data, seg);
    let resultKey = key;
    if (out.kind === "cutout") {
      resultKey = `products/${product.id}/cutout-${randomUUID().slice(0, 8)}.png`;
      await getStorage().put(resultKey, out.png, "image/png");
    }
    const saved = await finishCutout(product, { key: resultKey });
    log(`${product.sku} 抠图${out.kind === "cutout" ? "完成" : "跳过（原图已是透明底）"}，${Date.now() - started}ms${saved ? "" : "（期间换了图，结果作废）"}`);
    return saved ? "done" : "stale";
  } catch (err) {
    const message = err instanceof CutoutError ? err.message : `抠图出错：${err instanceof Error ? err.message : String(err)}`;
    if (err instanceof CutoutError) log(`${product.sku} 抠图失败：${message}`);
    else console.error(`商品 ${product.sku} 抠图出错`, err);
    const saved = await finishCutout(product, { error: message });
    return saved ? "failed" : "stale";
  } finally {
    scheduleRelease(log);
  }
}

/**
 * 图片编辑里的「抠图」（本机供应商 local 的实现，worker 启动时用 registerLocalProvider 注册）。
 * 原图已经有大面积透明时原样返回。结果不是生成式模型的产物，不写 AI 生成标识。
 */
export async function cutoutSubmit(req: GenerateImageRequest, log: Log = () => {}): Promise<SubmitOutcome> {
  if (req.edit?.op !== "cutout") throw new ProviderError("invalid_request", "本机只支持抠图");
  const seg = await getSegmenter(log).catch((err: Error) => {
    // 模型下载 / 载入失败：可以重试
    throw new ProviderError("upstream", `抠图模型载入失败：${err.message}`);
  });
  try {
    // 编辑器里的抠图保持原图尺寸（不裁到主体），和其他版本、对比视图对得上
    const out = await cutoutImage(req.edit.image.data, seg, { trim: false });
    const data = out.kind === "cutout" ? out.png : req.edit.image.data;
    const size = out.kind === "cutout" ? { width: out.width, height: out.height } : { width: req.edit.width, height: req.edit.height };
    return { kind: "done", files: [{ data, mime: "image/png", ...size, aigc: false }] };
  } catch (err) {
    if (err instanceof CutoutError) throw new ProviderError("invalid_request", err.message);
    throw err;
  } finally {
    scheduleRelease(log);
  }
}
