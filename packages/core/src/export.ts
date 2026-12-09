/**
 * 多平台尺寸导出。尺寸是各平台常用的主图规格，平台规则会调整，以平台后台的最新要求为准；
 * 需要新增或修改尺寸时改 EXPORT_PRESETS 即可。
 */
import { aigcXmp, ensureAigcLabel, findAigcLabel, newAigcLabel } from "./aigc";
import type { ComposeProduct, LayoutComposer } from "./layouts";
import { extForMime, type StoredFile } from "./storage";

export interface ExportPreset {
  id: string;
  platform: string;
  name: string;
  width: number;
  height: number;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: "taobao-1x1", platform: "淘宝/天猫", name: "主图 1:1", width: 800, height: 800 },
  { id: "taobao-3x4", platform: "淘宝/天猫", name: "主图 3:4", width: 750, height: 1000 },
  { id: "jd-1x1", platform: "京东", name: "主图 1:1", width: 800, height: 800 },
  { id: "pdd-1x1", platform: "拼多多", name: "主图 1:1", width: 750, height: 750 },
  { id: "douyin-1x1", platform: "抖店", name: "主图 1:1", width: 800, height: 800 },
  { id: "douyin-3x4", platform: "抖店", name: "主图 3:4", width: 750, height: 1000 },
  { id: "xhs-3x4", platform: "小红书", name: "笔记 3:4", width: 1080, height: 1440 },
  { id: "amazon-1x1", platform: "Amazon", name: "Main 1:1", width: 2000, height: 2000 },
];

export const ORIGINAL_PRESET = "original";
export const EXPORT_PRESET_IDS = [ORIGINAL_PRESET, ...EXPORT_PRESETS.map((p) => p.id)] as const;

/** contain：完整保留画面，空白处补白；cover：铺满画面，超出部分居中裁掉。 */
export type ExportFit = "contain" | "cover";

export function presetFolder(p: ExportPreset): string {
  return `${p.platform.replace("/", "-")} ${p.name} ${p.width}x${p.height}`;
}

/** 原图导出：保持原文件，只在缺少隐式标识时补上（早期生成的图可能没有）。 */
export async function exportOriginal(file: StoredFile, produceId: string): Promise<{ data: Buffer; ext: string }> {
  const { data } = await ensureAigcLabel(file, produceId);
  return { data, ext: extForMime(file.mime) };
}

/**
 * 按平台尺寸输出 JPEG（白底）。缩放会丢掉原文件的元数据，所以把原图里的 AIGC 标识
 * 原样搬到新文件里；原图没有标识时写入新的。
 */
export async function exportForPreset(
  file: StoredFile,
  preset: ExportPreset,
  fit: ExportFit,
  produceId: string,
): Promise<{ data: Buffer; ext: string }> {
  const { default: sharp } = await import("sharp");
  const label = findAigcLabel(file.data) ?? newAigcLabel(produceId);

  let input = sharp(file.data);
  if (file.mime === "image/svg+xml") {
    // SVG 按目标尺寸重新栅格化，避免先小后大导致模糊
    const meta = await input.metadata();
    const scale = Math.max(preset.width / (meta.width || preset.width), preset.height / (meta.height || preset.height));
    input = sharp(file.data, { density: Math.min(600, Math.max(72, Math.ceil(72 * scale))) });
  }

  const data = await input
    .rotate()
    .resize(preset.width, preset.height, { fit, position: "centre", background: "#ffffff" })
    .flatten({ background: "#ffffff" })
    // 不用 mozjpeg：体积大一些，但编码快一倍，大批量导出时差别明显
    .jpeg({ quality: 90 })
    .withXmp(aigcXmp(label))
    .toBuffer();
  return { data, ext: "jpg" };
}

/**
 * 套用排版后导出：这张图作为排版里的「主图」，文字按商品替换。
 * preset 为空时输出排版原尺寸的 PNG；否则按平台尺寸重排后输出白底 JPEG。
 * 合成图包含 AI 生成的画面，所以沿用原图的隐式标识（没有则新建）。
 */
export async function exportWithLayout(
  composer: LayoutComposer,
  file: StoredFile,
  product: ComposeProduct | null,
  preset: ExportPreset | null,
  produceId: string,
): Promise<{ data: Buffer; ext: string }> {
  const { default: sharp } = await import("sharp");
  const xmp = aigcXmp(findAigcLabel(file.data) ?? newAigcLabel(produceId));
  const { png } = await composer.compose({ main: file.data, product, width: preset?.width, height: preset?.height });
  if (!preset) return { data: await sharp(png).png().withXmp(xmp).toBuffer(), ext: "png" };
  const data = await sharp(png).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).withXmp(xmp).toBuffer();
  return { data, ext: "jpg" };
}
