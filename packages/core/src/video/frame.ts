/**
 * 图生视频的首帧和封面处理（sharp）。
 *
 * 首帧在提交前按所选比例居中裁切、铺白底（透明的抠图也能用，万相不接受带透明通道的 PNG），
 * 这样各家模型出来的比例一致，封面也能直接用它。
 */
import type { AspectRatio, ReferenceImage } from "../providers/types";

/** 送给模型的首帧尺寸：短边 1080，各家接口的尺寸限制都在范围内。 */
const FIRST_FRAME: Record<AspectRatio, [number, number]> = {
  "1:1": [1440, 1440],
  "3:4": [1080, 1440],
  "9:16": [1080, 1920],
  "16:9": [1920, 1080],
};

export async function prepareFirstFrame(ref: ReferenceImage, ratio: AspectRatio): Promise<ReferenceImage> {
  const { default: sharp } = await import("sharp");
  const [w, h] = FIRST_FRAME[ratio];
  const data = await sharp(ref.data)
    .rotate()
    .flatten({ background: "#ffffff" })
    .resize(w, h, { fit: "cover", position: "centre" })
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer();
  return { data, mime: "image/jpeg" };
}

/** 封面：首帧缩放到视频的实际尺寸。 */
export async function makePoster(frame: ReferenceImage, width: number, height: number): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return sharp(frame.data).resize(width, height, { fit: "cover" }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
}
