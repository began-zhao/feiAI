import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT,
  SAMPLE_PRODUCT_DATA,
  allFontFiles,
  contentScale,
  defaultLayoutDoc,
  docFonts,
  fillText,
  fontChain,
  fontFile,
  layoutText,
  newImageLayer,
  newShapeLayer,
  newTextLayer,
  placeLayer,
  renderLayout,
  resizeDoc,
  segment,
  textPath,
  textVars,
  type FontLike,
  type FontStore,
  type LayoutDoc,
  type TextStyle,
} from "../../src/layout";

// ---------- 假字体：中文 1em，其余 0.5em，每个字形是一个小方块 ----------

const CJK = /[　-鿿＀-￯]/;
function fakeFont(has: (ch: string) => boolean = () => true): FontLike {
  return {
    unitsPerEm: 1000,
    ascent: 800,
    descent: -200,
    hasGlyphForCodePoint: (cp) => has(String.fromCodePoint(cp)),
    layout(text) {
      const chars = [...text];
      return {
        glyphs: chars.map((c) => ({
          id: c.codePointAt(0)!,
          codePoints: [c.codePointAt(0)!],
          path: {
            commands: [
              { command: "moveTo", args: [0, 0] },
              { command: "lineTo", args: [100, 0] },
              { command: "lineTo", args: [100, 100] },
              { command: "closePath", args: [] },
            ],
          },
        })),
        positions: chars.map((c) => ({ xAdvance: CJK.test(c) ? 1000 : 500, xOffset: 0, yOffset: 0 })),
      };
    },
  };
}

const style = (over: Partial<TextStyle> = {}): TextStyle => ({ size: 10, lineHeight: 1.5, letterSpacing: 0, align: "left", valign: "top", ...over });
const lineTexts = (text: string, w: number, s: Partial<TextStyle> = {}, h = 1000) => {
  const lay = layoutText(text, [fakeFont()], style(s), w, h);
  return lay.lines.map((l) => l.glyphs.map((g) => String.fromCodePoint(g.id)).join(""));
};

describe("断行", () => {
  it("segment：中文按字，英文按词，空格单独一项，避头尾标点并到相邻单位", () => {
    expect(segment("保温杯 cup，好").map((s) => s.text)).toEqual(["保", "温", "杯", " ", "cup，", "好"]);
    expect(segment("（新品）上市").map((s) => s.text)).toEqual(["（新", "品）", "上", "市"]);
    expect(segment("¥99").map((s) => s.text)).toEqual(["¥99"]);
  });

  it("按宽度断行，行尾空格不占位", () => {
    // 宽 40px、字号 10：一行 4 个中文
    expect(lineTexts("一二三四五六七", 40)).toEqual(["一二三四", "五六七"]);
    expect(lineTexts("ab cd ef", 30)).toEqual(["ab cd", "ef"]);
  });

  it("句号不出现在行首", () => {
    expect(lineTexts("一二三四。五", 40)).toEqual(["一二三", "四。五"]);
  });

  it("过长的英文单词按字母拆开", () => {
    expect(lineTexts("abcdefghij", 20)).toEqual(["abcd", "efgh", "ij"]);
  });

  it("换行符分段", () => {
    expect(lineTexts("一\n二", 100)).toEqual(["一", "二"]);
  });

  it("字间距（单位 em）计入宽度", () => {
    expect(lineTexts("一二三四", 40, { letterSpacing: 0.1 })).toEqual(["一二三", "四"]);
  });
});

describe("放不下时", () => {
  it("超过 maxLines 截断，最后一行加省略号", () => {
    const lay = layoutText("一二三四五六七八九十", [fakeFont()], style({ maxLines: 2 }), 40, 1000);
    expect(lay.truncated).toBe(true);
    expect(lay.lines).toHaveLength(2);
    const last = lay.lines[1]!.glyphs.map((g) => String.fromCodePoint(g.id)).join("");
    expect(last.endsWith("…")).toBe(true);
    expect(lay.lines[1]!.width).toBeLessThanOrEqual(40 + 1e-6);
  });

  it("高度也限制行数", () => {
    // 行高 15px，高 31px 只能放 2 行
    expect(layoutText("一二三四五六七八九十", [fakeFont()], style(), 40, 31).lines).toHaveLength(2);
  });

  it("有 minSize 时先缩小字号（精确到 0.5px），不截断", () => {
    const lay = layoutText("一二三四五六", [fakeFont()], style({ size: 20, minSize: 8, maxLines: 1 }), 60, 1000);
    expect(lay.shrunk).toBe(true);
    expect(lay.truncated).toBe(false);
    expect(lay.size).toBe(10);
    expect(lay.lines).toHaveLength(1);
  });

  it("缩到 minSize 仍放不下就截断", () => {
    const lay = layoutText("一二三四五六七八九十", [fakeFont()], style({ size: 20, minSize: 10, maxLines: 1 }), 40, 1000);
    expect(lay).toMatchObject({ size: 10, shrunk: true, truncated: true });
  });
});

describe("字体回退", () => {
  it("主字体没有的字用后面的字体，都没有的记为缺字", () => {
    const primary = fakeFont((c) => c !== "龘" && c !== "𠀀");
    const fallback = fakeFont((c) => c === "龘");
    const lay = layoutText("好龘𠀀", [primary, fallback], style(), 100, 100);
    expect(lay.lines[0]!.glyphs.map((g) => g.font)).toEqual([0, 1, 0]);
    expect(lay.missing).toEqual(["𠀀"]);
  });

  it("fontChain：所选字体 → 同字重思源黑体 → 思源黑体常规，去重", () => {
    expect(fontChain("smiley-sans", 700)).toEqual([
      "smiley-sans-chinese-simplified-400-italic.woff",
      "noto-sans-sc-chinese-simplified-700-normal.woff",
      "noto-sans-sc-chinese-simplified-400-normal.woff",
    ]);
    expect(fontChain(DEFAULT_FONT, 400)).toEqual(["noto-sans-sc-chinese-simplified-400-normal.woff"]);
    expect(fontFile("unknown", 850)).toBe("noto-sans-sc-chinese-simplified-900-normal.woff");
    expect(allFontFiles()).toContain("zcool-qingke-huangyou-chinese-simplified-400-normal.woff");
  });
});

describe("textPath", () => {
  it("居中对齐时按行宽偏移，Y 轴翻转", () => {
    const fonts = [fakeFont()];
    const lay = layoutText("一", fonts, style(), 100, 100);
    const d = textPath(lay, fonts, 0, 0, 100, "center");
    // 一个字宽 10px，居中后从 x=45 开始；基线 = 半行距 2.5 + 上升 8 = 10.5
    expect(d.startsWith("M45 10.5L46 10.5L46 9.5Z")).toBe(true);
  });
});

describe("商品变量", () => {
  const p = { name: "保温杯", sku: "S1", category: null, sellingPoints: ["保温", ""] };

  it("textVars 只认识已知变量", () => {
    expect(textVars("{商品名} {卖点1} {价格} {商品名}")).toEqual(["商品名", "卖点1"]);
  });

  it("fillText 替换变量，不认识的原样保留", () => {
    expect(fillText("{商品名}·{卖点1}·{价格}", p)).toEqual({ text: "保温杯·保温·{价格}", empty: false });
    expect(fillText("{卖点}", p).text).toBe("保温");
  });

  it("变量全是空的，整个图层算空", () => {
    expect(fillText("✓ {卖点2}", p).empty).toBe(true);
    expect(fillText("{类目}", p).empty).toBe(true);
    expect(fillText("  ", p).empty).toBe(true);
    expect(fillText("{卖点1}{卖点2}", p).empty).toBe(false);
  });
});

describe("换尺寸", () => {
  const doc = { width: 800, height: 800 };

  it("尺寸不变时原样返回", () => {
    expect(placeLayer({ x: 10, y: 20, w: 30, h: 40, pinX: "left", pinY: "top" }, doc, 800, 800)).toEqual({ x: 10, y: 20, w: 30, h: 40 });
  });

  it("按较短边缩放内容", () => {
    expect(contentScale(doc, 750, 1000)).toBeCloseTo(750 / 800);
  });

  it("各种约束：靠左上、靠右下、居中、拉伸", () => {
    const W = 1080;
    const H = 1440;
    const s = contentScale(doc, W, H); // 1.35
    expect(placeLayer({ x: 48, y: 44, w: 200, h: 80, pinX: "left", pinY: "top" }, doc, W, H)).toEqual({ x: 48 * s, y: 44 * s, w: 200 * s, h: 80 * s });
    const br = placeLayer({ x: 700, y: 700, w: 100, h: 100, pinX: "right", pinY: "bottom" }, doc, W, H);
    expect(br.x + br.w).toBeCloseTo(W);
    expect(br.y + br.h).toBeCloseTo(H);
    const c = placeLayer({ x: 300, y: 350, w: 200, h: 100, pinX: "center", pinY: "middle" }, doc, W, H);
    expect(c.x + c.w / 2).toBeCloseTo(W / 2);
    expect(c.y + c.h / 2).toBeCloseTo(H / 2);
    expect(placeLayer({ x: 0, y: 0, w: 800, h: 800, pinX: "stretch", pinY: "stretch" }, doc, W, H)).toEqual({ x: 0, y: 0, w: W, h: H });
  });

  it("resizeDoc：字号、圆角、内边距一起缩放", () => {
    const d = defaultLayoutDoc(800, 800);
    const r = resizeDoc(d, 400, 400);
    const title = r.layers.find((l) => l.name === "标题")!;
    const tag = r.layers.find((l) => l.name === "标签")!;
    expect(title.type === "text" && title.size).toBe(28);
    expect(tag.type === "text" && tag.box?.radius).toBe(18);
    expect(tag.y + tag.h).toBeCloseTo(400 - 48 / 2, 0);
    expect(resizeDoc(d, 800, 800)).toBe(d);
  });
});

describe("renderLayout", () => {
  const files = new Map<string, FontLike>();
  const font = fakeFont();
  for (const f of allFontFiles()) files.set(f, font);
  const fonts: FontStore = { get: (f) => files.get(f) };

  function doc(layers: LayoutDoc["layers"]): LayoutDoc {
    return { v: 1, width: 400, height: 400, background: { color: "#ffffff" }, palette: [], layers };
  }

  it("输出完整的 SVG，图片、色块、文字都在", () => {
    const d = doc([
      newImageLayer({ id: "img", w: 400, h: 400 }),
      newShapeLayer({ id: "sh", fill: { color: "#ff0000", color2: "#0000ff", angle: 90 } }),
      newTextLayer({ id: "tx", text: "{商品名}", size: 20 }),
    ]);
    const r = renderLayout(d, { product: SAMPLE_PRODUCT_DATA, fonts, image: () => ({ href: "/api/files/a.jpg?x=1&y=2" }) });
    expect(r.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"')).toBe(true);
    expect(r.svg).toContain('href="/api/files/a.jpg?x=1&amp;y=2"');
    expect(r.svg).toContain("<linearGradient");
    expect(r.svg).toContain("<path d=");
    expect(r.issues).toEqual([]);
  });

  it("按输出尺寸重排", () => {
    const r = renderLayout(doc([]), { width: 750, height: 1000, product: SAMPLE_PRODUCT_DATA, fonts, image: () => null });
    expect([r.width, r.height]).toEqual([750, 1000]);
    expect(r.svg).toContain('viewBox="0 0 750 1000"');
  });

  it("报告问题：缺图、字体未加载、文字为空、截断、缩小、缺字", () => {
    const sparse: FontStore = { get: (f) => (f.startsWith("smiley") ? undefined : font) };
    const missingFont = fakeFont((c) => c !== "龘");
    const d = doc([
      newImageLayer({ id: "img" }),
      newTextLayer({ id: "loading", font: "smiley-sans" }),
      newTextLayer({ id: "empty", text: "{卖点3}" }),
      newTextLayer({ id: "cut", text: "一二三四五六七八九十", w: 40, size: 10, maxLines: 1 }),
      newTextLayer({ id: "shrink", text: "一二三四", w: 40, size: 20, minSize: 5, maxLines: 1 }),
    ]);
    const r = renderLayout(d, { product: { ...SAMPLE_PRODUCT_DATA, sellingPoints: ["a"] }, fonts: sparse, image: () => null });
    expect(r.issues).toEqual([
      { layer: "img", kind: "no-image" },
      { layer: "loading", kind: "font-loading" },
      { layer: "empty", kind: "empty" },
      { layer: "cut", kind: "truncated" },
      { layer: "shrink", kind: "shrunk", detail: "10" },
    ]);
    const store: FontStore = { get: () => missingFont };
    const m = renderLayout(doc([newTextLayer({ id: "m", text: "龘" })]), { product: SAMPLE_PRODUCT_DATA, fonts: store, image: () => null });
    expect(m.issues).toEqual([{ layer: "m", kind: "missing-glyphs", detail: "龘" }]);
  });

  it("隐藏和完全透明的图层不画；编辑器里缺图画占位框", () => {
    const d = doc([newShapeLayer({ id: "a", hidden: true }), newShapeLayer({ id: "b", opacity: 0 }), newImageLayer({ id: "c" })]);
    const plain = renderLayout(d, { product: SAMPLE_PRODUCT_DATA, fonts, image: () => null });
    expect(plain.svg).not.toContain("<rect x=");
    const editor = renderLayout(d, { product: SAMPLE_PRODUCT_DATA, fonts, image: () => null, placeholders: true });
    expect(editor.svg).toContain('stroke-dasharray="8 6"');
  });

  it("非法颜色不会注入 SVG", () => {
    const d = doc([newShapeLayer({ id: "s", fill: { color: '"/><script>alert(1)</script>' } })]);
    const r = renderLayout(d, { product: SAMPLE_PRODUCT_DATA, fonts, image: () => null });
    expect(r.svg).not.toContain("<script");
    expect(r.svg).toContain('fill="#000000"');
  });

  it("docFonts 只收集可见文字图层的字体链", () => {
    const d = doc([newTextLayer({ font: "smiley-sans", weight: 400 }), newTextLayer({ font: "noto-serif-sc", hidden: true })]);
    expect(docFonts(d)).toEqual(["smiley-sans-chinese-simplified-400-italic.woff", "noto-sans-sc-chinese-simplified-400-normal.woff"]);
  });
});
