/**
 * 模型文件：第一次用到时下载到 CUTOUT_MODEL_DIR（默认 data/models），校验 sha256 后原子改名。
 * 也可以用 CUTOUT_MODEL_PATH 直接指定本地文件（内网部署时手动拷进去）。
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fromRoot } from "@feiai/db";
import { modelUrl, type CutoutModel } from "./models";

export function modelDir(): string {
  return fromRoot(process.env.CUTOUT_MODEL_DIR?.trim() || "data/models");
}

async function sha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex");
}

const exists = (f: string) =>
  stat(f).then(
    (s) => s.isFile(),
    () => false,
  );

const inflight = new Map<string, Promise<string>>();

/** 返回模型文件的本地路径，没有就下载。log 用来打印下载进度。 */
export function ensureModel(model: CutoutModel, log: (msg: string) => void = () => {}): Promise<string> {
  let p = inflight.get(model.id);
  if (!p) {
    p = resolveModel(model, log).finally(() => inflight.delete(model.id));
    inflight.set(model.id, p);
  }
  return p;
}

async function resolveModel(model: CutoutModel, log: (msg: string) => void): Promise<string> {
  const custom = process.env.CUTOUT_MODEL_PATH?.trim();
  if (custom) {
    const file = fromRoot(custom);
    if (!(await exists(file))) throw new Error(`CUTOUT_MODEL_PATH 指定的文件不存在：${file}`);
    return file;
  }

  const dir = modelDir();
  const file = join(dir, `${model.id}.onnx`);
  if (await exists(file)) return file;

  await mkdir(dir, { recursive: true });
  const url = modelUrl(model);
  const tmp = `${file}.${process.pid}.${Date.now()}.part`;
  log(`下载抠图模型 ${model.label}（${(model.bytes / 1e6).toFixed(0)}MB）：${url}`);
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    let got = 0;
    let shown = 0;
    const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
    body.on("data", (chunk: Buffer) => {
      got += chunk.length;
      const pct = Math.floor((got / model.bytes) * 10);
      if (pct > shown && pct < 10) {
        shown = pct;
        log(`  已下载 ${pct * 10}%`);
      }
    });
    await pipeline(body, createWriteStream(tmp));
    const hash = await sha256(tmp);
    if (hash !== model.sha256) throw new Error(`文件校验失败（sha256 ${hash.slice(0, 12)}…，应为 ${model.sha256.slice(0, 12)}…）`);
    await rename(tmp, file);
    log(`抠图模型已保存到 ${file}`);
    return file;
  } catch (err) {
    await rm(tmp, { force: true });
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`抠图模型下载失败：${reason}。可以设置 CUTOUT_MODEL_URL 换下载地址，或手动下载后用 CUTOUT_MODEL_PATH 指定`);
  }
}
