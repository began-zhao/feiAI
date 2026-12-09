/**
 * MP4（ISO BMFF）的最小解析：读出宽高和时长，以及把 XMP 写进文件。
 * 不依赖 ffmpeg，服务器上不用装任何东西。
 */

interface Box {
  type: string;
  /** 盒子内容的起止（不含头） */
  start: number;
  end: number;
}

function boxes(buf: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    let head = 8;
    if (size === 1) {
      if (at + 16 > to) break;
      size = Number(buf.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < head || at + size > to) break;
    out.push({ type, start: at + head, end: at + size });
    at += size;
  }
  return out;
}

const child = (buf: Buffer, parent: Box, type: string) => boxes(buf, parent.start, parent.end).find((b) => b.type === type);

/** 文件开头是不是 MP4 / MOV（ftyp 盒子）。 */
export function isMp4(buf: Buffer): boolean {
  return buf.length > 12 && buf.toString("latin1", 4, 8) === "ftyp";
}

export interface VideoInfo {
  width: number;
  height: number;
  durationMs: number;
}

/** 读出视频轨的宽高和整体时长。解析不了时返回 null。 */
export function probeMp4(buf: Buffer): VideoInfo | null {
  if (!isMp4(buf)) return null;
  const moov = boxes(buf, 0, buf.length).find((b) => b.type === "moov");
  if (!moov) return null;
  let durationMs = 0;
  const mvhd = child(buf, moov, "mvhd");
  if (mvhd) {
    const v1 = buf[mvhd.start] === 1;
    const scale = buf.readUInt32BE(mvhd.start + (v1 ? 20 : 12));
    const dur = v1 ? Number(buf.readBigUInt64BE(mvhd.start + 24)) : buf.readUInt32BE(mvhd.start + 16);
    if (scale > 0) durationMs = Math.round((dur / scale) * 1000);
  }
  for (const trak of boxes(buf, moov.start, moov.end).filter((b) => b.type === "trak")) {
    const mdia = child(buf, trak, "mdia");
    const hdlr = mdia && child(buf, mdia, "hdlr");
    if (!hdlr || buf.toString("latin1", hdlr.start + 8, hdlr.start + 12) !== "vide") continue;
    const tkhd = child(buf, trak, "tkhd");
    if (!tkhd) continue;
    const v1 = buf[tkhd.start] === 1;
    // tkhd 末尾是 16.16 定点数的宽和高
    const at = tkhd.start + (v1 ? 88 : 76);
    if (at + 8 > tkhd.end) continue;
    const width = Math.round(buf.readUInt32BE(at) / 65536);
    const height = Math.round(buf.readUInt32BE(at + 4) / 65536);
    if (width > 0 && height > 0) return { width, height, durationMs };
  }
  return null;
}

/** Adobe 规定的 MP4 里存 XMP 的 uuid 盒子。 */
const XMP_UUID = Buffer.from("BE7ACFCB97A942E89C71999491E3AFAC", "hex");

/**
 * 在文件末尾追加一个顶层 uuid（XMP）盒子。
 * 追加在最后不会移动 moov / mdat 的位置，原有的偏移量都不用改。
 */
export function appendMp4Xmp(buf: Buffer, xmp: string): Buffer {
  // 最后一个盒子的 size 写成 0 表示「一直到文件末尾」，追加之前要改成实际大小
  const last = boxes(buf, 0, buf.length).at(-1);
  if (last && last.start - 8 >= 0 && buf.readUInt32BE(last.start - 8) === 0) {
    const size = last.end - (last.start - 8);
    if (size > 0xffffffff) throw new Error("视频文件太大");
    buf = Buffer.from(buf);
    buf.writeUInt32BE(size, last.start - 8);
  }
  const body = Buffer.from(xmp, "utf8");
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + 16 + body.length, 0);
  head.write("uuid", 4, "latin1");
  return Buffer.concat([buf, head, XMP_UUID, body]);
}
