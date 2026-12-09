/**
 * 极简 WebM（VP8）封装：每一帧都是关键帧，帧数据直接取自 sharp 编码的有损 WebP（WebP 的 VP8 块就是一个 VP8 关键帧）。
 * 只给 Mock 演示用：不需要 ffmpeg，也不需要视频编码库，浏览器（Chrome、Edge、Firefox、Safari 15+）都能播放。
 */

/** EBML 变长整数（元素大小）。 */
function vint(n: number): Buffer {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = Buffer.alloc(len);
      let v = n;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = v & 0xff;
        v = Math.floor(v / 256);
      }
      out[0]! |= 1 << (8 - len);
      return out;
    }
  }
  throw new Error("EBML 元素太大");
}

function uint(n: number, bytes?: number): Buffer {
  const len = bytes ?? Math.max(1, Math.ceil(Math.log2(n + 1) / 8));
  const out = Buffer.alloc(len);
  let v = n;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = v & 0xff;
    v = Math.floor(v / 256);
  }
  return out;
}

function el(id: number, ...body: (Buffer | string)[]): Buffer {
  const data = Buffer.concat(body.map((b) => (typeof b === "string" ? Buffer.from(b, "utf8") : b)));
  return Buffer.concat([uint(id), vint(data.length), data]);
}

function float64(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeDoubleBE(n);
  return b;
}

/** 从有损 WebP 里取出 VP8 关键帧。 */
export function vp8FromWebp(webp: Buffer): Buffer {
  if (webp.toString("latin1", 0, 4) !== "RIFF" || webp.toString("latin1", 8, 12) !== "WEBP") throw new Error("不是 WebP");
  let at = 12;
  while (at + 8 <= webp.length) {
    const type = webp.toString("latin1", at, at + 4);
    const size = webp.readUInt32LE(at + 4);
    if (type === "VP8 ") return webp.subarray(at + 8, at + 8 + size);
    at += 8 + size + (size & 1);
  }
  throw new Error("WebP 里没有 VP8 数据（需要不带透明通道的有损 WebP）");
}

export interface WebmOptions {
  width: number;
  height: number;
  fps: number;
}

const tagsEl = (tags: Record<string, string>) =>
  el(0x1254c367, el(0x7373, el(0x63c0), ...Object.entries(tags).map(([k, v]) => el(0x67c8, el(0x45a3, k), el(0x4487, v)))));

/** Segment 的大小写成「未知」（直到文件末尾），之后可以在文件末尾追加 Tags（写入 AIGC 标识）。 */
const UNKNOWN_SIZE = Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
const SEGMENT_ID = uint(0x18538067);

/**
 * 把一组 VP8 关键帧封装成 WebM。每秒一个 Cluster，Cues 放在 Cluster 前面，方便拖动进度条。
 * Segment 是未知大小，可以用 appendWebmTags 在末尾追加标签。
 */
export function muxWebm(frames: Buffer[], opts: WebmOptions): Buffer {
  const frameMs = 1000 / opts.fps;
  const header = el(
    0x1a45dfa3,
    el(0x4286, uint(1)),
    el(0x42f7, uint(1)),
    el(0x42f2, uint(4)),
    el(0x42f3, uint(8)),
    el(0x4282, "webm"),
    el(0x4287, uint(2)),
    el(0x4285, uint(2)),
  );
  const info = el(0x1549a966, el(0x2ad7b1, uint(1_000_000)), el(0x4489, float64(frames.length * frameMs)), el(0x4d80, "feiAI"), el(0x5741, "feiAI"));
  const tracks = el(
    0x1654ae6b,
    el(0xae, el(0xd7, uint(1)), el(0x73c5, uint(1)), el(0x83, uint(1)), el(0x9c, uint(0)), el(0x86, "V_VP8"), el(0xe0, el(0xb0, uint(opts.width)), el(0xba, uint(opts.height)))),
  );

  const perCluster = Math.max(1, Math.round(opts.fps));
  const clusters: { time: number; data: Buffer }[] = [];
  for (let i = 0; i < frames.length; i += perCluster) {
    const time = Math.round(i * frameMs);
    const blocks = frames.slice(i, i + perCluster).map((f, k) => {
      const head = Buffer.alloc(4);
      head[0] = 0x81; // 轨道 1
      head.writeInt16BE(Math.round((i + k) * frameMs) - time, 1);
      head[3] = 0x80; // 关键帧
      return el(0xa3, head, f);
    });
    clusters.push({ time, data: el(0x1f43b675, el(0xe7, uint(time)), ...blocks) });
  }

  // Cues 里的位置用固定 8 字节，这样先算出 Cues 的大小，再填位置
  const cues = (positions: number[]) =>
    el(0x1c53bb6b, ...clusters.map((c, i) => el(0xbb, el(0xb3, uint(c.time)), el(0xb7, el(0xf7, uint(1)), el(0xf1, uint(positions[i] ?? 0, 8))))));
  const before = info.length + tracks.length + cues([]).length;
  const positions: number[] = [];
  let at = before;
  for (const c of clusters) {
    positions.push(at);
    at += c.data.length;
  }
  return Buffer.concat([header, SEGMENT_ID, UNKNOWN_SIZE, info, tracks, cues(positions), ...clusters.map((c) => c.data)]);
}

export function isWebm(buf: Buffer): boolean {
  return buf.length > 4 && buf.readUInt32BE(0) === 0x1a45dfa3;
}

/** 在未知大小的 Segment 末尾追加 Tags。Segment 大小已知（不是本模块写的文件）时返回 null。 */
export function appendWebmTags(buf: Buffer, tags: Record<string, string>): Buffer | null {
  if (!isWebm(buf)) return null;
  // 跳过 EBML 头：ID 4 字节 + 大小 vint + 内容
  const first = buf[4]!;
  const len = Math.clz32(first) - 23;
  if (len < 1 || len > 8) return null;
  let size = first & (0xff >> len);
  for (let i = 1; i < len; i++) size = size * 256 + buf[4 + i]!;
  const seg = 4 + len + size;
  if (!buf.subarray(seg, seg + 4).equals(SEGMENT_ID) || !buf.subarray(seg + 4, seg + 12).equals(UNKNOWN_SIZE)) return null;
  return Buffer.concat([buf, tagsEl(tags)]);
}
