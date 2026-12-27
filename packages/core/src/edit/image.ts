/**
 * 图片编辑的图像处理（sharp，只在服务端 / worker 用）。
 *
 * 发给模型前：按 EXIF 转正、铺白底、缩放到模型能接受的尺寸，蒙版二值化并稍微外扩（消除时边缘残影更少）。
 * 拿到结果后：
 * - 消除、局部重绘：只把蒙版（羽化后）区域贴回原图，蒙版外的像素保持原样、分辨率不变。
 *   有的模型（比如 gpt-image）带蒙版也会重画整张图，这一步保证没涂抹的地方不被改动。
 * - 扩图：模型补出的画布上，原图按原样贴回中间（边缘羽化），商品不会被重画变形。
 * - 高清放大：对齐到原图 × 倍数。
 */
import type { TaskEdit } from "@feiai/db";
import type { EditRequest, GeneratedFile, ReferenceImage } from "../providers/types";
import { centerCrop, MAX_UPSCALE_SIDE, expandIsEmpty, expandedSize, type Expand } from "./ops";

type Sharp = typeof import("sharp");
const loadSharp = async (): Promise<Sharp> => (await import("sharp")).default;

/** 发给模型的图：长边不超过这个值，短边不小于 MIN_SEND（百炼要求 512～4096）。 */
const MAX_SEND = 2048;
const MIN_SEND = 512;
/** 扩图、局部重绘结果的长边上限 */
const MAX_OUTPUT = 4096;

export interface Decoded {
  /** 转正后的 RGBA 原始像素 */
  rgba: Buffer;
  width: number;
  height: number;
  hasAlpha: boolean;
}

/** 按 EXIF 转正后的尺寸（浏览器显示的就是这个尺寸）。 */
export async function imageSize(data: Buffer): Promise<{ width: number; height: number }> {
  const sharp = await loadSharp();
  const meta = await sharp(data, { limitInputPixels: 64_000_000 }).metadata();
  const rotated = (meta.orientation ?? 1) >= 5;
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  return rotated ? { width: h, height: w } : { width: w, height: h };
}

export async function decode(data: Buffer): Promise<Decoded> {
  const sharp = await loadSharp();
  const img = sharp(data, { limitInputPixels: 64_000_000 }).rotate();
  const meta = await sharp(data).metadata();
  const { data: rgba, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { rgba, width: info.width, height: info.height, hasAlpha: !!meta.hasAlpha };
}

/** 缩放比例：长边不超过 max，短边尽量不小于 min（两者冲突时以长边为准）。 */
export function fitScale(width: number, height: number, max: number, min: number): number {
  let s = Math.min(1, max / Math.max(width, height));
  if (Math.min(width, height) * s < min) s = Math.min(max / Math.max(width, height), min / Math.min(width, height));
  return s;
}

const dims = (w: number, h: number, s: number) => ({ width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) });

/** 铺白底、缩放到 w×h，输出 JPEG（体积小，base64 后也在供应商的限制内）。 */
async function flatJpeg(src: Decoded, width: number, height: number): Promise<Buffer> {
  const sharp = await loadSharp();
  return sharp(src.rgba, { raw: { width: src.width, height: src.height, channels: 4 } })
    .flatten({ background: "#ffffff" })
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .jpeg({ quality: 93, chromaSubsampling: "4:4:4" })
    .toBuffer();
}

/**
 * 单通道模糊：水平、垂直各做两遍盒式模糊（近似高斯，半径 r）。
 * 不用 sharp 的 blur：它处理单通道图时会走一遍色彩空间转换，纯白区域只剩 251，羽化后原图会透出来。
 */
export function boxBlur(src: Buffer, width: number, height: number, r: number): Buffer {
  const radius = Math.max(1, Math.round(r));
  const a = new Float32Array(src);
  const b = new Float32Array(src.length);
  const pass = (from: Float32Array, to: Float32Array, len: number, lines: number, step: number, stride: number) => {
    const n = radius * 2 + 1;
    for (let l = 0; l < lines; l++) {
      const base = l * stride;
      let sum = 0;
      // 边缘外按边界像素延伸
      for (let i = -radius; i <= radius; i++) sum += from[base + Math.min(len - 1, Math.max(0, i)) * step]!;
      for (let i = 0; i < len; i++) {
        to[base + i * step] = sum / n;
        sum += from[base + Math.min(len - 1, i + radius + 1) * step]! - from[base + Math.max(0, i - radius) * step]!;
      }
    }
  };
  for (let k = 0; k < 2; k++) {
    pass(a, b, width, height, 1, width);
    pass(b, a, height, width, width, 1);
  }
  const out = Buffer.alloc(src.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(a[i]!);

  return out;
}

/**
 * 蒙版：缩放到 w×h，二值化，按 grow 像素外扩。返回单通道原始像素（0 / 255）。
 * 外扩用「模糊后低阈值」实现，效果接近圆形膨胀。
 */
async function binaryMask(mask: Buffer, width: number, height: number, grow: number): Promise<Buffer> {
  const sharp = await loadSharp();
  // 注意：sharp 缩放单通道图默认输出 3 通道，用 extractChannel 取回一个
  let raw = await sharp(mask).flatten({ background: "#000000" }).grayscale().resize(width, height, { fit: "fill" }).extractChannel(0).raw().toBuffer();
  for (let i = 0; i < raw.length; i++) raw[i] = raw[i]! >= 128 ? 255 : 0;
  if (grow > 0) {
    raw = boxBlur(raw, width, height, grow / 2);
    for (let i = 0; i < raw.length; i++) raw[i] = raw[i]! > 24 ? 255 : 0;
  }
  return raw;
}

const maskPng = async (raw: Buffer, width: number, height: number) =>
  (await loadSharp())(raw, { raw: { width, height, channels: 1 } }).toColourspace("b-w").png().toBuffer();

const countOn = (raw: Buffer) => {
  let n = 0;
  for (let i = 0; i < raw.length; i++) if (raw[i]! >= 128) n++;
  return n;
};

export interface PreparedEdit {
  edit: EditRequest;
  /** 把模型返回的图处理成最终结果 */
  finish(files: GeneratedFile[]): Promise<GeneratedFile[]>;
}

export class EditInputError extends Error {}

/**
 * 准备一次编辑：source 是原图文件，mask 是蒙版文件（消除、局部重绘）。
 */
export async function prepareEdit(edit: TaskEdit, source: Buffer, mask?: Buffer): Promise<PreparedEdit> {
  const src = await decode(source);
  const { width: W, height: H } = src;
  const sharp = await loadSharp();

  if (edit.op === "cutout") {
    // 本机抠图：原图原样（保留透明通道、不缩放）
    const png = await sharp(src.rgba, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
    return {
      edit: { op: "cutout", image: { data: png, mime: "image/png" }, width: W, height: H },
      finish: async (files) => files,
    };
  }

  if (edit.op === "upscale") {
    const scale = edit.scale ?? 2;
    // 放大后的长边不超过上限：原图太大时先缩小；太小的图先补到模型能接受的尺寸
    const send = dims(W, H, fitScale(W, H, Math.min(4096, MAX_UPSCALE_SIDE / scale), MIN_SEND));
    const target = dims(send.width, send.height, scale);
    const data = await flatJpeg(src, send.width, send.height);
    return {
      edit: { op: "upscale", image: { data, mime: "image/jpeg" }, width: send.width, height: send.height, scale },
      finish: (files) => Promise.all(files.map((f) => conform(f, target.width, target.height))),
    };
  }

  if (edit.op === "outpaint") {
    const e = edit.expand;
    if (expandIsEmpty(e)) throw new EditInputError("扩图至少要往一个方向扩");
    const full = expandedSize(W, H, e!);
    // 结果长边不超过 MAX_OUTPUT；发给模型的原图（未扩）按 MAX_SEND 缩
    const outScale = Math.min(1, MAX_OUTPUT / Math.max(full.width, full.height));
    const sendScale = fitScale(W, H, MAX_SEND / Math.max(1, Math.max(full.width / W, full.height / H)), Math.min(MIN_SEND, MAX_SEND));
    const send = dims(W, H, sendScale);
    const data = await flatJpeg(src, send.width, send.height);
    return {
      edit: { op: "outpaint", image: { data, mime: "image/jpeg" }, width: send.width, height: send.height, expand: e },
      finish: (files) => Promise.all(files.map((f) => pasteCenter(f, src, e!, outScale))),
    };
  }

  // 消除、局部重绘、指令编辑、去文字：在原图尺寸上编辑
  const s = fitScale(W, H, MAX_SEND, MIN_SEND);
  const send = dims(W, H, s);
  const data = await flatJpeg(src, send.width, send.height);
  const image: ReferenceImage = { data, mime: "image/jpeg" };

  if (edit.op === "erase" || edit.op === "inpaint") {
    if (!mask) throw new EditInputError("缺少蒙版");
    const long = Math.max(send.width, send.height);
    // 消除时多扩一点，盖住物体的阴影和抗锯齿边缘
    const grow = Math.max(3, Math.round(long * (edit.op === "erase" ? 0.012 : 0.006)));
    const raw = await binaryMask(mask, send.width, send.height, grow);
    const on = countOn(raw);
    if (on === 0) throw new EditInputError("没有涂抹要修改的区域");
    if (on > raw.length * 0.97) throw new EditInputError("涂抹的区域太大了，几乎是整张图；整张图修改请用「指令编辑」");
    const sendMask = await maskPng(raw, send.width, send.height);
    return {
      edit: { op: edit.op, image, width: send.width, height: send.height, mask: sendMask },
      finish: (files) => Promise.all(files.map((f) => blendMasked(f, src, raw, send.width, send.height))),
    };
  }

  const ratio = edit.studio?.tool === "light" ? edit.studio.ratio : null;
  return {
    edit: { op: edit.op, image, width: send.width, height: send.height },
    finish: async (files) => {
      if (typeof ratio !== "string" || ratio === "原图") return files;
      return Promise.all(files.map(async file => {
        const image = sharp(file.data);
        const { width, height } = await image.metadata();
        const crop = centerCrop(width, height, ratio);
        const data = await image.extract(crop).keepXmp().png().toBuffer();
        return { ...file, data, mime: "image/png" as const, width: crop.width, height: crop.height };
      }));
    },
  };
}

/** 统一成 w×h（模型返回的尺寸不一定和要求的完全一致）。 */
async function conform(f: GeneratedFile, width: number, height: number): Promise<GeneratedFile> {
  const sharp = await loadSharp();
  const meta = await sharp(f.data).metadata();
  if (meta.width === width && meta.height === height) return { ...f, width, height };
  const data = await sharp(f.data).resize(width, height, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  return { data, mime: "image/png", width, height };
}

/**
 * 局部修改的结果贴回原图：结果缩放到原图尺寸，用羽化后的蒙版做 alpha 叠在原图上。
 * 原图有透明通道时保持透明（蒙版外原样，蒙版内用结果）。
 */
async function blendMasked(f: GeneratedFile, src: Decoded, raw: Buffer, mw: number, mh: number): Promise<GeneratedFile> {
  const sharp = await loadSharp();
  const { width: W, height: H } = src;
  const feather = Math.max(1.5, Math.max(W, H) * 0.004);
  const scaled = mw === W && mh === H ? raw : await sharp(raw, { raw: { width: mw, height: mh, channels: 1 } }).resize(W, H, { fit: "fill" }).toColourspace("b-w").raw().toBuffer();
  const alpha = boxBlur(scaled, W, H, feather);
  const out = await sharp(f.data).rotate().removeAlpha().resize(W, H, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
  const px = Buffer.alloc(W * H * 4);
  for (let i = 0, j = 0; i < W * H; i++, j += 3) {
    const a = alpha[i]! / 255;
    const o = i * 4;
    const sa = src.rgba[o + 3]! / 255;
    // 结果在蒙版内不透明，叠在原图上；透明原图的蒙版外保持透明
    const outA = sa * (1 - a) + a;
    for (let c = 0; c < 3; c++) {
      px[o + c] = outA > 0 ? Math.round((src.rgba[o + c]! * sa * (1 - a) + out[j + c]! * a) / outA) : 0;
    }
    px[o + 3] = Math.round(outA * 255);
  }
  const opaque = !src.hasAlpha;
  const img = sharp(px, { raw: { width: W, height: H, channels: 4 } });
  const data = opaque ? await img.removeAlpha().png().toBuffer() : await img.png().toBuffer();
  return { data, mime: "image/png", width: W, height: H };
}

/** 扩图结果：缩放到扩展后的尺寸，把原图贴回中间，原图边缘向内羽化几像素。 */
async function pasteCenter(f: GeneratedFile, src: Decoded, e: Expand, outScale: number): Promise<GeneratedFile> {
  const sharp = await loadSharp();
  const full = expandedSize(src.width, src.height, e);
  const T = dims(full.width, full.height, outScale);
  const ow = Math.max(1, Math.round(src.width * outScale));
  const oh = Math.max(1, Math.round(src.height * outScale));
  const left = Math.round(full.left * outScale);
  const top = Math.round(full.top * outScale);
  const bg = await sharp(f.data).rotate().removeAlpha().resize(T.width, T.height, { fit: "fill", kernel: "lanczos3" }).raw().toBuffer();
  const orig = await sharp(src.rgba, { raw: { width: src.width, height: src.height, channels: 4 } })
    .flatten({ background: "#ffffff" })
    .resize(ow, oh, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  // 只在扩出去的那几边羽化，没扩的边贴着画布边缘不需要过渡
  const band = Math.max(2, Math.round(Math.max(ow, oh) * 0.01));
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let a = 1;
      if (e.left > 0) a = Math.min(a, (x + 0.5) / band);
      if (e.right > 0) a = Math.min(a, (ow - x - 0.5) / band);
      if (e.top > 0) a = Math.min(a, (y + 0.5) / band);
      if (e.bottom > 0) a = Math.min(a, (oh - y - 0.5) / band);
      a = Math.max(0, Math.min(1, a));
      const o = (y * ow + x) * 3;
      const b = ((y + top) * T.width + (x + left)) * 3;
      for (let c = 0; c < 3; c++) bg[b + c] = Math.round(orig[o + c]! * a + bg[b + c]! * (1 - a));
    }
  }
  const data = await sharp(bg, { raw: { width: T.width, height: T.height, channels: 3 } }).png().toBuffer();
  return { data, mime: "image/png", width: T.width, height: T.height };
}

/**
 * 扩图交给只会局部重绘的模型（gpt-image、Mock）：把原图放进扩大后的画布，
 * 新增区域先用拉伸模糊的原图填上（给模型一点色调参考），蒙版标出新增区域。
 */
export async function outpaintCanvas(edit: EditRequest): Promise<{ image: ReferenceImage; mask: Buffer; width: number; height: number }> {
  const sharp = await loadSharp();
  const full = expandedSize(edit.width, edit.height, edit.expand!);
  const blurred = await sharp(edit.image.data)
    .resize(full.width, full.height, { fit: "fill" })
    .blur(Math.max(8, Math.max(full.width, full.height) / 40))
    .toBuffer();
  const image = await sharp(blurred)
    .composite([{ input: edit.image.data, left: full.left, top: full.top }])
    .jpeg({ quality: 93 })
    .toBuffer();
  const raw = Buffer.alloc(full.width * full.height, 255);
  // 原图区域向内缩一点也算要画的（接缝更自然）
  const inset = Math.max(2, Math.round(Math.max(edit.width, edit.height) * 0.01));
  for (let y = full.top + inset; y < full.top + edit.height - inset; y++) raw.fill(0, y * full.width + full.left + inset, y * full.width + full.left + edit.width - inset);
  return { image: { data: image, mime: "image/jpeg" }, mask: await maskPng(raw, full.width, full.height), width: full.width, height: full.height };
}

/** OpenAI 的蒙版格式：RGBA PNG，透明的地方是要改的区域（和我们的白色相反）。 */
export async function alphaMask(mask: Buffer): Promise<Buffer> {
  const sharp = await loadSharp();
  const { data, info } = await sharp(mask).grayscale().extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const px = Buffer.alloc(info.width * info.height * 4);
  for (let i = 0; i < data.length; i++) px[i * 4 + 3] = data[i]! >= 128 ? 0 : 255;
  return sharp(px, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}
