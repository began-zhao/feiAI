/**
 * AI 生成内容的隐式标识（文件元数据），对应《人工智能生成合成内容标识办法》和 GB 45438-2025。
 *
 * - 字段：Label、ContentProducer、ProduceID、ReservedCode1、ContentPropagator、PropagateID、ReservedCode2，
 *   整体序列化为 JSON 字符串，作为元数据里 AIGC 字段的值。
 * - 图片里写成 XMP 属性 TC260:AIGC，命名空间 http://www.tc260.org.cn/ns/AIGC/1.0/。
 * - MP4 视频同样写 XMP（文件末尾的 uuid 盒子）；Mock 的 WebM 写在 Tags 的 AIGC 标签里。
 * - 一个文件只保留一份标识：供应商返回的图如果已经带了标识，原样保留，不再追加。
 *
 * 字段和命名空间参考了公开的实现资料，尚未逐字对照标准原文附录 E。
 * 如果需要调整写法，只改这个文件。
 */
import { crc32 } from "node:zlib";
import { loadRootEnv } from "@feiai/db";
import { appendMp4Xmp, isMp4 } from "./video/mp4";
import { appendWebmTags } from "./video/webm";

export const AIGC_XMP_NS = "http://www.tc260.org.cn/ns/AIGC/1.0/";

export interface AigcLabel {
  /** 1：确定为 AI 生成合成；2：可能；3：疑似 */
  Label: "1" | "2" | "3";
  ContentProducer: string;
  ProduceID: string;
  ReservedCode1: string;
  ContentPropagator: string;
  PropagateID: string;
  ReservedCode2: string;
}

/** 内容制作者：部署方的名称或统一社会信用代码，在 .env 的 AIGC_PRODUCER 里配置。 */
export function aigcProducer(): string {
  loadRootEnv();
  return process.env.AIGC_PRODUCER?.trim() || "feiAI";
}

/** 首次写入时，传播方和制作方相同，传播编号和制作编号相同。 */
export function newAigcLabel(produceId: string): AigcLabel {
  const producer = aigcProducer();
  return {
    Label: "1",
    ContentProducer: producer,
    ProduceID: produceId,
    ReservedCode1: "",
    ContentPropagator: producer,
    PropagateID: produceId,
    ReservedCode2: "",
  };
}

const unescapeXml = (s: string) =>
  s.replace(/&quot;|&#34;|&#x22;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** 在文件里查找已有的 AIGC 标识（任意容器：XMP、PNG 文本块、EXIF 等）。找不到返回 null。 */
export function findAigcLabel(data: Buffer): AigcLabel | null {
  let from = 0;
  for (;;) {
    const at = data.indexOf("ContentProducer", from, "latin1");
    if (at < 0) return null;
    from = at + 1;
    const start = Math.max(0, at - 2048);
    const text = unescapeXml(data.subarray(start, Math.min(data.length, at + 4096)).toString("utf8"));
    const rel = text.indexOf("ContentProducer");
    const open = text.lastIndexOf("{", rel);
    const close = text.indexOf("}", rel);
    if (open < 0 || close < 0) continue;
    try {
      const obj = JSON.parse(text.slice(open, close + 1)) as Partial<AigcLabel>;
      if (obj.Label && obj.ContentProducer) {
        return {
          Label: obj.Label,
          ContentProducer: obj.ContentProducer,
          ProduceID: obj.ProduceID ?? "",
          ReservedCode1: obj.ReservedCode1 ?? "",
          ContentPropagator: obj.ContentPropagator ?? obj.ContentProducer,
          PropagateID: obj.PropagateID ?? obj.ProduceID ?? "",
          ReservedCode2: obj.ReservedCode2 ?? "",
        };
      }
    } catch {
      // 不是合法 JSON，继续找下一处
    }
  }
}

/** 只包含 AIGC 标识的 XMP 数据包。JSON 里的引号保持原样，方便各种检测工具识别。 */
export function aigcXmp(label: AigcLabel): string {
  const json = JSON.stringify(label).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return (
    `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
    `<rdf:Description rdf:about="" xmlns:TC260="${AIGC_XMP_NS}"><TC260:AIGC>${json}</TC260:AIGC></rdf:Description>` +
    `</rdf:RDF></x:xmpmeta><?xpacket end="w"?>`
  );
}

// ---- 不重新编码，直接把 XMP 插进文件，避免二次压缩损失画质 ----

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** PNG：在 IHDR 之后插入 iTXt「XML:com.adobe.xmp」块。 */
function insertPngXmp(png: Buffer, xmp: string): Buffer {
  const ihdrEnd = 8 + 8 + png.readUInt32BE(8) + 4;
  const body = Buffer.concat([Buffer.from("XML:com.adobe.xmp\0\0\0\0\0", "latin1"), Buffer.from(xmp, "utf8")]);
  return Buffer.concat([png.subarray(0, ihdrEnd), pngChunk("iTXt", body), png.subarray(ihdrEnd)]);
}

/** JPEG：在 SOI（以及 JFIF 的 APP0）之后插入 APP1 XMP 段。 */
function insertJpegXmp(jpg: Buffer, xmp: string): Buffer {
  let at = 2;
  if (jpg[2] === 0xff && jpg[3] === 0xe0) at = 4 + jpg.readUInt16BE(4);
  const payload = Buffer.concat([Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1"), Buffer.from(xmp, "utf8")]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpg.subarray(0, at), head, payload, jpg.subarray(at)]);
}

export type LabelOutcome = "kept" | "added" | "unsupported";

/**
 * 保证生成的图 / 视频带有隐式标识：已有则原样保留，没有则写入一份新的。
 * WebP 需要重新封装，交给 sharp 处理；其他格式（如 SVG）不处理。
 */
export async function ensureAigcLabel(
  file: { data: Buffer; mime: string },
  produceId: string,
): Promise<{ data: Buffer; outcome: LabelOutcome }> {
  if (findAigcLabel(file.data)) return { data: file.data, outcome: "kept" };
  const xmp = aigcXmp(newAigcLabel(produceId));
  const isPng = file.data.subarray(1, 4).toString("latin1") === "PNG";
  const isJpeg = file.data[0] === 0xff && file.data[1] === 0xd8;
  if (file.mime === "image/png" && isPng) return { data: insertPngXmp(file.data, xmp), outcome: "added" };
  if (file.mime === "image/jpeg" && isJpeg) return { data: insertJpegXmp(file.data, xmp), outcome: "added" };
  if (file.mime === "video/mp4" && isMp4(file.data)) return { data: appendMp4Xmp(file.data, xmp), outcome: "added" };
  if (file.mime === "audio/wav" && file.data.toString("ascii", 0, 4) === "RIFF") {
    const payload = Buffer.from(xmp);
    const header = Buffer.alloc(8);
    header.write("_PMX");
    header.writeUInt32LE(payload.length, 4);
    const data = Buffer.concat([file.data, header, payload, Buffer.alloc(payload.length % 2)]);
    data.writeUInt32LE(data.length - 8, 4);
    return { data, outcome: "added" };
  }
  if (file.mime === "video/webm" || file.mime === "audio/webm") {
    const data = appendWebmTags(file.data, { AIGC: JSON.stringify(newAigcLabel(produceId)) });
    return data ? { data, outcome: "added" } : { data: file.data, outcome: "unsupported" };
  }
  if (file.mime === "image/webp") {
    const { default: sharp } = await import("sharp");
    const data = await sharp(file.data).webp({ quality: 95 }).withXmp(xmp).toBuffer();
    return { data, outcome: "added" };
  }
  return { data: file.data, outcome: "unsupported" };
}
