import {
  newImageLayer,
  newShapeLayer,
  newTextLayer,
  type Layer,
  type LayoutDoc,
} from "@feiai/core/layout";
import type { IconName } from "../icon";

/** 新建排版和预览尺寸用的常见画板。 */
export const SIZE_PRESETS: { id: string; label: string; width: number; height: number }[] = [
  { id: "1x1", label: "主图 1:1", width: 800, height: 800 },
  { id: "3x4", label: "主图 3:4", width: 750, height: 1000 },
  { id: "xhs", label: "小红书 3:4", width: 1080, height: 1440 },
  { id: "9x16", label: "竖版 9:16", width: 1080, height: 1920 },
  { id: "16x9", label: "横版 16:9", width: 1920, height: 1080 },
  { id: "amazon", label: "Amazon 1:1", width: 2000, height: 2000 },
];

export interface ElementPreset {
  id: string;
  label: string;
  icon: IconName;
  group: "文字" | "标签" | "图片" | "形状";
  /** 生成图层，坐标相对于画板，k 是相对 800px 画板的比例 */
  make: (doc: LayoutDoc, k: number) => Layer[];
}

const r = (n: number, k: number) => Math.round(n * k);

export const ELEMENT_PRESETS: ElementPreset[] = [
  {
    id: "title",
    label: "大标题",
    icon: "type",
    group: "文字",
    make: (d, k) => [
      newTextLayer({ name: "标题", text: "{商品名}", x: r(48, k), y: r(48, k), w: d.width - r(96, k), h: r(80, k), size: r(60, k), weight: 900, maxLines: 1, minSize: r(36, k) }),
    ],
  },
  {
    id: "subtitle",
    label: "副标题",
    icon: "type",
    group: "文字",
    make: (d, k) => [
      newTextLayer({ name: "副标题", text: "{卖点1}", x: r(50, k), y: r(132, k), w: d.width - r(100, k), h: r(44, k), size: r(28, k), weight: 400, color: "#4A4A52", maxLines: 1, minSize: r(20, k) }),
    ],
  },
  {
    id: "points",
    label: "卖点列表",
    icon: "alignLeft",
    group: "文字",
    make: (_d, k) =>
      [1, 2, 3].map((i) =>
        newTextLayer({
          name: `卖点 ${i}`,
          text: `• {卖点${i}}`,
          x: r(50, k),
          y: r(200 + (i - 1) * 48, k),
          w: r(420, k),
          h: r(40, k),
          size: r(26, k),
          weight: 400,
          color: "#2B2B31",
          maxLines: 1,
          minSize: r(18, k),
        }),
      ),
  },
  {
    id: "body",
    label: "正文",
    icon: "alignLeft",
    group: "文字",
    make: (_d, k) => [
      newTextLayer({ name: "正文", text: "{卖点}", x: r(50, k), y: r(200, k), w: r(420, k), h: r(120, k), size: r(22, k), weight: 400, color: "#4A4A52", lineHeight: 1.5 }),
    ],
  },
  {
    id: "pill",
    label: "胶囊标签",
    icon: "tag",
    group: "标签",
    make: (d, k) => [
      newTextLayer({
        name: "标签",
        text: "限时特惠",
        x: r(48, k),
        y: d.height - r(124, k),
        w: r(360, k),
        h: r(76, k),
        size: r(34, k),
        weight: 700,
        color: "#FFFFFF",
        valign: "middle",
        maxLines: 1,
        pinY: "bottom",
        box: { fill: { color: "#FF7A1A", color2: "#E5484D", angle: 0 }, radius: r(38, k), padX: r(30, k), padY: r(12, k), hug: true },
      }),
    ],
  },
  {
    id: "badge",
    label: "圆形角标",
    icon: "circle",
    group: "标签",
    make: (d, k) => {
      const size = r(128, k);
      const x = d.width - size - r(40, k);
      const y = r(40, k);
      return [
        newShapeLayer({
          name: "角标",
          shape: "ellipse",
          x,
          y,
          w: size,
          h: size,
          rotation: 12,
          pinX: "right",
          fill: { color: "#E5484D" },
          shadow: { color: "#9E2A1F", opacity: 0.35, blur: r(20, k), x: 0, y: r(8, k) },
        }),
        newTextLayer({ name: "角标文字", text: "爆款", x, y, w: size, h: size, size: r(40, k), weight: 900, color: "#FFFFFF", align: "center", valign: "middle", rotation: 12, pinX: "right", maxLines: 1, minSize: r(20, k) }),
      ];
    },
  },
  {
    id: "price",
    label: "价格条",
    icon: "square",
    group: "标签",
    make: (d, k) => {
      const h = r(96, k);
      const y = d.height - h;
      return [
        newShapeLayer({ name: "价格条底色", x: 0, y, w: d.width, h, pinX: "stretch", pinY: "bottom", fill: { color: "#9E2A1F" } }),
        newTextLayer({ name: "到手价", text: "到手价", x: r(44, k), y, w: r(110, k), h, size: r(26, k), weight: 400, color: "#FFFFFF", valign: "middle", pinY: "bottom", maxLines: 1 }),
        newTextLayer({ name: "价格", text: "¥89", x: r(150, k), y, w: r(220, k), h, size: r(56, k), weight: 900, color: "#FFFFFF", valign: "middle", pinY: "bottom", maxLines: 1, minSize: r(32, k) }),
        newTextLayer({ name: "原价", text: "¥139", x: r(330, k), y, w: r(160, k), h, size: r(26, k), weight: 400, color: "#F6C9C3", valign: "middle", pinY: "bottom", decoration: "line-through", maxLines: 1 }),
      ];
    },
  },
  {
    id: "main",
    label: "主图",
    icon: "image",
    group: "图片",
    make: (d) => [newImageLayer({ name: "主图", x: 0, y: 0, w: d.width, h: d.height, pinX: "stretch", pinY: "stretch" })],
  },
  {
    id: "cutout",
    label: "商品透明图",
    icon: "box",
    group: "图片",
    make: (d, k) => {
      const s = Math.round(Math.min(d.width, d.height) * 0.56);
      return [
        newImageLayer({
          name: "商品透明图",
          source: { kind: "cutout" },
          fit: "contain",
          x: Math.round((d.width - s) / 2),
          y: Math.round(d.height - s - r(60, k)),
          w: s,
          h: s,
          pinX: "center",
          pinY: "bottom",
          shadow: { color: "#000000", opacity: 0.22, blur: r(28, k), x: 0, y: r(14, k) },
        }),
      ];
    },
  },
  {
    id: "rect",
    label: "矩形",
    icon: "square",
    group: "形状",
    make: (d, k) => [newShapeLayer({ name: "矩形", x: Math.round(d.width / 2 - r(150, k)), y: Math.round(d.height / 2 - r(60, k)), w: r(300, k), h: r(120, k), radius: r(16, k), fill: { color: "#FFFFFF" } })],
  },
  {
    id: "ellipse",
    label: "圆形",
    icon: "circle",
    group: "形状",
    make: (d, k) => [newShapeLayer({ name: "圆形", shape: "ellipse", x: Math.round(d.width / 2 - r(80, k)), y: Math.round(d.height / 2 - r(80, k)), w: r(160, k), h: r(160, k), fill: { color: "#FF7A1A" } })],
  },
  {
    id: "gradient",
    label: "渐变遮罩",
    icon: "layers",
    group: "形状",
    make: (d, k) => [
      newShapeLayer({
        name: "顶部渐变",
        x: 0,
        y: 0,
        w: d.width,
        h: r(280, k),
        pinX: "stretch",
        fill: { color: "#FFFFFF", color2: "#FFFFFF", angle: 90, opacity2: 0 },
        opacity: 0.9,
      }),
    ],
  },
];

export interface StarterLayoutPreset {
  id: "minimal" | "promo" | "editorial" | "blank";
  name: string;
  desc: string;
  accent: string;
  build: (width: number, height: number) => LayoutDoc;
}

/** 新建主图排版时的 4 套电商起手版式，自动按任意画板宽高缩放并绑定商品动态变量。 */
export const STARTER_LAYOUTS: StarterLayoutPreset[] = [
  {
    id: "minimal",
    name: "极简卖点主图",
    desc: "顶部留白标题 + 核心卖点胶囊，百搭全品类",
    accent: "#1C1F26",
    build: (width, height) => {
      const k = Math.min(width, height) / 800;
      return {
        v: 1,
        width,
        height,
        background: { color: "#F6F4F0" },
        palette: ["#16181D", "#F6F4F0", "#FF782E", "#FFFFFF", "#5A5F6B"],
        layers: [
          newImageLayer({ name: "主图", x: 0, y: 0, w: width, h: height, pinX: "stretch", pinY: "stretch" }),
          newShapeLayer({
            name: "顶部柔光遮罩",
            x: 0,
            y: 0,
            w: width,
            h: r(250, k),
            pinX: "stretch",
            fill: { color: "#FFFFFF", color2: "#FFFFFF", angle: 90, opacity2: 0 },
            opacity: 0.88,
          }),
          newTextLayer({
            name: "主标题",
            text: "{商品名}",
            x: r(48, k),
            y: r(44, k),
            w: width - r(96, k),
            h: r(76, k),
            size: r(52, k),
            weight: 900,
            color: "#14161B",
            maxLines: 1,
            minSize: r(32, k),
          }),
          newTextLayer({
            name: "副卖点",
            text: "{卖点1} · {卖点2}",
            x: r(50, k),
            y: r(124, k),
            w: width - r(100, k),
            h: r(40, k),
            size: r(24, k),
            weight: 400,
            color: "#4C515C",
            maxLines: 1,
            minSize: r(18, k),
          }),
          newTextLayer({
            name: "卖点角标",
            text: "{卖点3}",
            x: r(48, k),
            y: height - r(106, k),
            w: r(260, k),
            h: r(58, k),
            size: r(24, k),
            weight: 700,
            color: "#FFFFFF",
            valign: "middle",
            maxLines: 1,
            minSize: r(16, k),
            pinY: "bottom",
            box: { fill: { color: "#14161B" }, radius: r(29, k), padX: r(24, k), padY: r(10, k), hug: true },
          }),
        ],
      };
    },
  },
  {
    id: "promo",
    name: "大促价签主图",
    desc: "底部满宽价格条 + 右上爆款角标，高转化直出",
    accent: "#B83227",
    build: (width, height) => {
      const k = Math.min(width, height) / 800;
      const barH = r(104, k);
      const badgeSize = r(118, k);
      return {
        v: 1,
        width,
        height,
        background: { color: "#FFFFFF" },
        palette: ["#A82A20", "#E5484D", "#FF782E", "#16181D", "#FFFFFF"],
        layers: [
          newImageLayer({ name: "主图", x: 0, y: 0, w: width, h: height, pinX: "stretch", pinY: "stretch" }),
          newShapeLayer({
            name: "顶部柔光遮罩",
            x: 0,
            y: 0,
            w: width,
            h: r(220, k),
            pinX: "stretch",
            fill: { color: "#FFFFFF", color2: "#FFFFFF", angle: 90, opacity2: 0 },
            opacity: 0.85,
          }),
          newTextLayer({
            name: "主标题",
            text: "{商品名}",
            x: r(44, k),
            y: r(40, k),
            w: width - badgeSize - r(100, k),
            h: r(70, k),
            size: r(48, k),
            weight: 900,
            color: "#16181D",
            maxLines: 1,
            minSize: r(28, k),
          }),
          newTextLayer({
            name: "核心卖点",
            text: "{卖点1}",
            x: r(46, k),
            y: r(114, k),
            w: width - badgeSize - r(100, k),
            h: r(38, k),
            size: r(24, k),
            weight: 400,
            color: "#555A65",
            maxLines: 1,
            minSize: r(18, k),
          }),
          newShapeLayer({
            name: "角标底",
            shape: "ellipse",
            x: width - badgeSize - r(36, k),
            y: r(36, k),
            w: badgeSize,
            h: badgeSize,
            rotation: 10,
            pinX: "right",
            fill: { color: "#E5484D", color2: "#B83227", angle: 135 },
          }),
          newTextLayer({
            name: "角标字",
            text: "热卖",
            x: width - badgeSize - r(36, k),
            y: r(36, k),
            w: badgeSize,
            h: badgeSize,
            size: r(34, k),
            weight: 900,
            color: "#FFFFFF",
            align: "center",
            valign: "middle",
            rotation: 10,
            pinX: "right",
            maxLines: 1,
            minSize: r(20, k),
          }),
          newShapeLayer({
            name: "价格条底色",
            x: 0,
            y: height - barH,
            w: width,
            h: barH,
            pinX: "stretch",
            pinY: "bottom",
            fill: { color: "#A82A20", color2: "#7A1B14", angle: 0 },
          }),
          newTextLayer({
            name: "活动标签",
            text: "限时到手价",
            x: r(44, k),
            y: height - barH,
            w: r(148, k),
            h: barH,
            size: r(24, k),
            weight: 400,
            color: "#F9D6D0",
            valign: "middle",
            pinY: "bottom",
            maxLines: 1,
          }),
          newTextLayer({
            name: "到手价",
            text: "¥129",
            x: r(188, k),
            y: height - barH,
            w: r(200, k),
            h: barH,
            size: r(56, k),
            weight: 900,
            color: "#FFFFFF",
            valign: "middle",
            pinY: "bottom",
            maxLines: 1,
            minSize: r(32, k),
          }),
          newTextLayer({
            name: "原价",
            text: "¥199",
            x: r(356, k),
            y: height - barH,
            w: r(140, k),
            h: barH,
            size: r(24, k),
            weight: 400,
            color: "#F2B8B0",
            valign: "middle",
            pinY: "bottom",
            decoration: "line-through",
            maxLines: 1,
          }),
        ],
      };
    },
  },
  {
    id: "editorial",
    name: "种草杂志封面",
    desc: "底部暗调渐变 + 居中白字标题，适合小红书与竖版",
    accent: "#2A3442",
    build: (width, height) => {
      const k = Math.min(width, height) / 800;
      return {
        v: 1,
        width,
        height,
        background: { color: "#14161B" },
        palette: ["#14161B", "#FFFFFF", "#EAE6DF", "#D8A45B"],
        layers: [
          newImageLayer({ name: "主图", x: 0, y: 0, w: width, h: height, pinX: "stretch", pinY: "stretch" }),
          newShapeLayer({
            name: "底部暗角渐变",
            x: 0,
            y: height - r(320, k),
            w: width,
            h: r(320, k),
            pinX: "stretch",
            pinY: "bottom",
            fill: { color: "#0B0C0E", color2: "#0B0C0E", angle: 270, opacity2: 0 },
            opacity: 0.82,
          }),
          newTextLayer({
            name: "类目标签",
            text: "{类目}",
            x: r(44, k),
            y: r(44, k),
            w: r(180, k),
            h: r(46, k),
            size: r(20, k),
            weight: 700,
            color: "#FFFFFF",
            valign: "middle",
            maxLines: 1,
            box: { fill: { color: "#14161B" }, radius: r(23, k), padX: r(20, k), padY: r(8, k), hug: true },
          }),
          newTextLayer({
            name: "杂志主标题",
            text: "{商品名}",
            x: r(48, k),
            y: height - r(162, k),
            w: width - r(96, k),
            h: r(76, k),
            size: r(50, k),
            weight: 900,
            color: "#FFFFFF",
            align: "center",
            pinX: "stretch",
            pinY: "bottom",
            maxLines: 1,
            minSize: r(30, k),
          }),
          newTextLayer({
            name: "种草短句",
            text: "{卖点1}  ·  {卖点2}",
            x: r(48, k),
            y: height - r(82, k),
            w: width - r(96, k),
            h: r(40, k),
            size: r(24, k),
            weight: 400,
            color: "#EAE6DF",
            align: "center",
            pinX: "stretch",
            pinY: "bottom",
            maxLines: 1,
            minSize: r(18, k),
          }),
        ],
      };
    },
  },
  {
    id: "blank",
    name: "空白主图画板",
    desc: "仅含自适应主图底层，自由从零编排图层",
    accent: "#6C727F",
    build: (width, height) => ({
      v: 1,
      width,
      height,
      background: { color: "#FFFFFF" },
      palette: ["#16181D", "#FFFFFF", "#FF782E"],
      layers: [newImageLayer({ name: "主图", x: 0, y: 0, w: width, h: height, pinX: "stretch", pinY: "stretch" })],
    }),
  },
];
