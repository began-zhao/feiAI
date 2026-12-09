import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIGC_XMP_NS, aigcXmp, ensureAigcLabel, findAigcLabel, newAigcLabel } from "../../src/aigc";
import { decryptSecret, encryptSecret, keyHint } from "../../src/secrets";
import { appendMp4Xmp, isMp4, probeMp4 } from "../../src/video/mp4";
import { appendWebmTags, isWebm, muxWebm, vp8FromWebp } from "../../src/video/webm";
import { makePoster, prepareFirstFrame } from "../../src/video/frame";

// ---------- 构造一个最小的 MP4：ftyp + moov（mvhd + 音频轨 + 视频轨）+ mdat ----------

function box(type: string, ...body: Buffer[]): Buffer {
  const data = Buffer.concat(body);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + data.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, data]);
}
function mvhd(timescale: number, duration: number) {
  const b = Buffer.alloc(100);
  b.writeUInt32BE(timescale, 12);
  b.writeUInt32BE(duration, 16);
  return box("mvhd", b);
}
function tkhd(w: number, h: number) {
  const b = Buffer.alloc(84);
  b.writeUInt32BE(w * 65536, 76);
  b.writeUInt32BE(h * 65536, 80);
  return box("tkhd", b);
}
const hdlr = (kind: string) => box("hdlr", Buffer.alloc(8), Buffer.from(kind, "latin1"), Buffer.alloc(12));
const trak = (kind: string, w: number, h: number) => box("trak", tkhd(w, h), box("mdia", hdlr(kind)));

function mp4({ open = false } = {}) {
  const ftyp = box("ftyp", Buffer.from("isom\0\0\0\0isomavc1", "latin1"));
  const moov = box("moov", mvhd(600, 3000), trak("soun", 0, 0), trak("vide", 720, 960));
  const mdat = box("mdat", Buffer.alloc(32, 7));
  // size 写成 0 表示「直到文件末尾」
  if (open) mdat.writeUInt32BE(0, 0);
  return Buffer.concat([ftyp, moov, mdat]);
}

beforeEach(() => {
  vi.stubEnv("AIGC_PRODUCER", "测试公司");
  vi.stubEnv("FEIAI_SECRET", "0123456789abcdef-test");
});
afterEach(() => vi.unstubAllEnvs());

describe("MP4", () => {
  it("读出视频轨的宽高（跳过音频轨）和时长", () => {
    expect(isMp4(mp4())).toBe(true);
    expect(probeMp4(mp4())).toEqual({ width: 720, height: 960, durationMs: 5000 });
  });

  it("不是 MP4 或结构不完整时返回 null", () => {
    expect(probeMp4(Buffer.from("not a video at all"))).toBeNull();
    const noMoov = Buffer.concat([box("ftyp", Buffer.from("isom0000", "latin1")), box("mdat", Buffer.alloc(4))]);
    expect(probeMp4(noMoov)).toBeNull();
  });

  it("在末尾追加 XMP，原有盒子不动；size=0 的末尾盒子改成实际大小", () => {
    for (const file of [mp4(), mp4({ open: true })]) {
      const out = appendMp4Xmp(file, aigcXmp(newAigcLabel("r1")));
      expect(out.subarray(0, file.length - 40).equals(file.subarray(0, file.length - 40))).toBe(true);
      expect(probeMp4(out)).toEqual({ width: 720, height: 960, durationMs: 5000 });
      // 原来的 mdat 现在有明确的大小，后面紧跟 uuid 盒子
      const mdatAt = out.indexOf("mdat", 0, "latin1") - 4;
      const mdatSize = out.readUInt32BE(mdatAt);
      expect(mdatSize).toBe(40);
      expect(out.toString("latin1", mdatAt + mdatSize + 4, mdatAt + mdatSize + 8)).toBe("uuid");
      expect(findAigcLabel(out)?.ProduceID).toBe("r1");
    }
  });
});

describe("WebM", () => {
  async function frames(n: number) {
    const out: Buffer[] = [];
    for (let i = 0; i < n; i++) {
      const webp = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: i * 40, g: 100, b: 200 } } })
        .webp({ quality: 50 })
        .toBuffer();
      out.push(vp8FromWebp(webp));
    }
    return out;
  }

  it("封装成 WebM，可以在末尾追加标签", async () => {
    const webm = muxWebm(await frames(3), { width: 64, height: 48, fps: 12 });
    expect(isWebm(webm)).toBe(true);
    const tagged = appendWebmTags(webm, { AIGC: JSON.stringify(newAigcLabel("v1")) })!;
    expect(tagged.subarray(0, webm.length).equals(webm)).toBe(true);
    expect(findAigcLabel(tagged)).toMatchObject({ Label: "1", ContentProducer: "测试公司", ProduceID: "v1" });
  });

  it("不是 WebP / 不是 WebM 时报错或返回 null", () => {
    expect(() => vp8FromWebp(Buffer.from("RIFF0000WAVE"))).toThrow("不是 WebP");
    expect(appendWebmTags(Buffer.from("nope"), { a: "b" })).toBeNull();
  });
});

describe("AIGC 隐式标识", () => {
  it("新标识：制作方和传播方都是部署方，编号相同", () => {
    expect(newAigcLabel("abc")).toEqual({
      Label: "1",
      ContentProducer: "测试公司",
      ProduceID: "abc",
      ReservedCode1: "",
      ContentPropagator: "测试公司",
      PropagateID: "abc",
      ReservedCode2: "",
    });
  });

  it("XMP 用 TC260 命名空间，JSON 里的特殊字符做 XML 转义", () => {
    vi.stubEnv("AIGC_PRODUCER", "A&B<公司>");
    const xmp = aigcXmp(newAigcLabel("x"));
    expect(xmp).toContain(`xmlns:TC260="${AIGC_XMP_NS}"`);
    expect(xmp).toContain("A&amp;B&lt;公司&gt;");
    expect(findAigcLabel(Buffer.from(xmp))?.ContentProducer).toBe("A&B<公司>");
  });

  it("JPEG：写入 APP1，图片仍然能解码，重复调用不会写两份", async () => {
    const jpg = await sharp({ create: { width: 32, height: 32, channels: 3, background: "#ff8800" } }).jpeg().toBuffer();
    const first = await ensureAigcLabel({ data: jpg, mime: "image/jpeg" }, "r1");
    expect(first.outcome).toBe("added");
    expect((await sharp(first.data).metadata()).width).toBe(32);
    expect(findAigcLabel(first.data)?.ProduceID).toBe("r1");
    const again = await ensureAigcLabel({ data: first.data, mime: "image/jpeg" }, "r2");
    expect(again).toEqual({ data: first.data, outcome: "kept" });
  });

  it("PNG：在 IHDR 后插入 iTXt，sharp 能读到 XMP", async () => {
    const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: "#00000000" } }).png().toBuffer();
    const { data, outcome } = await ensureAigcLabel({ data: png, mime: "image/png" }, "p1");
    expect(outcome).toBe("added");
    const meta = await sharp(data).metadata();
    expect(meta.xmp?.toString("utf8")).toContain("TC260:AIGC");
    expect(findAigcLabel(data)?.ProduceID).toBe("p1");
  });

  it("WebP 和 MP4 也能写；SVG 等格式不处理", async () => {
    const webp = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#123456" } }).webp().toBuffer();
    expect((await ensureAigcLabel({ data: webp, mime: "image/webp" }, "w")).outcome).toBe("added");
    expect((await ensureAigcLabel({ data: mp4(), mime: "video/mp4" }, "m")).outcome).toBe("added");
    expect((await ensureAigcLabel({ data: Buffer.from("<svg/>"), mime: "image/svg+xml" }, "s")).outcome).toBe("unsupported");
  });

  it("供应商已经写过的标识原样保留（字段缺失时补齐）", () => {
    const foreign = Buffer.from(`xx{"Label":"1","ContentProducer":"某模型厂商","ProduceID":"vendor-1"}yy`);
    expect(findAigcLabel(foreign)).toEqual({
      Label: "1",
      ContentProducer: "某模型厂商",
      ProduceID: "vendor-1",
      ReservedCode1: "",
      ContentPropagator: "某模型厂商",
      PropagateID: "vendor-1",
      ReservedCode2: "",
    });
    expect(findAigcLabel(Buffer.from("ContentProducer but no json"))).toBeNull();
  });
});

describe("首帧与封面", () => {
  it("按比例居中裁切、铺白底（透明图也行）", async () => {
    const png = await sharp({ create: { width: 500, height: 300, channels: 4, background: "#00000000" } }).png().toBuffer();
    const frame = await prepareFirstFrame({ data: png, mime: "image/png" }, "3:4");
    expect(frame.mime).toBe("image/jpeg");
    const meta = await sharp(frame.data).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1440]);
    const { data } = await sharp(frame.data).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]].every((v) => v! > 240)).toBe(true);

    const poster = await makePoster(frame, 480, 640);
    expect(await sharp(poster).metadata()).toMatchObject({ width: 480, height: 640, format: "jpeg" });
  });
});

describe("渠道 Key 加密", () => {
  it("加密后能解密，每次密文不同", () => {
    const a = encryptSecret("sk-secret-123456");
    expect(a.startsWith("v1:")).toBe(true);
    expect(a).not.toBe(encryptSecret("sk-secret-123456"));
    expect(decryptSecret(a)).toBe("sk-secret-123456");
  });

  it("换了 FEIAI_SECRET 或数据被改，解密返回 null", () => {
    const enc = encryptSecret("sk-1");
    vi.stubEnv("FEIAI_SECRET", "another-secret-value-123");
    expect(decryptSecret(enc)).toBeNull();
    expect(decryptSecret("garbage")).toBeNull();
  });

  it("FEIAI_SECRET 太短时拒绝加密", () => {
    vi.stubEnv("FEIAI_SECRET", "short");
    expect(() => encryptSecret("x")).toThrow(/FEIAI_SECRET/);
  });

  it("keyHint 只露出最后 4 位", () => {
    expect(keyHint("sk-abcdef1234")).toBe("…1234");
    expect(keyHint("abc")).toBe("…");
  });
});
