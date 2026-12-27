import { centerCrop } from "@feiai/core/edit-ops";
import { localOps, type StudioStep } from "@feiai/core/validation";
import { apiForm } from "@/lib/client";
import type { EditImageView, TaskView } from "@/lib/types";

export type Step = StudioStep;
export type Tool = Step["tool"];
export const names: Record<Tool, string> = {
  crop: "裁剪旋转",
  adjust: "基础调色",
  adapt: "尺寸适配",
  grid: "宫格切分",
  cutout: "智能抠图",
  background: "更换背景",
  shadow: "商品阴影",
  light: "智能打光",
  match: "色彩匹配",
  replace: "商品替换",
  repair: "瑕疵修复",
  erase: "消除",
  inpaint: "局部重绘",
  outpaint: "扩图",
  upscale: "高清放大",
  instruct: "指令编辑",
  remove_text: "去文字",
};
export const lights = ["柔光棚拍", "自然窗光", "高级轮廓光", "硬光阴影", "金属质感", "通透逆光", "暗调聚光"] as const;
export const sizes = ["1:1", "3:4", "4:3", "9:16", "16:9", "4:5"] as const;
export function isLocal(s: Step) {
  return (localOps as readonly string[]).includes(s.tool) && s.fill !== "AI 场景" && s.fit !== "扩图";
}
export function defaults(tool: Tool): Step {
  switch (tool) {
    case "adjust":
      return { tool, brightness: 50, contrast: 50, saturation: 50, warmth: 50, sharpen: 0 };
    case "grid":
      return { tool, cols: 3, rows: 3 };
    case "adapt":
      return { tool, fit: "留白", sizes: ["3:4"], color: "#ffffff", x: 50, y: 50, zoom: 100 };
    case "crop":
      return { tool, ratio: "原图", x: 50, y: 50, zoom: 100, rotate: 0 };
    case "background":
      return { tool, scene: "柔光展台", fill: "白色", color: "#faf6f0", endColor: "#bacbcd", x: 50, y: 50, zoom: 88 };
    case "replace":
      return { tool, style: "自然商业摄影", ratio: "原图", x: 50, y: 50, zoom: 75 };
    case "shadow":
      return { tool, style: "接触阴影", strength: 42, direction: 35, soft: 50 };
    case "match":
      return { tool, tone: 60, strength: 60, protect: ["原色"] };
    case "repair":
      return { tool, style: "污点", protect: ["包装文字与 Logo", "原色", "结构"] };
    case "light":
      return {
        tool,
        ratio: "原图",
        style: lights[0],
        strength: 65,
        direction: -45,
        soft: 60,
        protect: ["包装文字与 Logo", "原色", "结构"],
      };
    case "upscale":
      return { tool, scale: 2 };
    case "inpaint":
    case "outpaint":
    case "erase":
    case "instruct":
    case "remove_text":
      return { tool, protect: ["包装文字与 Logo", "原色", "结构"] };
    default:
      return { tool };
  }
}
export const imageOf = async (url: string) => {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
};
export function surface(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c.getContext("2d", { willReadFrequently: true })!;
}
export function gridRects(w: number, h: number, cols: number, rows: number) {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 1 ||
    rows < 1 ||
    cols > 10 ||
    rows > 10 ||
    cols * rows < 2 ||
    cols * rows > 36 ||
    cols > w ||
    rows > h
  )
    throw Error("每边 1–10 格，总计 2–36 张，不能超过图片像素");
  return Array.from({ length: cols * rows }, (_, i) => {
    const a = i % cols,
      b = Math.floor(i / cols),
      x = Math.floor((w * a) / cols),
      y = Math.floor((h * b) / rows);
    return { x, y, w: Math.floor((w * (a + 1)) / cols) - x, h: Math.floor((h * (b + 1)) / rows) - y };
  });
}
export function stats(img: CanvasImageSource) {
  const c = surface(64, 64);
  c.drawImage(img, 0, 0, 64, 64);
  const p = c.getImageData(0, 0, 64, 64).data;
  const bins = new Map<number, number>();
  let r = 0,
    g = 0,
    b = 0,
    n = 0,
    light = 0,
    dark = 0,
    cx = 0,
    cy = 0;
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3]! < 64) continue;
    const R = p[i]!,
      G = p[i + 1]!,
      B = p[i + 2]!,
      v = 0.299 * R + 0.587 * G + 0.114 * B;
    r += R;
    g += G;
    b += B;
    n++;
    const k = (R & 240) * 65536 + (G & 240) * 256 + (B & 240);
    bins.set(k, (bins.get(k) ?? 0) + 1);
    light += v * ((i / 4) % 64 < 32 ? 1 : -1);
    dark += 255 - v;
    cx += (255 - v) * ((i / 4) % 64);
    cy += (255 - v) * Math.floor(i / 256);
  }
  if (!n) throw Error("图片完全透明，请更换素材");
  return {
    rgb: [r / n, g / n, b / n],
    light: light / n,
    x: dark ? cx / dark : 32,
    y: dark ? cy / dark : 32,
    palette: Array.from(bins)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k]) => "#" + k.toString(16).padStart(6, "0")),
  };
}
export function hasAlpha(img: HTMLImageElement) {
  const sample = surface(96, 96);
  sample.drawImage(img, 0, 0, 96, 96);
  return sample.getImageData(0, 0, 96, 96).data.some((v, i) => i % 4 === 3 && v < 250);
}
export function render(img: HTMLImageElement, s: Step, ref?: HTMLImageElement, preview = false) {
  const scale = Math.min(1, (preview ? 1200 : 8192) / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale),
    h = Math.round(img.naturalHeight * scale);
  const c = surface(w, h);
  c.drawImage(img, 0, 0, w, h);
  if (s.tool === "grid") {
    const rects = gridRects(w, h, s.cols!, s.rows!);
    if (preview) {
      c.strokeStyle = "white";
      c.shadowColor = "black";
      c.shadowBlur = 3;
      c.lineWidth = Math.max(1, w / 600);
      for (const r of rects) c.strokeRect(r.x, r.y, r.w, r.h);
      return [c.canvas];
    }
    return rects.map((r) => {
      const tile = surface(r.w, r.h);
      tile.drawImage(c.canvas, -r.x, -r.y);
      return tile.canvas;
    });
  }
  const zoom = (s.zoom ?? 100) / 100,
    x = (s.x ?? 50) / 100,
    y = (s.y ?? 50) / 100;
  if (s.tool === "crop" || s.tool === "adapt") {
    const rot = s.rotate ?? 0,
      W = rot % 2 ? h : w,
      H = rot % 2 ? w : h;
    const rotated = surface(W, H);
    rotated.translate(W / 2, H / 2);
    rotated.scale(s.flip ? -1 : 1, s.flipY ? -1 : 1);
    rotated.rotate((rot * Math.PI) / 2);
    rotated.drawImage(c.canvas, -w / 2, -h / 2);
    let pixels = 0;
    return (s.sizes ?? [s.ratio]).map((r) => {
      const [a, b] = r && r !== "原图" ? r.split(":").map(Number) : [W, H];
      const aspect = a! / b!,
        cover = s.fit !== "留白";
      let dw = W,
        dh = H;
      if (W / H > aspect === cover) dw = H * aspect;
      else dh = W / aspect;
      const k = Math.min(1, (preview ? 1200 : 8192) / Math.max(dw, dh));
      pixels += Math.round(dw * k) * Math.round(dh * k);
      if (pixels > 100_000_000) throw Error("总像素超过 1 亿，请分批选择尺寸");
      const o = surface(dw * k, dh * k);
      dw = o.canvas.width;
      dh = o.canvas.height;
      if (!cover) {
        o.fillStyle = s.color ?? "#ffffff";
        o.fillRect(0, 0, dw, dh);
      }
      const m = (cover ? Math.max : Math.min)(dw / W, dh / H) * zoom;
      o.drawImage(rotated.canvas, (dw - W * m) * x, (dh - H * m) * y, W * m, H * m);
      return o.canvas;
    });
  }
  if (s.tool === "adjust" || s.tool === "match") {
    const match = s.tool === "match";
    if (match && !ref) throw Error("请选择参考图");
    const data = c.getImageData(0, 0, w, h),
      p = data.data;
    const sharp = (s.sharpen ?? 0) / 100,
      base = sharp ? p.slice() : p;
    const temp = ((s.warmth ?? 50) - 50) * 0.85;
    const statsCached = match ? stats(c.canvas).rgb : [];
    const delta = match ? stats(ref!).rgb.map((v, j) => v - statsCached[j]!) : [temp, 0, -temp];
    const mean = delta.reduce((a, b) => a + b, 0) / 3;
    const brightness = ((s.brightness ?? 50) - 50) * 2,
      contrast = (s.contrast ?? 50) / 50,
      saturation = (s.saturation ?? 50) / 50;
    for (let i = 0; i < p.length; i += 4) {
      const gray = 0.299 * p[i]! + 0.587 * p[i + 1]! + 0.114 * p[i + 2]!;
      const keep = s.protect?.includes("原色")
        ? Math.min(1, (Math.max(p[i]!, p[i + 1]!, p[i + 2]!) - Math.min(p[i]!, p[i + 1]!, p[i + 2]!)) / 80)
        : 0;
      for (let j = 0; j < 3; j++) {
        const z = i + j,
          v = p[z]!;
        const edge =
          sharp && i >= w * 4 && i < p.length - w * 4 && i % (w * 4) > 0 && i % (w * 4) < w * 4 - 4
            ? sharp * (4 * v - base[z - 4]! - base[z + 4]! - base[z - w * 4]! - base[z + w * 4]!)
            : 0;
        const diff = match ? (mean * (s.strength ?? 60)) / 100 + (((delta[j]! - mean) * (s.tone ?? 60)) / 100) * (1 - keep) : delta[j]!;
        p[z] = ((v - gray) * saturation + gray - 128) * contrast + 128 + brightness + diff + edge;
      }
    }
    c.putImageData(data, 0, 0);
    return [c.canvas];
  }
  const o = surface(w, h);
  if ((s.tool === "background" || s.tool === "shadow") && !hasAlpha(img)) throw Error("请先使用智能抠图，或选择透明商品图");
  if (s.tool === "shadow") {
    const dir = ((s.direction ?? 35) * Math.PI) / 180;
    o.save();
    o.globalAlpha = (s.strength ?? 42) / 100;
    o.filter = "blur(" + ((s.soft ?? 50) * w) / 3000 + "px)";
    if (s.style === "投影") {
      o.drawImage(c.canvas, Math.sin(dir) * w * 0.08, Math.cos(dir) * h * 0.08);
      o.globalCompositeOperation = "source-in";
      o.fillStyle = "#141414";
      o.fillRect(0, 0, w, h);
    } else if (s.style === "倒影") {
      o.translate(0, h * 1.48);
      o.scale(1, -1);
      o.drawImage(c.canvas, 0.15 * w, 0, 0.7 * w, 0.74 * h);
    } else {
      o.fillStyle = "#101010";
      o.beginPath();
      o.ellipse(w * (0.5 + 0.1 * Math.sin(dir)), h * 0.91, w * (s.style === "悬浮" ? 0.23 : 0.32), h * 0.032, 0, 0, 2 * Math.PI);
      o.fill();
    }
    o.restore();
    if (s.style === "倒影") o.drawImage(c.canvas, 0.15 * w, 0, 0.7 * w, 0.74 * h);
    else o.drawImage(c.canvas, 0, s.style === "悬浮" ? -h * 0.07 : 0, w, h);
  } else {
    let front: CanvasImageSource = c.canvas;
    if (s.tool === "replace") {
      if (!ref) throw Error("请选择透明商品图");
      if (!hasAlpha(ref)) throw Error("请使用带透明背景的商品图");
      if (s.style === "极简棚拍") {
        o.fillStyle = "#f5f5f5";
        o.fillRect(0, 0, w, h);
      } else {
        o.save();
        o.filter = "blur(" + Math.max(3, w * 0.06) + "px)";
        o.drawImage(c.canvas, -w * 0.2, -h * 0.2, w * 1.4, h * 1.4);
        o.restore();
        o.fillStyle = s.style === "暖调静物" ? "rgba(255,204,155,.52)" : "rgba(245,245,245,.3)";
        o.fillRect(0, 0, w, h);
      }
      front = ref;
    } else if (s.fill === "上传背景") {
      if (!ref) throw Error("请上传背景图片");
      const m = Math.max(w / ref.width, h / ref.height);
      o.drawImage(ref, (w - ref.width * m) / 2, (h - ref.height * m) / 2, ref.width * m, ref.height * m);
    } else if (s.fill !== "透明") {
      const g = o.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, s.color ?? "#ffffff");
      g.addColorStop(1, s.endColor ?? "#cccccc");
      o.fillStyle = s.fill === "渐变" ? g : s.fill === "纯色" ? s.color! : "#ffffff";
      o.fillRect(0, 0, w, h);
    }
    const box =
      s.tool === "replace" && s.ratio && s.ratio !== "原图" ? centerCrop(w, h, s.ratio) : { width: w, height: h, left: 0, top: 0 };
    const m = Math.min(box.width / front.width, box.height / front.height) * zoom;
    o.drawImage(
      front,
      box.left + x * box.width - (front.width * m) / 2,
      box.top + y * box.height - (front.height * m) / 2,
      front.width * m,
      front.height * m,
    );
    if (box.width !== w || box.height !== h) {
      const out = surface(box.width, box.height);
      out.drawImage(o.canvas, -box.left, -box.top);
      return [out.canvas];
    }
  }
  return [o.canvas];
}
export function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(Error("图片编码失败，请降低尺寸"))), "image/png"));
}
export async function saveLocal(source: EditImageView, step: Step, images: HTMLCanvasElement[], replacement?: string) {
  const form = new FormData();
  form.set("body", JSON.stringify({ source, step, replacement }));
  for (const image of images) form.append("file", await png(image), "edit.png");
  const res = await apiForm<{ task: TaskView }>("/api/edits/local", form);
  if (!res.ok) throw Error(res.error);
  return res.data.task;
}
