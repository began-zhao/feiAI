/**
 * 多平台尺寸导出。尺寸是各平台常用的主图规格，平台规则会调整，以平台后台的最新要求为准；
 * 需要新增或修改尺寸时改 EXPORT_PRESETS 即可。
 */
import { aigcXmp, ensureAigcLabel, findAigcLabel, newAigcLabel } from "./aigc";
import type { ComposeProduct, LayoutComposer } from "./layouts";
import { ORIGINAL_PRESET, presetFolder, type ExportFit, type ExportPreset } from "./shared";
import { extForMime, type StoredFile } from "./storage";

export { EXPORT_PRESETS, EXPORT_PRESET_IDS, ORIGINAL_PRESET, presetFolder, type ExportFit, type ExportPreset } from "./shared";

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
