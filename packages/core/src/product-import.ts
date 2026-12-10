/**
 * 商品批量导入的解析和匹配（纯函数，浏览器、Service Worker、服务端都能用）。
 *
 * 流程：浏览器读表格（CSV / Excel）和图片（zip 或多选），在本地生成预览，
 * 用户确认后只把需要的行和匹配上的图片分批发给服务端，服务端按同样的规则再校验一遍。
 */
import { unzipSync } from "fflate";

// ---------------------------------------------------------------- 表格

export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

/** 文本编码：UTF-8（可带 BOM）、UTF-16（Excel「Unicode 文本」）、GBK（中文 Excel 另存的 CSV）。 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return new TextDecoder("gbk").decode(body);
  }
}

/** 按第一行判断分隔符：逗号、制表符、分号里出现最多的那个（引号里的不算）。 */
function detectDelimiter(text: string): string {
  const end = text.search(/\r?\n/);
  const line = end < 0 ? text : text.slice(0, end);
  const counts: Record<string, number> = { ",": 0, "\t": 0, ";": 0 };
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch in counts) counts[ch]!++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]!;
  return n > 0 ? best : ",";
}

/** RFC 4180：双引号包裹的字段里可以有分隔符、换行，"" 表示一个引号。 */
export function parseDelimited(text: string, delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += ch;
      i++;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else field += ch;
    i++;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function xmlText(s: string): string {
  return s
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
      return ENTITIES[e] ?? m;
    })
    .replace(/_x([0-9A-F]{4})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** 标签可能带命名空间前缀（x:row），属性用单引号或双引号。 */
const tag = (name: string) => `(?:\\w+:)?${name}`;
const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`).exec(attrs)?.[1];

/** 一段 XML 里所有 <t> 的文字拼起来，跳过日文注音 <rPh>。 */
function joinTexts(xml: string): string {
  const body = xml.replace(new RegExp(`<${tag("rPh")}\\b[\\s\\S]*?</${tag("rPh")}>`, "g"), "");
  let out = "";
  for (const m of body.matchAll(new RegExp(`<${tag("t")}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag("t")}>`, "g"))) out += xmlText(m[1]!);
  return out;
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.toUpperCase()) {
    if (ch < "A" || ch > "Z") break;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

/** 数字单元格转成文本：去掉浮点误差（12.300000000000001 → 12.3），整数不用科学计数法。 */
function numberText(v: string): string {
  if (!/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(v)) return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return BigInt(n).toString();
  return String(Number(n.toPrecision(15)));
}

/** 读 .xlsx 的第一个工作表。只取单元格的值，不管格式、公式和合并单元格。 */
export function parseXlsx(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => f.name.startsWith("xl/") && (f.name.endsWith(".xml") || f.name.endsWith(".rels")) });
  } catch {
    throw new ImportError("Excel 文件读不出来，可能已损坏");
  }
  const read = (name: string) => (files[name] ? new TextDecoder().decode(files[name]) : null);
  const workbook = read("xl/workbook.xml");
  if (!workbook) throw new ImportError("不是有效的 .xlsx 文件");

  // 第一个工作表：workbook.xml 里的第一个 <sheet r:id>，再到 rels 里找文件路径
  const sheetAttrs = new RegExp(`<${tag("sheet")}\\s([^>]*?)/?>`).exec(workbook)?.[1] ?? "";
  const rid = attr(sheetAttrs, "r:id") ?? attr(sheetAttrs, "\\w+:id");
  let path = "xl/worksheets/sheet1.xml";
  const rels = read("xl/_rels/workbook.xml.rels");
  if (rid && rels) {
    for (const m of rels.matchAll(new RegExp(`<${tag("Relationship")}\\s([^>]*?)/?>`, "g"))) {
      if (attr(m[1]!, "Id") !== rid) continue;
      const target = attr(m[1]!, "Target") ?? "";
      path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    }
  }
  const sheet = read(path);
  if (!sheet) throw new ImportError("Excel 里没有找到工作表");

  const shared: string[] = [];
  const sst = read("xl/sharedStrings.xml");
  if (sst) for (const m of sst.matchAll(new RegExp(`<${tag("si")}>([\\s\\S]*?)</${tag("si")}>`, "g"))) shared.push(joinTexts(m[1]!));

  const rows: string[][] = [];
  const rowRe = new RegExp(`<${tag("row")}(\\s[^>]*)?(?:/>|>([\\s\\S]*?)</${tag("row")}>)`, "g");
  const cellRe = new RegExp(`<${tag("c")}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag("c")}>)`, "g");
  const valueRe = new RegExp(`<${tag("v")}>([\\s\\S]*?)</${tag("v")}>`);
  for (const rm of sheet.matchAll(rowRe)) {
    const rowNo = Number(attr(rm[1] ?? "", "r"));
    const index = Number.isFinite(rowNo) && rowNo > 0 ? rowNo - 1 : rows.length;
    const cells: string[] = [];
    for (const cm of (rm[2] ?? "").matchAll(cellRe)) {
      const attrs = cm[1] ?? "";
      const body = cm[2] ?? "";
      const ref = attr(attrs, "r");
      const col = ref ? columnIndex(ref) : cells.length;
      const type = attr(attrs, "t");
      const raw = valueRe.exec(body)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") value = joinTexts(body);
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else if (raw !== undefined) value = type === "str" || type === "e" ? xmlText(raw) : numberText(xmlText(raw));
      while (cells.length < col) cells.push("");
      cells[col] = value;
    }
    while (rows.length < index) rows.push([]);
    rows[index] = cells;
  }
  return rows;
}

/** 按扩展名和文件头读表格。 */
export function readTable(bytes: Uint8Array, fileName: string): string[][] {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (ext === "xls" || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) throw new ImportError("不支持旧版 .xls，请在 Excel 里另存为 .xlsx 或 .csv");
  if (ext === "xlsx" || ext === "xlsm" || zip) return parseXlsx(bytes);
  if (ext === "csv" || ext === "tsv" || ext === "txt" || ext === "") return parseDelimited(decodeText(bytes));
  throw new ImportError("表格只支持 .xlsx、.csv");
}

// ---------------------------------------------------------------- 列

export type ImportField = "sku" | "name" | "category" | "sellingPoints" | "image";

/** 表头别名，比较时忽略大小写、空格和标点。 */
const HEADER_ALIASES: Record<ImportField, string[]> = {
  sku: ["sku", "货号", "商品编码", "商品编号", "款号", "编码", "skuid", "sku编码", "商家编码"],
  name: ["name", "名称", "商品名称", "商品名", "品名", "标题", "商品标题", "title", "productname"],
  category: ["category", "类目", "分类", "品类", "商品类目", "商品分类"],
  sellingPoints: ["sellingpoints", "卖点", "商品卖点", "卖点描述", "sellingpoint", "features"],
  image: ["image", "图片", "商品图", "主图", "图片文件", "图片文件名", "imagefile", "imagename", "picture"],
};

const normalizeHeader = (s: string) => s.toLowerCase().replace(/[\s_\-—:：()（）[\]【】.·/\\]+/g, "");

export interface ColumnMap {
  sku: number;
  name?: number;
  category?: number;
  /** 卖点可以是一列（用逗号、顿号、分号、换行分隔），也可以是「卖点1、卖点2…」多列 */
  sellingPoints: number[];
  image?: number;
}

export function mapColumns(header: string[]): ColumnMap | null {
  const found: Partial<Record<ImportField, number>> = {};
  const points: number[] = [];
  header.forEach((h, i) => {
    const key = normalizeHeader(h);
    if (!key) return;
    if (/^(卖点|sellingpoint|feature)s?\d+$/.test(key)) {
      points.push(i);
      return;
    }
    for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [ImportField, string[]][]) {
      if (found[field] === undefined && aliases.includes(key)) {
        found[field] = i;
        if (field === "sellingPoints") points.unshift(i);
        return;
      }
    }
  });
  if (found.sku === undefined) return null;
  return { sku: found.sku, name: found.name, category: found.category, sellingPoints: points, image: found.image };
}

export const SELLING_POINT_SPLIT = /[,，、;；|\n]/;
export const SKU_PATTERN = /^[A-Za-z0-9_-]+$/;
export const LIMITS = { sku: 64, name: 100, category: 50, point: 30, points: 8, rows: 5000 } as const;

export interface ImportRow {
  /** 表格里的行号（从 1 开始，含表头），用于提示 */
  line: number;
  sku: string;
  /** undefined：表格里没有这一列或单元格为空，更新时保留原值 */
  name?: string;
  category?: string;
  sellingPoints?: string[];
  /** 图片列写的文件名 */
  image?: string;
}

export interface RowProblem {
  line: number;
  sku?: string;
  message: string;
}

/** 表格 → 商品行。第一行非空行是表头；空行跳过；同一个 SKU 出现多次只保留第一次并报错。 */
export function parseProductRows(table: string[][]): { rows: ImportRow[]; problems: RowProblem[]; columns: ColumnMap } {
  const headerAt = table.findIndex((r) => r.some((c) => c.trim()));
  if (headerAt < 0) throw new ImportError("表格是空的");
  const columns = mapColumns(table[headerAt]!);
  if (!columns) throw new ImportError("表头里没有 SKU 列（可以写 SKU、货号、商品编码）");

  const rows: ImportRow[] = [];
  const problems: RowProblem[] = [];
  const seen = new Map<string, number>();
  const cell = (r: string[], i: number | undefined) => (i === undefined ? "" : (r[i] ?? "").trim());
  for (let i = headerAt + 1; i < table.length; i++) {
    const r = table[i]!;
    if (!r.some((c) => c.trim())) continue;
    const line = i + 1;
    const sku = cell(r, columns.sku);
    if (!sku) {
      problems.push({ line, message: "没有填 SKU" });
      continue;
    }
    const key = sku.toLowerCase();
    if (seen.has(key)) {
      problems.push({ line, sku, message: `SKU 和第 ${seen.get(key)} 行重复，这一行不导入` });
      continue;
    }
    seen.set(key, line);
    if (rows.length + problems.length >= LIMITS.rows) throw new ImportError(`一次最多导入 ${LIMITS.rows} 个商品`);
    const points = columns.sellingPoints
      .flatMap((c) => cell(r, c).split(SELLING_POINT_SPLIT))
      .map((s) => s.trim())
      .filter(Boolean);
    rows.push({
      line,
      sku,
      name: cell(r, columns.name) || undefined,
      category: cell(r, columns.category) || undefined,
      sellingPoints: points.length ? points : undefined,
      image: cell(r, columns.image) || undefined,
    });
  }
  return { rows, problems, columns };
}

/** 单行的字段校验（和 createProductSchema 的规则一致）。返回问题列表，空数组表示通过。 */
export function checkRow(row: Pick<ImportRow, "sku" | "name" | "category" | "sellingPoints">, creating: boolean): string[] {
  const out: string[] = [];
  if (row.sku.length > LIMITS.sku || !SKU_PATTERN.test(row.sku)) out.push("SKU 只能包含字母、数字、- 和 _，最长 64 位");
  if (creating && !row.name) out.push("新商品要填名称");
  if (row.name && row.name.length > LIMITS.name) out.push(`名称超过 ${LIMITS.name} 字`);
  if (row.category && row.category.length > LIMITS.category) out.push(`类目超过 ${LIMITS.category} 字`);
  if (row.sellingPoints) {
    if (row.sellingPoints.length > LIMITS.points) out.push(`卖点最多 ${LIMITS.points} 条`);
    if (row.sellingPoints.some((p) => p.length > LIMITS.point)) out.push(`每条卖点不超过 ${LIMITS.point} 字`);
  }
  return out;
}

// ---------------------------------------------------------------- 图片

const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;

/** zip 里可以导入的图片：跳过 macOS 的 __MACOSX、隐藏文件和非图片。 */
export function isImportableImage(path: string): boolean {
  const parts = path.split("/");
  const base = parts[parts.length - 1]!;
  return IMAGE_EXT.test(base) && !base.startsWith(".") && !parts.some((p) => p === "__MACOSX");
}

export function mimeOfImage(path: string): string {
  const ext = path.toLowerCase().split(".").pop();
  return ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
}

const baseName = (p: string) => p.split("/").pop()!;
const stem = (p: string) => baseName(p).replace(/\.[^.]+$/, "");
const natural = (a: string, b: string) => a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" });
/** 一个 SKU 有多张图时优先选主图：文件名带「主图」「main」「正面」，或者序号是 1 */
const MAIN_HINT = /主图|正面|main|front|(^|[-_ (（])0*1\)?$/i;
const byPreference = (a: string, b: string) => Number(!MAIN_HINT.test(stem(a))) - Number(!MAIN_HINT.test(stem(b))) || natural(a, b);

/**
 * 图片文件名对应的 SKU 候选：文件名本身，按 - _ 空格 . 括号 切掉后缀的各个前缀，以及所在文件夹名。
 * 「ABC-12-3.jpg」→ ABC-12-3、ABC-12、ABC。用于只传图片、按 SKU 补图时先查哪些 SKU 存在。
 */
export function skuCandidates(path: string): string[] {
  const out = new Set<string>();
  const s = stem(path);
  out.add(s);
  for (let i = s.length - 1; i > 0; i--) if (/[-_ .(（]/.test(s[i]!)) out.add(s.slice(0, i).trim());
  const dirs = path.split("/").slice(0, -1);
  for (const d of dirs) out.add(d.trim());
  return [...out].filter((c) => c && SKU_PATTERN.test(c) && c.length <= LIMITS.sku);
}

/**
 * 给每个 SKU 找一张图（规则按优先级）：
 * 1. 表格的图片列写了文件名：按完整路径或文件名匹配（不区分大小写）
 * 2. 文件名就是 SKU：SKU-1023.jpg
 * 3. SKU 命名的文件夹：SKU-1023/任意名字.jpg
 * 4. 文件名以 SKU 开头再接分隔符：SKU-1023_主图.jpg、SKU-1023 (2).jpg
 * 3、4 有多张时优先选文件名带「主图」「main」「正面」或序号 1 的，其余按文件名自然排序。
 * 一张图只给一个 SKU；规则 4 里一张图同时匹配多个 SKU 时给最长的那个（「A1-2.jpg」属于 A1-2 而不是 A1）。
 */
export function matchImages(rows: { sku: string; image?: string }[], files: string[]): Map<string, string> {
  const images = files.filter(isImportableImage).sort(byPreference);
  const result = new Map<string, string>();
  const used = new Set<string>();
  const take = (sku: string, file: string | undefined) => {
    if (!file || result.has(sku) || used.has(file)) return;
    result.set(sku, file);
    used.add(file);
  };

  const byPath = new Map<string, string>();
  const byBase = new Map<string, string>();
  const byStem = new Map<string, string>();
  for (const f of images) {
    byPath.set(f.toLowerCase(), f);
    if (!byBase.has(baseName(f).toLowerCase())) byBase.set(baseName(f).toLowerCase(), f);
    if (!byStem.has(stem(f).toLowerCase())) byStem.set(stem(f).toLowerCase(), f);
  }

  for (const r of rows) {
    if (!r.image) continue;
    const want = r.image.replace(/\\/g, "/").toLowerCase();
    take(r.sku, byPath.get(want) ?? byBase.get(baseName(want)) ?? (IMAGE_EXT.test(want) ? undefined : byStem.get(baseName(want))));
  }
  for (const r of rows) take(r.sku, byStem.get(r.sku.toLowerCase()));
  for (const r of rows) {
    if (result.has(r.sku)) continue;
    const dir = r.sku.toLowerCase();
    take(
      r.sku,
      images.find((f) => !used.has(f) && f.toLowerCase().split("/").slice(0, -1).includes(dir)),
    );
  }

  // 规则 4：先给每张图找最长的 SKU 前缀，再按 SKU 取第一张
  const pending = rows.filter((r) => !result.has(r.sku)).map((r) => r.sku);
  if (pending.length) {
    const sorted = [...pending].sort((a, b) => b.length - a.length);
    const owner = new Map<string, string>();
    for (const f of images) {
      if (used.has(f)) continue;
      const s = stem(f).toLowerCase();
      const sku = sorted.find((k) => s.length > k.length && s.startsWith(k.toLowerCase()) && /[-_ .(（]/.test(s[k.length]!));
      if (sku) owner.set(f, sku);
    }
    for (const sku of pending) take(sku, images.find((f) => owner.get(f) === sku && !used.has(f)));
  }
  return result;
}

// ---------------------------------------------------------------- 预览

export interface ExistingProduct {
  id: string;
  sku: string;
  name: string;
  category: string | null;
  sellingPoints: string[];
  hasImage: boolean;
  archived: boolean;
}

export type PreviewAction = "create" | "update" | "unchanged" | "error";

export interface PreviewRow {
  line: number;
  sku: string;
  action: PreviewAction;
  /** 会改动的字段（update 时） */
  changes: ImportField[];
  /** 匹配到的图片路径 */
  image: string | null;
  problems: string[];
  /** 提示但不阻止导入：比如表格写了图片但没找到、商品已归档会被恢复 */
  notes: string[];
  existing: ExistingProduct | null;
  data: { name?: string; category?: string; sellingPoints?: string[] };
}

const samePoints = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * 生成预览：每行要新建、更新、不变还是有问题。existing 的 key 是小写 SKU。
 * 已存在的商品只改表格里填了的字段；空单元格保留原值。
 */
export function buildPreview(rows: ImportRow[], existing: Map<string, ExistingProduct>, images: Map<string, string>): PreviewRow[] {
  return rows.map((r) => {
    const found = existing.get(r.sku.toLowerCase()) ?? null;
    const image = images.get(r.sku) ?? null;
    const problems = checkRow(r, !found);
    const notes: string[] = [];
    if (r.image && !image) notes.push(`没找到图片「${r.image}」`);
    const data = { name: r.name, category: r.category, sellingPoints: r.sellingPoints };
    const changes: ImportField[] = [];
    if (found) {
      if (found.sku !== r.sku) notes.push(`按已有的 SKU「${found.sku}」更新`);
      if (r.name !== undefined && r.name !== found.name) changes.push("name");
      if (r.category !== undefined && r.category !== (found.category ?? "")) changes.push("category");
      if (r.sellingPoints !== undefined && !samePoints(r.sellingPoints, found.sellingPoints)) changes.push("sellingPoints");
      if (image) changes.push("image");
      if (found.archived) notes.push("这个商品已归档，导入后会恢复");
    }
    const action: PreviewAction = problems.length
      ? "error"
      : !found
        ? "create"
        : changes.length || found.archived
          ? "update"
          : "unchanged";
    return { line: r.line, sku: found?.sku ?? r.sku, action, changes, image, problems, notes, existing: found, data };
  });
}

/** 只有图片（没有表格）时：按文件名找到已存在的 SKU，生成「补图」的行。 */
export function imageOnlyRows(files: string[], existing: Map<string, ExistingProduct>): ImportRow[] {
  const skus = new Map<string, string>();
  for (const f of files.filter(isImportableImage)) {
    const hit = skuCandidates(f)
      .sort((a, b) => b.length - a.length)
      .find((c) => existing.has(c.toLowerCase()));
    if (hit) skus.set(hit.toLowerCase(), existing.get(hit.toLowerCase())!.sku);
  }
  return [...skus.values()].sort(natural).map((sku, i) => ({ line: i + 1, sku }));
}

/** 下载用的表格模板（带 BOM 的 UTF-8 CSV，Excel 直接打开不会乱码）。 */
export const IMPORT_TEMPLATE_CSV =
  "﻿SKU,商品名称,类目,卖点,图片\r\n" +
  'SKU-1023,真空保温杯 500ml,杯壶,"12 小时保温,316 不锈钢,一键开盖",SKU-1023.jpg\r\n' +
  "SKU-1024,陶瓷马克杯,杯壶,手工上釉、可进洗碗机,\r\n";
