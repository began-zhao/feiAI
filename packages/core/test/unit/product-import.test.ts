import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  IMPORT_TEMPLATE_CSV,
  ImportError,
  buildPreview,
  checkRow,
  decodeText,
  imageOnlyRows,
  isImportableImage,
  mapColumns,
  matchImages,
  parseDelimited,
  parseProductRows,
  parseXlsx,
  readTable,
  skuCandidates,
  type ExistingProduct,
} from "../../src/product-import";

/** 拼一个最小的 .xlsx：sheets 是 [文件名, sheetData XML]，第一个是默认工作表 */
function xlsx(sheetXml: string, opts: { shared?: string; prefix?: string; target?: string } = {}): Uint8Array {
  const p = opts.prefix ? `${opts.prefix}:` : "";
  const ns = opts.prefix ? ` xmlns:${opts.prefix}="http://schemas.openxmlformats.org/spreadsheetml/2006/main"` : "";
  const target = opts.target ?? "worksheets/sheet1.xml";
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0"?><${p}workbook${ns} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><${p}sheets><${p}sheet name="商品" sheetId="1" r:id="rId3"/></${p}sheets></${p}workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships><Relationship Id="rId1" Type="styles" Target="styles.xml"/><Relationship Id="rId3" Type="worksheet" Target="${target}"/></Relationships>`,
    ),
    [`xl/${target.replace(/^\//, "").replace(/^xl\//, "")}`]: strToU8(`<${p}worksheet${ns}><${p}sheetData>${sheetXml}</${p}sheetData></${p}worksheet>`),
  };
  if (opts.shared) files["xl/sharedStrings.xml"] = strToU8(`<${p}sst${ns}>${opts.shared}</${p}sst>`);
  return zipSync(files);
}

describe("decodeText", () => {
  it("UTF-8 带或不带 BOM", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...strToU8("货号")]))).toBe("货号");
    expect(decodeText(strToU8("货号"))).toBe("货号");
  });

  it("不是 UTF-8 时按 GBK 解码（中文 Excel 另存的 CSV）", () => {
    // 「货号」的 GBK 编码
    expect(decodeText(new Uint8Array([0xbb, 0xf5, 0xba, 0xc5]))).toBe("货号");
  });

  it("UTF-16 LE（Excel 的 Unicode 文本）", () => {
    const body = new Uint8Array([0xff, 0xfe, 0x53, 0x00, 0x4b, 0x00, 0x55, 0x00]);
    expect(decodeText(body)).toBe("SKU");
  });
});

describe("parseDelimited", () => {
  it("引号里的逗号、换行和转义引号", () => {
    expect(parseDelimited('a,b\r\n"x,1","line\nnext","say ""hi"""\n')).toEqual([
      ["a", "b"],
      ["x,1", "line\nnext", 'say "hi"'],
    ]);
  });

  it("自动识别制表符和分号", () => {
    expect(parseDelimited("SKU\t名称\nA\t杯子")).toEqual([
      ["SKU", "名称"],
      ["A", "杯子"],
    ]);
    expect(parseDelimited("SKU;名称\nA;杯子")).toEqual([
      ["SKU", "名称"],
      ["A", "杯子"],
    ]);
  });

  it("最后一行没有换行也保留", () => {
    expect(parseDelimited("a,b\nc,")).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
  });
});

describe("parseXlsx", () => {
  it("共享字符串、富文本、行内字符串、数字和布尔", () => {
    const rows = parseXlsx(
      xlsx(
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>` +
          `<row r="2"><c r="A2"><v>1023</v></c><c r="B2" t="inlineStr"><is><t>保温杯 &amp; 盖</t></is></c><c r="C2" t="b"><v>1</v></c></row>` +
          `<row r="3"><c r="A3"><v>6901234567890</v></c><c r="B3"><v>12.300000000000001</v></c></row>`,
        {
          shared:
            `<si><t>SKU</t></si>` +
            `<si><r><rPr><b/></rPr><t>商品</t></r><r><t xml:space="preserve">名称</t></r><rPh><t>しょうひん</t></rPh></si>` +
            `<si><t>卖点_x000D_</t></si>`,
        },
      ),
    );
    expect(rows).toEqual([
      ["SKU", "商品名称", "卖点\r"],
      ["1023", "保温杯 & 盖", "TRUE"],
      ["6901234567890", "12.3"],
    ]);
  });

  it("跳过的单元格和行补空，没有 r 属性时按顺序排", () => {
    const rows = parseXlsx(
      xlsx(`<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c></row><row r="3"><c t="str"><v>x</v></c><c t="str"><v>y</v></c></row>`),
    );
    expect(rows).toEqual([["a", "", "c"], [], ["x", "y"]]);
  });

  it("带命名空间前缀的标签、绝对路径的工作表", () => {
    const rows = parseXlsx(
      xlsx(`<x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>SKU</x:t></x:is></x:c></x:row>`, { prefix: "x", target: "/xl/worksheets/data.xml" }),
    );
    expect(rows).toEqual([["SKU"]]);
  });

  it("损坏的文件和旧版 xls 给出明确提示", () => {
    expect(() => parseXlsx(new Uint8Array([0x50, 0x4b, 1, 2, 3]))).toThrow(ImportError);
    expect(() => readTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), "a.xls")).toThrow(/xlsx/);
    expect(() => readTable(strToU8("x"), "a.pdf")).toThrow(/只支持/);
  });

  it("readTable 按扩展名分发", () => {
    expect(readTable(strToU8(IMPORT_TEMPLATE_CSV), "products.csv")[0]).toEqual(["SKU", "商品名称", "类目", "卖点", "图片"]);
    expect(readTable(xlsx(`<row r="1"><c r="A1" t="inlineStr"><is><t>SKU</t></is></c></row>`), "p.xlsx")).toEqual([["SKU"]]);
  });
});

describe("mapColumns", () => {
  it("中英文表头别名，忽略大小写空格和标点", () => {
    expect(mapColumns(["货号", "商品名称", "分类", "卖点", "主图"])).toEqual({ sku: 0, name: 1, category: 2, sellingPoints: [3], image: 4 });
    expect(mapColumns([" SKU ", "Product Name", "Category", "Selling Points", "Image File"])).toEqual({
      sku: 0,
      name: 1,
      category: 2,
      sellingPoints: [3],
      image: 4,
    });
  });

  it("卖点1、卖点2… 多列", () => {
    expect(mapColumns(["SKU", "卖点1", "卖点 2", "卖点（3）"])?.sellingPoints).toEqual([1, 2, 3]);
  });

  it("没有 SKU 列返回 null", () => {
    expect(mapColumns(["名称", "类目"])).toBeNull();
  });
});

describe("parseProductRows", () => {
  it("跳过表头前的空行和中间的空行，行号对应表格", () => {
    const { rows, problems } = parseProductRows([
      [],
      ["SKU", "名称", "卖点"],
      ["A-1", " 杯子 ", "保温，防漏、轻便"],
      ["", "", ""],
      ["A-2", "", ""],
    ]);
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { line: 3, sku: "A-1", name: "杯子", category: undefined, sellingPoints: ["保温", "防漏", "轻便"], image: undefined },
      { line: 5, sku: "A-2", name: undefined, category: undefined, sellingPoints: undefined, image: undefined },
    ]);
  });

  it("SKU 为空或重复（不区分大小写）的行报出来", () => {
    const { rows, problems } = parseProductRows([
      ["SKU", "名称"],
      ["a-1", "x"],
      ["", "没有 SKU"],
      ["A-1", "重复"],
    ]);
    expect(rows.map((r) => r.sku)).toEqual(["a-1"]);
    expect(problems).toEqual([
      { line: 3, message: "没有填 SKU" },
      { line: 4, sku: "A-1", message: "SKU 和第 2 行重复，这一行不导入" },
    ]);
  });

  it("空表格和缺 SKU 列抛出 ImportError", () => {
    expect(() => parseProductRows([[], [""]])).toThrow("表格是空的");
    expect(() => parseProductRows([["名称"], ["x"]])).toThrow(/SKU 列/);
  });
});

describe("checkRow", () => {
  it("新建要求名称，SKU 格式和长度限制", () => {
    expect(checkRow({ sku: "A 1" }, false)).toEqual(["SKU 只能包含字母、数字、- 和 _，最长 64 位"]);
    expect(checkRow({ sku: "A1" }, true)).toEqual(["新商品要填名称"]);
    expect(checkRow({ sku: "A1" }, false)).toEqual([]);
    expect(checkRow({ sku: "A1", name: "x".repeat(101), sellingPoints: Array(9).fill("y") }, true)).toEqual([
      "名称超过 100 字",
      "卖点最多 8 条",
    ]);
  });
});

describe("matchImages", () => {
  const files = [
    "__MACOSX/._A-1.jpg",
    "imgs/.DS_Store",
    "imgs/A-1.JPG",
    "imgs/A-1-2.png",
    "imgs/A-1_detail.jpg",
    "B-7/背面.jpg",
    "B-7/正面.jpg",
    "C-3 (2).webp",
    "C-3 (1).webp",
    "notes.txt",
    "custom/hero shot.png",
  ];

  it("按优先级匹配，一张图只给一个 SKU", () => {
    const m = matchImages([{ sku: "A-1" }, { sku: "A-1-2" }, { sku: "B-7" }, { sku: "C-3" }, { sku: "D-9", image: "hero shot.png" }, { sku: "E-0" }], files);
    expect(Object.fromEntries(m)).toEqual({
      "A-1": "imgs/A-1.JPG",
      "A-1-2": "imgs/A-1-2.png",
      // 文件夹里优先选「正面」「主图」
      "B-7": "B-7/正面.jpg",
      "C-3": "C-3 (1).webp",
      "D-9": "custom/hero shot.png",
    });
  });

  it("多张图时优先主图，其余按自然排序", () => {
    expect(matchImages([{ sku: "K" }], ["K/细节.jpg", "K/主图.jpg"]).get("K")).toBe("K/主图.jpg");
    expect(matchImages([{ sku: "K" }], ["K_10.jpg", "K_2.jpg", "K_1.jpg"]).get("K")).toBe("K_1.jpg");
    expect(matchImages([{ sku: "K" }], ["K_10.jpg", "K_2.jpg"]).get("K")).toBe("K_2.jpg");
  });

  it("前缀匹配给最长的 SKU：A-1-2_x.jpg 属于 A-1-2", () => {
    const m = matchImages([{ sku: "A-1" }, { sku: "A-1-2" }], ["A-1-2_x.jpg", "A-1_y.jpg"]);
    expect(Object.fromEntries(m)).toEqual({ "A-1": "A-1_y.jpg", "A-1-2": "A-1-2_x.jpg" });
  });

  it("图片列写的文件名可以不带扩展名，大小写不敏感", () => {
    expect(matchImages([{ sku: "X", image: "HERO SHOT" }], files).get("X")).toBe("custom/hero shot.png");
    expect(matchImages([{ sku: "X", image: "missing.jpg" }], files).get("X")).toBeUndefined();
  });

  it("isImportableImage 跳过隐藏文件和 __MACOSX", () => {
    expect(files.filter(isImportableImage)).toHaveLength(8);
  });
});

describe("skuCandidates / imageOnlyRows", () => {
  it("文件名、各级前缀和文件夹名", () => {
    expect(skuCandidates("photos/ABC-12-3.jpg")).toEqual(["ABC-12-3", "ABC-12", "ABC", "photos"]);
    expect(skuCandidates("新品/主图.jpg")).toEqual([]);
  });

  it("只有图片时按已存在的 SKU 生成补图行，取最长匹配", () => {
    const existing = new Map<string, ExistingProduct>(
      ["ABC", "ABC-12"].map((sku) => [sku.toLowerCase(), { id: sku, sku, name: sku, category: null, sellingPoints: [], hasImage: false, archived: false }]),
    );
    expect(imageOnlyRows(["abc-12-3.jpg", "ABC_x.png", "zzz.jpg"], existing)).toEqual([
      { line: 1, sku: "ABC" },
      { line: 2, sku: "ABC-12" },
    ]);
  });
});

describe("buildPreview", () => {
  const old: ExistingProduct = { id: "p1", sku: "A-1", name: "旧名", category: "杯壶", sellingPoints: ["保温"], hasImage: true, archived: false };

  it("新建、更新、不变、错误", () => {
    const rows = buildPreview(
      [
        { line: 2, sku: "N-1", name: "新品" },
        { line: 3, sku: "a-1", name: "新名", sellingPoints: ["保温"] },
        { line: 4, sku: "B-1", category: "" },
        { line: 5, sku: "C-1" },
      ],
      new Map([
        ["a-1", old],
        ["b-1", { ...old, id: "p2", sku: "B-1", category: null }],
      ]),
      new Map([["N-1", "N-1.jpg"]]),
    );
    expect(rows.map((r) => [r.sku, r.action, r.changes, r.image])).toEqual([
      ["N-1", "create", [], "N-1.jpg"],
      ["A-1", "update", ["name"], null],
      ["B-1", "unchanged", [], null],
      ["C-1", "error", [], null],
    ]);
    expect(rows[1]!.notes).toEqual(["按已有的 SKU「A-1」更新"]);
    expect(rows[3]!.problems).toEqual(["新商品要填名称"]);
  });

  it("只换图片也算更新；已归档的商品导入后恢复", () => {
    const [img, archived] = buildPreview(
      [
        { line: 2, sku: "A-1" },
        { line: 3, sku: "Z-1", image: "nope.jpg" },
      ],
      new Map([
        ["a-1", old],
        ["z-1", { ...old, sku: "Z-1", archived: true }],
      ]),
      new Map([["A-1", "A-1.png"]]),
    );
    expect([img!.action, img!.changes]).toEqual(["update", ["image"]]);
    expect(archived!.action).toBe("update");
    expect(archived!.notes).toEqual(["没找到图片「nope.jpg」", "这个商品已归档，导入后会恢复"]);
  });
});
