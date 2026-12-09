/**
 * 文字排版：断行、字体回退、自动缩小、超出截断，输出字形轮廓。纯函数。
 *
 * 不依赖浏览器或系统字体：字形来自 fontkit 解析的字体文件，转成 SVG 路径，
 * 所以编辑器里看到的和服务端导出的图逐像素一致，服务器也不需要装中文字体。
 *
 * 断行规则：
 * - 中日文按字断行，拉丁字母和数字按词断行，过长的词再按字母断开；
 * - 避头尾：句末标点不出现在行首，开括号和货币符号不出现在行尾；
 * - 空格只在行中间占位，行首行尾的空格不计宽度。
 */

/** fontkit 字体对象用到的部分。 */
export interface FontLike {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  hasGlyphForCodePoint(cp: number): boolean;
  layout(
    text: string,
    features?: Record<string, boolean> | string[],
  ): {
    glyphs: { id: number; codePoints: number[]; path: { commands: { command: string; args: number[] }[] } }[];
    positions: { xAdvance: number; xOffset: number; yOffset: number }[];
  };
}

export interface FontStore {
  get(file: string): FontLike | undefined;
}

interface Glyph {
  /** 在字体链里的下标 */
  font: number;
  id: number;
  path: { commands: { command: string; args: number[] }[] };
  /** 以下单位都是 em（除以 unitsPerEm 之后） */
  adv: number;
  dx: number;
  dy: number;
}

interface Unit {
  glyphs: Glyph[];
  /** em，不含字间距 */
  width: number;
  space: boolean;
  text: string;
}

export interface TextStyle {
  size: number;
  lineHeight: number;
  letterSpacing: number;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  maxLines?: number;
  minSize?: number;
}

export interface LaidLine {
  glyphs: (Glyph & { x: number })[];
  width: number;
}

export interface TextLayout {
  size: number;
  lines: LaidLine[];
  lineHeight: number;
  /** 第一行基线到文字块顶部的距离 */
  ascent: number;
  /** 文字块的实际宽高 */
  width: number;
  height: number;
  truncated: boolean;
  shrunk: boolean;
  /** 所有字体里都没有的字 */
  missing: string[];
}

const CJK =
  /[⺀-⿿　-〿぀-ヿ㄀-ㄯ㆐-ㇿ㐀-䶿一-鿿가-힯豈-﫿︰-﹏＀-￯]|[\u{20000}-\u{3FFFF}]/u;
/** 不能出现在行首 */
const NO_START = new Set([..."，。、！？：；）」』》】〉〕”’…—～·,.!?:;)]}%‰℃°"]);
/** 不能出现在行尾 */
const NO_END = new Set([..."（「『《【〈〔“‘([{¥￥$€£#"]);
const SPACE = /^[ \t　]$/;

/** 拆成断行单位：中文一字一个，拉丁按词，空格单独一个，再按避头尾规则合并。 */
export function segment(text: string): { text: string; space: boolean }[] {
  const raw: { text: string; space: boolean }[] = [];
  let word = "";
  const flush = () => {
    if (word) raw.push({ text: word, space: false });
    word = "";
  };
  for (const ch of text) {
    if (SPACE.test(ch)) {
      flush();
      raw.push({ text: ch, space: true });
    } else if (CJK.test(ch) || NO_START.has(ch) || NO_END.has(ch)) {
      flush();
      raw.push({ text: ch, space: false });
    } else {
      word += ch;
    }
  }
  flush();

  const out: { text: string; space: boolean }[] = [];
  let carry = "";
  for (const u of raw) {
    if (u.space) {
      if (carry) out.push({ text: carry, space: false });
      carry = "";
      out.push(u);
      continue;
    }
    const t = carry + u.text;
    carry = "";
    const first = [...u.text][0]!;
    const prev = out.at(-1);
    if (NO_START.has(first) && prev && !prev.space) prev.text += t;
    else if (NO_END.has([...t].at(-1)!)) carry = t;
    else out.push({ text: t, space: false });
  }
  if (carry) out.push({ text: carry, space: false });
  return out;
}

/** 字形和断行单位的缓存：自动缩小时会用不同字号反复排版，字形只取一次。 */
const unitCache = new WeakMap<FontLike, Map<string, Unit>>();
const fontIds = new WeakMap<FontLike, number>();
let nextFontId = 0;
function fontId(f: FontLike): number {
  let id = fontIds.get(f);
  if (id === undefined) fontIds.set(f, (id = nextFontId++));
  return id;
}

function shapeUnit(fonts: FontLike[], text: string, space: boolean, noLiga: boolean, missing: Set<string>): Unit {
  const primary = fonts[0]!;
  const key = `${noLiga ? 1 : 0}|${fonts.map(fontId).join(",")}|${text}`;
  let cache = unitCache.get(primary);
  if (!cache) unitCache.set(primary, (cache = new Map()));
  const hit = cache.get(key);
  if (hit) {
    for (const ch of text) if (!fonts.some((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)!))) missing.add(ch);
    return hit;
  }

  // 按「哪个字体有这个字」切成若干段，每段整体交给 fontkit 排（保留字距调整和连字）
  const runs: { font: number; text: string }[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let fi = fonts.findIndex((f) => f.hasGlyphForCodePoint(cp));
    if (fi < 0) {
      missing.add(ch);
      fi = -1;
    }
    const last = runs.at(-1);
    if (last && last.font === fi) last.text += ch;
    else runs.push({ font: fi, text: ch });
  }

  const glyphs: Glyph[] = [];
  let width = 0;
  for (const run of runs) {
    if (run.font < 0) {
      // 没有字形：留出半个字宽，不画东西
      for (const _ of run.text) {
        glyphs.push({ font: 0, id: -1, path: { commands: [] }, adv: 0.5, dx: 0, dy: 0 });
        width += 0.5;
      }
      continue;
    }
    const font = fonts[run.font]!;
    const upm = font.unitsPerEm;
    const laid = font.layout(run.text, noLiga ? { liga: false, clig: false } : undefined);
    laid.glyphs.forEach((g, i) => {
      const p = laid.positions[i]!;
      glyphs.push({ font: run.font, id: g.id, path: g.path, adv: p.xAdvance / upm, dx: p.xOffset / upm, dy: p.yOffset / upm });
      width += p.xAdvance / upm;
    });
  }
  const unit: Unit = { glyphs, width, space, text };
  if (cache.size > 4000) cache.clear();
  cache.set(key, unit);
  return unit;
}

function unitWidth(u: Unit, ls: number) {
  return u.width + ls * u.glyphs.length;
}

/** 把一个过宽的单位按字形拆开。 */
function splitUnit(u: Unit): Unit[] {
  return u.glyphs.map((g) => ({ glyphs: [g], width: g.adv, space: false, text: "" }));
}

/** 贪心断行，返回每行的单位列表（em）。 */
function breakLines(paragraphs: Unit[][], maxW: number, ls: number): { units: Unit[]; width: number }[] {
  const lines: { units: Unit[]; width: number }[] = [];
  for (const units of paragraphs) {
    let cur: Unit[] = [];
    let w = 0;
    const push = () => {
      while (cur.length && cur.at(-1)!.space) w -= unitWidth(cur.pop()!, ls);
      lines.push({ units: cur, width: Math.max(0, w - (cur.length ? ls : 0)) });
      cur = [];
      w = 0;
    };
    const queue = [...units];
    while (queue.length) {
      const u = queue.shift()!;
      if (u.space && cur.length === 0) continue;
      const uw = unitWidth(u, ls);
      if (cur.length === 0 || w + uw - ls <= maxW + 1e-6 || u.space) {
        if (cur.length === 0 && uw - ls > maxW + 1e-6 && u.glyphs.length > 1) {
          queue.unshift(...splitUnit(u));
          continue;
        }
        cur.push(u);
        w += uw;
      } else {
        push();
        queue.unshift(u);
      }
    }
    push();
  }
  return lines;
}

function toLaid(units: Unit[], ls: number): LaidLine {
  const glyphs: (Glyph & { x: number })[] = [];
  let x = 0;
  for (const u of units) {
    for (const g of u.glyphs) {
      glyphs.push({ ...g, x });
      x += g.adv + ls;
    }
  }
  return { glyphs, width: Math.max(0, x - (glyphs.length ? ls : 0)) };
}

/**
 * 在 boxW × boxH 里排一段文字。放不下时：有 minSize 先逐步缩小字号，仍放不下就截断，
 * 最后一行末尾加省略号。行数上限取 maxLines 和高度能容纳的行数中较小的。
 */
export function layoutText(text: string, fonts: FontLike[], style: TextStyle, boxW: number, boxH: number): TextLayout {
  const missing = new Set<string>();
  const primary = fonts[0]!;
  const ascEm = primary.ascent / primary.unitsPerEm;
  const descEm = -primary.descent / primary.unitsPerEm;
  const ls = style.letterSpacing;
  const noLiga = ls !== 0;

  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((p) => segment(p).map((s) => shapeUnit(fonts, s.text, s.space, noLiga, missing)));

  const limitAt = (size: number) => {
    const byHeight = Math.max(1, Math.floor((boxH + 0.5) / (size * style.lineHeight)));
    return Math.min(style.maxLines ?? Infinity, byHeight);
  };
  const fits = (size: number) => {
    const lines = breakLines(paragraphs, boxW / size, ls);
    return lines.length <= limitAt(size) && lines.every((l) => l.width <= boxW / size + 1e-6);
  };

  let size = style.size;
  let shrunk = false;
  if (style.minSize && style.minSize < size && !fits(size)) {
    // 在 0.5px 的格子上二分查找能放下的最大字号；minSize 也放不下时用 minSize（后面再截断）
    let best = style.minSize;
    let lo = Math.ceil(style.minSize * 2);
    let hi = Math.ceil(size * 2) - 1;
    if (fits(best)) {
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (fits(mid / 2)) {
          best = mid / 2;
          lo = mid + 1;
        } else hi = mid - 1;
      }
    }
    size = best;
    shrunk = true;
  }

  const maxW = boxW / size;
  let lines = breakLines(paragraphs, maxW, ls);
  const limit = limitAt(size);
  let truncated = false;
  if (lines.length > limit) {
    truncated = true;
    lines = lines.slice(0, limit);
    const last = lines.at(-1)!;
    const ell = shapeUnit(fonts, "…", false, noLiga, missing);
    const units = [...last.units];
    let w = last.width;
    while (units.length && w + ls + unitWidth(ell, ls) - ls > maxW) {
      const u = units.pop()!;
      if (u.glyphs.length > 1 && !u.space) {
        // 长词按字形去掉，不整词丢弃
        const parts = splitUnit(u);
        parts.pop();
        units.push(...parts);
      }
      w = toLaid(units, ls).width;
    }
    while (units.length && units.at(-1)!.space) units.pop();
    lines[lines.length - 1] = { units: [...units, ell], width: 0 };
  }

  const laid = lines.map((l) => toLaid(l.units, ls));
  const lh = size * style.lineHeight;
  // 和 CSS 一样，把行高多出（或不足）的部分平分到上下
  const halfLeading = (lh - (ascEm + descEm) * size) / 2;
  const scaled = laid.map((l) => ({
    width: l.width * size,
    glyphs: l.glyphs.map((g) => ({ ...g, x: g.x * size })),
  }));
  return {
    size,
    lines: scaled,
    lineHeight: lh,
    ascent: halfLeading + ascEm * size,
    width: Math.max(0, ...scaled.map((l) => l.width)),
    height: laid.length * lh,
    truncated,
    shrunk,
    missing: [...missing],
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 把排好的文字转成一条 SVG 路径。originX/originY 是文字块左上角；
 * 每行按 align 在 boxW 里对齐。
 */
export function textPath(lay: TextLayout, fonts: FontLike[], originX: number, originY: number, boxW: number, align: TextStyle["align"]): string {
  let d = "";
  lay.lines.forEach((line, i) => {
    const offset = align === "left" ? 0 : align === "center" ? (boxW - line.width) / 2 : boxW - line.width;
    const baseline = originY + lay.ascent + i * lay.lineHeight;
    for (const g of line.glyphs) {
      const s = lay.size / fonts[g.font]!.unitsPerEm;
      const ox = originX + offset + g.x + g.dx * lay.size;
      const oy = baseline - g.dy * lay.size;
      for (const c of g.path.commands) {
        const a = c.args;
        const p = (k: number) => `${r2(ox + a[k]! * s)} ${r2(oy - a[k + 1]! * s)}`;
        switch (c.command) {
          case "moveTo":
            d += `M${p(0)}`;
            break;
          case "lineTo":
            d += `L${p(0)}`;
            break;
          case "quadraticCurveTo":
            d += `Q${p(0)} ${p(2)}`;
            break;
          case "bezierCurveTo":
            d += `C${p(0)} ${p(2)} ${p(4)}`;
            break;
          case "closePath":
            d += "Z";
            break;
        }
      }
    }
  });
  return d;
}

/** 每行的位置（用于下划线、删除线）。 */
export function lineBoxes(lay: TextLayout, originX: number, originY: number, boxW: number, align: TextStyle["align"]) {
  return lay.lines.map((line, i) => {
    const offset = align === "left" ? 0 : align === "center" ? (boxW - line.width) / 2 : boxW - line.width;
    return { x: originX + offset, baseline: originY + lay.ascent + i * lay.lineHeight, width: line.width };
  });
}
