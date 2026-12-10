import { outpaintCanvas } from "../edit/image";
import { EDIT_META, editOpsFor } from "../edit/ops";
import { muxWebm, vp8FromWebp } from "../video/webm";
import { ProviderError } from "./errors";
import type { AspectRatio, GenerateImageRequest, GeneratedFile, ImageProvider, SubmitOutcome } from "./types";

/**
 * 不需要任何 Key 的演示供应商：模拟排队和异步生成，返回 JPEG 示意图（先画 SVG 再栅格化，和真实供应商一样是位图）。
 * 图生视频返回 WebM：首帧缓慢推近，叠一道扫光和进度条（同样不需要 ffmpeg）。
 * 提示词里包含「审核测试」时会模拟内容审核失败，方便演示失败与退额度流程。
 * 环境变量 MOCK_DELAY_MS 可以固定模拟的生成耗时（测试和脚本里设成 0）。
 */
export const mockProvider: ImageProvider = {
  id: "mock",
  name: "Mock（演示）",
  models: [
    {
      id: "mock-image",
      name: "Mock 示意图",
      tools: ["scene", "white_bg", "free", "edit"],
      creditsPerImage: 8,
      supportsReference: true,
      editOps: editOpsFor("mock", "mock-image"),
    },
    {
      id: "mock-video",
      name: "Mock 示意视频",
      tools: ["video"],
      creditsPerImage: 2,
      supportsReference: true,
    },
  ],

  async submit(req) {
    if (req.prompt.includes("审核测试")) {
      throw new ProviderError("content_policy", "Mock：模拟内容审核未通过");
    }
    return { kind: "pending", providerTaskId: `mock:${Date.now()}`, pollAfterMs: Math.min(1200, fixedDelay() ?? 1200) };
  },

  async poll(providerTaskId, req): Promise<SubmitOutcome> {
    const startedAt = Number(providerTaskId.split(":")[1]);
    const duration = fixedDelay() ?? (req.video ? 5000 + req.count * 1000 : req.edit ? 1500 + req.count * 300 : 2500 + req.count * 500);
    if (Date.now() - startedAt < duration) {
      return { kind: "pending", providerTaskId, pollAfterMs: 1000 };
    }
    if (req.video) {
      const files: GeneratedFile[] = [];
      for (let i = 0; i < req.count; i++) files.push(await renderMockVideo(req, i));
      return { kind: "done", files };
    }
    if (req.edit) {
      const n = EDIT_META[req.edit.op].multi ? req.count : 1;
      const files: GeneratedFile[] = [];
      for (let i = 0; i < n; i++) files.push(await renderMockEdit(req, i));
      return { kind: "done", files };
    }
    const files = await Promise.all(Array.from({ length: req.count }, (_, i) => rasterize(renderMockImage(req, i))));
    return { kind: "done", files };
  },
};

const EDIT_TINTS = ["#E8B04B", "#5FA8D3", "#9BC17A", "#D97B66"];

/**
 * Mock 编辑：效果看得出来，但明显是示意（右下角有 MOCK 角标）。
 * 消除：涂抹区域用大半径模糊的原图填上；局部重绘：再叠一层色块；扩图：补出的区域用拉伸模糊的原图；
 * 放大：Lanczos 放大并锐化；指令编辑、去文字：整体调色。贴回原图、对齐尺寸由 worker 统一做。
 */
export async function renderMockEdit(req: GenerateImageRequest, index: number): Promise<GeneratedFile> {
  const { default: sharp } = await import("sharp");
  const edit = req.edit!;
  const tint = EDIT_TINTS[index % EDIT_TINTS.length]!;
  let base = edit.image.data;
  let w = edit.width;
  let h = edit.height;
  let fill: Buffer | undefined;
  if (edit.op === "outpaint") {
    const canvas = await outpaintCanvas(edit);
    base = canvas.image.data;
    w = canvas.width;
    h = canvas.height;
  } else if (edit.op === "upscale") {
    const scale = edit.scale ?? 2;
    w *= scale;
    h *= scale;
    base = await sharp(base).resize(w, h, { kernel: "lanczos3" }).sharpen({ sigma: 1.2 }).png().toBuffer();
  } else if (edit.op === "erase" || edit.op === "inpaint") {
    // 蒙版区域：周围颜色的大半径模糊（看起来像被「抹掉」了）。蒙版和原图同尺寸，作为 alpha 通道接上
    const alpha = await sharp(edit.mask!).grayscale().extractChannel(0).raw().toBuffer();
    const raw = { raw: { width: w, height: h, channels: 1 as const } };
    const blurred = await sharp(base).removeAlpha().blur(Math.max(12, Math.max(w, h) / 25)).joinChannel(alpha, raw).png().toBuffer();
    let patch = blurred;
    if (edit.op === "inpaint") {
      const soft = Buffer.from(alpha.map((v) => Math.round(v * 0.65)));
      const color = await sharp({ create: { width: w, height: h, channels: 3, background: tint } }).joinChannel(soft, raw).png().toBuffer();
      patch = await sharp(blurred).composite([{ input: color }]).png().toBuffer();
    }
    fill = patch;
  } else if (edit.op === "instruct" || edit.op === "remove_text") {
    const overlay = await sharp({ create: { width: w, height: h, channels: 4, background: `${tint}${edit.op === "instruct" ? "40" : "18"}` } })
      .png()
      .toBuffer();
    fill = overlay;
  }
  const label = `MOCK · ${EDIT_META[edit.op].label}${EDIT_META[edit.op].multi && req.count > 1 ? ` ${index + 1}/${req.count}` : ""}`;
  const fs = Math.max(14, Math.round(Math.min(w, h) / 36));
  const badge = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><g font-family="Inter, 'Noto Sans SC', sans-serif" font-size="${fs}" font-weight="600">` +
      `<rect x="${w - fs * (label.length * 0.62 + 1.6)}" y="${h - fs * 2.4}" width="${fs * (label.length * 0.62 + 1)}" height="${fs * 1.7}" rx="${fs * 0.4}" fill="#000" fill-opacity=".55"/>` +
      `<text x="${w - fs * (label.length * 0.62 + 1.1)}" y="${h - fs * 1.2}" fill="#fff">${escapeXml(label)}</text></g></svg>`,
  );
  const data = await sharp(base)
    .resize(w, h, { fit: "fill" })
    .composite([...(fill ? [{ input: fill }] : []), { input: badge }])
    .removeAlpha()
    .jpeg({ quality: 90 })
    .toBuffer();
  return { data, mime: "image/jpeg", width: w, height: h };
}

function fixedDelay(): number | undefined {
  const v = process.env.MOCK_DELAY_MS;
  return v && Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : undefined;
}

const SIZES: Record<AspectRatio, [number, number]> = {
  "1:1": [1024, 1024],
  "3:4": [960, 1280],
  "9:16": [720, 1280],
  "16:9": [1280, 720],
};

const PALETTES: [string, string][] = [
  ["#EADFCF", "#B88B5F"],
  ["#D5E3DA", "#7E8F6B"],
  ["#8A2A22", "#561A15"],
  ["#2B3550", "#1A1F2C"],
  ["#F3F3F1", "#E4E4E0"],
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

export function renderMockImage(req: GenerateImageRequest, index: number): GeneratedFile {
  const [w, h] = SIZES[req.aspectRatio];
  const seed = hash(req.prompt);
  // 白底图类提示词固定用浅色背景，其余按提示词哈希挑配色
  const whiteBg = /纯白|白底|影棚/.test(req.prompt);
  const [top, floor] = whiteBg ? (["#F6F6F4", "#E9E9E5"] as const) : PALETTES[(seed + index) % PALETTES.length]!;
  const horizon = Math.round(h * (0.58 + ((seed >> 3) % 8) / 100));
  const pw = Math.round(Math.min(w, h) * 0.26);
  const ph = Math.round(pw * 2.1);
  const px = Math.round(w / 2 - pw / 2 + ((index % 2 ? 1 : -1) * w) / 40);
  const py = Math.round(horizon + h * 0.08 - ph);
  const dark = top === "#8A2A22" || top === "#2B3550";
  const ink = dark ? "#F4EFE8" : "#2A2620";

  const ref = req.references[0];
  const product = ref
    ? `<image href="data:${ref.mime};base64,${ref.data.toString("base64")}" x="${px - pw * 0.4}" y="${py}" width="${pw * 1.8}" height="${ph}" preserveAspectRatio="xMidYMax meet"/>`
    : `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${pw * 0.16}" fill="url(#body)"/>
       <rect x="${px + pw * 0.08}" y="${py - ph * 0.11}" width="${pw * 0.84}" height="${ph * 0.14}" rx="${pw * 0.08}" fill="#22384C"/>`;

  const caption = escapeXml(req.prompt.slice(0, 28) + (req.prompt.length > 28 ? "…" : ""));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="body" x1="0" x2="1">
      <stop offset="0" stop-color="#2F4A63"/><stop offset=".45" stop-color="#7FA3C2"/>
      <stop offset=".52" stop-color="#D3E2EE"/><stop offset=".7" stop-color="#5D7F9E"/><stop offset="1" stop-color="#2F4A63"/>
    </linearGradient>
    <radialGradient id="shadow"><stop offset="0" stop-color="#000" stop-opacity=".28"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${w}" height="${horizon}" fill="${top}"/>
  <rect y="${horizon}" width="${w}" height="${h - horizon}" fill="${floor}"/>
  <ellipse cx="${px + pw / 2}" cy="${py + ph}" rx="${pw * 0.9}" ry="${pw * 0.16}" fill="url(#shadow)"/>
  ${product}
  <g font-family="Inter, 'PingFang SC', 'Noto Sans SC', sans-serif" fill="${ink}">
    <text x="32" y="${h - 56}" font-size="22" font-weight="600" opacity=".85">MOCK · 示意图 ${index + 1}/${req.count}</text>
    <text x="32" y="${h - 26}" font-size="18" opacity=".7">${caption}</text>
  </g>
</svg>`;
  return { data: Buffer.from(svg, "utf8"), mime: "image/svg+xml", width: w, height: h };
}

/** 和真实供应商一样返回 JPEG，后续的隐式标识、尺寸导出都走同一条路径。 */
async function rasterize(file: GeneratedFile): Promise<GeneratedFile> {
  const { default: sharp } = await import("sharp");
  const data = await sharp(file.data).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  return { ...file, data, mime: "image/jpeg" };
}

const VIDEO_SIZES: Record<AspectRatio, [number, number]> = {
  "1:1": [480, 480],
  "3:4": [480, 640],
  "9:16": [480, 848],
  "16:9": [848, 480],
};
const FPS = 12;
const ZOOM = 1.12;

/** 首帧缓慢推近（Ken Burns），叠一道扫光、角标和进度条。每帧编码成有损 WebP，再封装成 WebM。 */
export async function renderMockVideo(req: GenerateImageRequest, index: number): Promise<GeneratedFile> {
  const { default: sharp } = await import("sharp");
  const [w, h] = VIDEO_SIZES[req.aspectRatio];
  const bw = Math.round(w * ZOOM);
  const bh = Math.round(h * ZOOM);
  const ref = req.references[0];
  const source = ref
    ? sharp(ref.data).flatten({ background: "#ffffff" })
    : sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${bh}"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="#2B3550"/><stop offset="1" stop-color="#B88B5F"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`));
  const big = await source.resize(bw, bh, { fit: "cover" }).removeAlpha().raw().toBuffer();

  const total = Math.max(1, Math.round((req.video?.duration ?? 5) * FPS));
  const frames: Buffer[] = new Array(total);
  const one = async (f: number) => {
    const t = total === 1 ? 1 : f / (total - 1);
    const ease = t * t * (3 - 2 * t);
    // 裁切窗口从整张大图缩到正好 w×h，看起来就是镜头在推近
    const cw = Math.round(bw - (bw - w) * ease);
    const ch = Math.round(bh - (bh - h) * ease);
    const left = Math.round((bw - cw) / 2);
    const top = Math.round((bh - ch) / 2);
    const sweep = -0.4 + 1.8 * t;
    const overlay = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs><linearGradient id="s" x1="${sweep - 0.25}" y1="0" x2="${sweep + 0.25}" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
  </linearGradient></defs>
  <rect width="${w}" height="${h}" fill="url(#s)"/>
  <rect x="16" y="16" width="${124 + String(index + 1).length * 9}" height="26" rx="6" fill="#000" fill-opacity=".55"/>
  <text x="26" y="34" font-family="Inter, Arial, sans-serif" font-size="13" font-weight="600" fill="#fff">MOCK VIDEO ${index + 1}/${req.count}</text>
  <rect x="16" y="${h - 22}" width="${w - 32}" height="4" rx="2" fill="#fff" fill-opacity=".3"/>
  <rect x="16" y="${h - 22}" width="${Math.max(4, (w - 32) * t)}" height="4" rx="2" fill="#fff"/>
</svg>`;
    const webp = await sharp(big, { raw: { width: bw, height: bh, channels: 3 } })
      .extract({ left, top, width: cw, height: ch })
      .resize(w, h)
      .composite([{ input: Buffer.from(overlay) }])
      .removeAlpha()
      .webp({ quality: 70 })
      .toBuffer();
    frames[f] = vp8FromWebp(webp);
  };
  for (let f = 0; f < total; f += 8) await Promise.all(Array.from({ length: Math.min(8, total - f) }, (_, k) => one(f + k)));
  return { data: muxWebm(frames, { width: w, height: h, fps: FPS }), mime: "video/webm", width: w, height: h, durationMs: Math.round((total / FPS) * 1000) };
}
