import type { GeneratedFile, ReferenceImage } from "../providers/types";
import { makePoster } from "./frame";
import { probeMp4 } from "./mp4";

export { prepareFirstFrame, makePoster } from "./frame";
export { probeMp4, appendMp4Xmp, isMp4, type VideoInfo } from "./mp4";
export { muxWebm, vp8FromWebp, appendWebmTags, isWebm } from "./webm";

/** 视频生成完成后：补上宽高和时长（从 MP4 里读），用首帧生成封面。 */
export async function finishVideoFiles(files: GeneratedFile[], firstFrame: ReferenceImage | undefined): Promise<GeneratedFile[]> {
  return Promise.all(
    files.map(async (f) => {
      const info = f.mime === "video/mp4" ? probeMp4(f.data) : null;
      const width = f.width ?? info?.width;
      const height = f.height ?? info?.height;
      const durationMs = f.durationMs ?? info?.durationMs;
      const poster = f.poster ?? (firstFrame && width && height ? await makePoster(firstFrame, width, height) : undefined);
      return { ...f, width, height, durationMs, poster };
    }),
  );
}
