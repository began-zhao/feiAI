/**
 * 抠图：模型算出前景蒙版 → 缩放回原图尺寸当透明通道 → 裁掉四周多余的透明区域，输出 PNG。
 */
import { availableParallelism } from "node:os";
import sharp from "sharp";
import type { CutoutModel } from "./models";

/** 给用户看的失败原因（会写进商品的 cutoutError）。 */
export class CutoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CutoutError";
  }
}

/** 输入 size×size 的 RGB，输出同尺寸的单通道蒙版（0–255）。 */
export interface Segmenter {
  readonly size: number;
  segment(rgb: Buffer): Promise<Buffer>;
  release(): Promise<void>;
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export function threads(): number {
  const n = Number(process.env.CUTOUT_THREADS);
  if (Number.isInteger(n) && n > 0) return n;
  return Math.max(1, Math.min(4, availableParallelism() - 1));
}

/** onnxruntime 推理。动态加载，只有真正抠图的进程才会载入原生模块。 */
export async function onnxSegmenter(model: CutoutModel, file: string): Promise<Segmenter> {
  const { InferenceSession, Tensor } = await import("onnxruntime-node");
  const session = await InferenceSession.create(file, {
    intraOpNumThreads: threads(),
    // 关掉内存池：抠图是间歇性的，空闲时把内存还给系统
    enableCpuMemArena: false,
    graphOptimizationLevel: "all",
  });
  const S = model.size;
  const input = session.inputNames[0]!;
  const output = model.output === "first" ? session.outputNames[0]! : session.outputNames.at(-1)!;
  return {
    size: S,
    async segment(rgb) {
      let max = 255;
      if (model.scale === "max") {
        max = 1;
        for (const v of rgb) if (v > max) max = v;
      }
      const x = new Float32Array(3 * S * S);
      for (let i = 0; i < S * S; i++) {
        for (let c = 0; c < 3; c++) x[c * S * S + i] = (rgb[i * 3 + c]! / max - MEAN[c]!) / STD[c]!;
      }
      const out = await session.run({ [input]: new Tensor("float32", x, [1, 3, S, S]) });
      const pred = out[output]!.data as Float32Array;
      const mask = Buffer.alloc(S * S);
      if (model.activation === "sigmoid") {
        for (let i = 0; i < S * S; i++) mask[i] = Math.round(255 / (1 + Math.exp(-pred[i]!)));
      } else {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = 0; i < S * S; i++) {
          lo = Math.min(lo, pred[i]!);
          hi = Math.max(hi, pred[i]!);
        }
        const range = hi - lo || 1;
        for (let i = 0; i < S * S; i++) mask[i] = Math.round(((pred[i]! - lo) / range) * 255);
      }
      return mask;
    },
    release: () => session.release(),
  };
}

/**
 * 测试用：和四个角的平均颜色差得多的像素算前景（纯色背景的合成图能抠干净）。
 * CUTOUT_MODEL=mock 时使用，不需要下载模型。
 */
export function mockSegmenter(size = 64): Segmenter {
  return {
    size,
    async segment(rgb) {
      const S = size;
      const corners = [0, S - 1, (S - 1) * S, S * S - 1];
      const bg = [0, 1, 2].map((c) => corners.reduce((sum, i) => sum + rgb[i * 3 + c]!, 0) / 4);
      const mask = Buffer.alloc(S * S);
      for (let i = 0; i < S * S; i++) {
        const d = Math.abs(rgb[i * 3]! - bg[0]!) + Math.abs(rgb[i * 3 + 1]! - bg[1]!) + Math.abs(rgb[i * 3 + 2]! - bg[2]!);
        mask[i] = d > 60 ? 255 : 0;
      }
      return mask;
    },
    release: async () => {},
  };
}

export type CutoutOutput = { kind: "cutout"; png: Buffer; width: number; height: number } | { kind: "already_transparent" };

/** 原图已经有大面积透明（至少 1% 的像素几乎全透明）就不用再抠了。 */
function mostlyTransparent(alpha: Buffer): boolean {
  let clear = 0;
  for (const a of alpha) if (a < 16) clear++;
  return clear >= alpha.length * 0.01;
}

/** 前景太少或几乎全是前景，都算没抠出来。 */
const MIN_FOREGROUND = 0.003;
const MAX_FOREGROUND = 0.995;
/**
 * 模型有把握时，主体内部几乎都是实的（alpha 接近 255），只有边缘半透明；
 * 实像素占可见像素的比例低于这个值，说明模型没分清主体（整排货架、拼图之类），结果会是一张发虚的图。
 * 实测：单品照 85% 以上，货架上一排面包只有 2%。
 */
const MIN_SOLID = 0.3;
/** 裁剪时四周留的边，占长边的比例 */
const PADDING = 0.02;

/**
 * trim：裁到主体（四周留一点边），商品透明图用；图片编辑里的抠图保持原图尺寸，和其他版本对得上。
 */
export async function cutoutImage(data: Buffer, seg: Segmenter, opts: { trim?: boolean } = {}): Promise<CutoutOutput> {
  const trim = opts.trim ?? true;
  // rotate()：按 EXIF 方向转正（手机拍的照片）
  const base = sharp(data, { limitInputPixels: 64_000_000 }).rotate();
  const { data: rgba, info } = await base.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const meta = await sharp(data).metadata();
  if (meta.hasAlpha) {
    const alpha = Buffer.alloc(W * H);
    for (let i = 0; i < W * H; i++) alpha[i] = rgba[i * 4 + 3]!;
    if (mostlyTransparent(alpha)) return { kind: "already_transparent" };
  }

  // 透明通道铺白底再送进模型，避免半透明像素的颜色干扰
  const rgb = await sharp(rgba, { raw: { width: W, height: H, channels: 4 } }).flatten({ background: "#ffffff" }).raw().toBuffer();
  const S = seg.size;
  const input = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
    .resize(S, S, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  const small = await seg.segment(input);
  // 注意：sharp 缩放单通道图默认输出 3 通道，要用 extractChannel 取回一个
  const mask = await sharp(small, { raw: { width: S, height: S, channels: 1 } })
    .resize(W, H, { fit: "fill", kernel: "lanczos3" })
    .extractChannel(0)
    .raw()
    .toBuffer();

  let fg = 0;
  let visible = 0;
  let solid = 0;
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const a = mask[y * W + x]!;
      if (a >= 128) fg++;
      if (a > 15) visible++;
      if (a > 200) solid++;
      if (a > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const ratio = fg / (W * H);
  if (ratio < MIN_FOREGROUND || x1 < 0) throw new CutoutError("没有识别出商品主体，可以换一张背景更干净的图，或手动上传透明图");
  if (ratio > MAX_FOREGROUND) throw new CutoutError("整张图都被识别成了商品，没有分出背景；可以换一张商品周围留白更多的图，或手动上传透明图");
  if (solid < visible * MIN_SOLID) throw new CutoutError("没有分清哪个是商品，抠出来是半透明的；可以换一张只有单个商品的图，或手动上传透明图");

  const pad = Math.round(Math.max(W, H) * PADDING);
  const left = trim ? Math.max(0, x0 - pad) : 0;
  const top = trim ? Math.max(0, y0 - pad) : 0;
  const width = trim ? Math.min(W, x1 + pad + 1) - left : W;
  const height = trim ? Math.min(H, y1 + pad + 1) - top : H;
  // 在 JS 里拼 RGBA 再裁剪：sharp 的操作顺序是固定的（不按调用顺序），joinChannel 和 extract 混用不可靠
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (top + y) * W + (left + x);
      const dst = (y * width + x) * 4;
      out[dst] = rgb[src * 3]!;
      out[dst + 1] = rgb[src * 3 + 1]!;
      out[dst + 2] = rgb[src * 3 + 2]!;
      out[dst + 3] = mask[src]!;
    }
  }
  const png = await sharp(out, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 8 })
    .toBuffer();
  return { kind: "cutout", png, width, height };
}
