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
