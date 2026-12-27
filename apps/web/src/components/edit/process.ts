import { EDIT_META, expandToRatio, expandIsEmpty } from "@feiai/core/edit-ops";
import { api, apiForm, fileForm } from "@/lib/client";
import type { EditImageView, EditOpName, TaskView, ModelView } from "@/lib/types";
import { isLocal, render, imageOf, saveLocal, names, defaults, type Step } from "./raster";

export function stepOf(t: TaskView): Step {
  const e = t.edit!;
  return e.studio ?? { ...defaults(e.op), scale: e.scale ?? undefined, expand: e.expand ?? undefined };
}
export const taskLabel = (t: TaskView) => (t.edit ? names[stepOf(t).tool] : "精修");
export function trace(tasks: TaskView[], id: string) {
  const chain: Step[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const t = tasks.find((t) => t.edit && t.results.some((r) => r.id === id));
    if (!t) break;
    const step = stepOf(t);
    chain.unshift(isLocal(step) && t.results.length > 1 ? { ...step, outputIndex: t.results.findIndex((r) => r.id === id) } : step);
    id = t.edit!.sourceResultId ?? "";
  }
  return chain;
}
export function operation(s: Step): EditOpName {
  if (s.tool === "repair") return "inpaint";
  if (s.fit === "扩图") return "outpaint";
  return Object.hasOwn(EDIT_META, s.tool) ? (s.tool as EditOpName) : "instruct";
}
export function needsInput(s: Step) {
  return (
    ["match", "replace", "instruct", "inpaint", "erase", "repair"].includes(s.tool) ||
    s.fill === "上传背景" ||
    (s.fill === "AI 场景" && (!s.scene || s.scene === "自定义"))
  );
}
export function instruction(s: Step, text = "") {
  return s.tool === "light"
    ? "仅调整布光为" + s.style + "，强度 " + s.strength + "%，光源方向 " + s.direction + "°，柔和度 " + s.soft + "%"
    : s.tool === "repair"
      ? "仅修复涂抹处的" + s.style + "，恢复原有材质纹理" + text
      : s.fill === "AI 场景"
        ? "仅替换背景为" + (s.scene && s.scene !== "自定义" ? s.scene : text)
        : text;
}
export function estimate(steps: Step[], models: ModelView[]) {
  let cost = 0;
  for (const s of steps) {
    if (isLocal(s)) continue;
    const m = models.find((m) => m.editOps.includes(operation(s)));
    if (!m) return { cost, missing: names[s.tool] };
    cost += m.creditsPerImage;
  }
  return { cost };
}
export async function submitStep(source: EditImageView, s: Step, models: ModelView[], ref = "", text = "", mask?: Blob | null, count = 1) {
  if (isLocal(s)) {
    const outputs = render(await imageOf(source.url), s, ref ? await imageOf(ref) : undefined);
    return saveLocal(source, s, outputs, s.tool === "replace" && ref.startsWith("/api/files/products/") ? ref : undefined);
  }
  const op = operation(s);
  const model = models.find((m) => m.editOps.includes(op));
  if (!model) throw Error("未配置支持" + names[s.tool] + "的模型，请在管理后台配置");
  let expand = s.expand;
  if (s.fit === "扩图") {
    if (s.sizes?.length !== 1) throw Error("请先选一个扩图比例");
    const [a, b] = s.sizes[0]!.split(":").map(Number);
    expand = expandToRatio(source.width, source.height, a! / b!);
    if (expandIsEmpty(expand)) throw Error("当前图片已经是此比例");
  }
  const form = new FormData();
  form.set(
    "body",
    JSON.stringify({
      source,
      studio: s,
      op,
      providerId: model.providerId,
      modelId: model.id,
      count: EDIT_META[op].multi ? count : 1,
      prompt: instruction(s, text).trim() || undefined,
      scale: s.scale,
      expand,
    }),
  );
  if (mask) form.set("mask", mask, "mask.png");
  const r = await apiForm<{ task: TaskView }>("/api/edits", form);
  if (!r.ok) throw Error(r.error);
  return r.data.task;
}
export type Bindings = Record<number, { text?: string; url?: string }>;
export async function runSeries(
  source: EditImageView,
  steps: Step[],
  models: ModelView[],
  progress: (task: TaskView, index: number) => void,
  stop: () => boolean,
  bindings: Bindings = {},
) {
  const { cost, missing } = estimate(steps, models);
  if (missing) throw Error("没有支持" + missing + "的可用模型");
  if (cost) {
    const balance = await api<{ balance: number }>("/api/edits");
    if (!balance.ok) throw Error(balance.error);
    if (balance.data.balance < cost) throw Error("额度不足，当前剩余 " + balance.data.balance + " 点");
  }
  let current = source,
    last: TaskView | undefined;
  for (const [i, step] of steps.entries()) {
    if (stop()) return;
    const binding = bindings[i];
    if (needsInput(step) && !binding?.url && !binding?.text?.trim()) throw Error(names[step.tool] + "需要重新指定素材或涂抹，请逐步确认");
    let t = await submitStep(current, step, models, binding?.url, binding?.text);
    const deadline = Date.now() + 15 * 60 * 1000;
    while (["queued", "running", "blocked"].includes(t.status)) {
      if (stop()) return;
      if (Date.now() > deadline) throw Error("等待超时，请在任务队列查看进度");
      await new Promise((r) => setTimeout(r, 1500));
      const v = await api<{ tasks: TaskView[] }>("/api/tasks?ids=" + t.id);
      if (!v.ok) throw Error(v.error);
      t = v.data.tasks[0] ?? t;
    }
    const index = step.outputIndex ?? 0;
    const result = t.results[index];
    if (t.status !== "succeeded" || !result) throw Error(t.error ?? "任务未完成");
    progress(t, index);
    last = t;
    current = { kind: "result", id: result.id, url: result.url, width: result.width ?? 0, height: result.height ?? 0, label: taskLabel(t) };
  }
  return last;
}
export async function toLayout(image: EditImageView, original?: EditImageView, layers?: { title: string; subject: string; bg: string }) {
  const { newImageLayer, newShapeLayer, newTextLayer, defaultLayoutDoc } = await import("@feiai/core/layout");
  const side = (n: number) => Math.max(200, Math.min(4000, n));
  const width = side(image.width),
    height = side(image.height);
  const doc = defaultLayoutDoc(width, height);
  doc.layers = [];
  const dark = layers?.bg === "暗调渐变";
  if (layers) {
    doc.layers.push(
      newShapeLayer({
        name: "背景",
        x: 0,
        y: 0,
        w: width,
        h: height,
        fill: dark
          ? { color: "#343B48", color2: "#11141B", angle: 90 }
          : layers.bg === "暖色渐变"
            ? { color: "#FDF4ED", color2: "#D5B9A2", angle: 90 }
            : { color: "#F3F4F6" },
      }),
    );
  }
  const sources = layers ? [image.url, layers.subject] : original ? [original.url, image.url] : [image.url];
  for (const [index, url] of sources.entries()) {
    const hidden = sources.length === 2 && index === 0;
    const res = await fetch(url);
    if (!res.ok) throw Error("图片读取失败");
    const up = await apiForm<{ id: string; url: string }>("/api/uploads", fileForm("file", await res.blob(), "layer.png"));
    if (!up.ok) throw Error(up.error);
    doc.layers.push(
      newImageLayer({
        source: { kind: "upload", id: up.data.id, url: up.data.url },
        name: hidden ? "原图参考" : "商品图",
        hidden,
        fit: "contain",
        x: 0,
        y: layers && !hidden ? Math.round(height * 0.18) : 0,
        w: width,
        h: layers && !hidden ? Math.round(height * 0.78) : height,
      }),
    );
  }
  if (layers?.title.trim()) {
    const size = Math.max(14, Math.round(Math.min(width, height) * 0.065));
    doc.layers.push(
      newTextLayer({
        name: "标题",
        text: layers.title.trim(),
        x: Math.round(width * 0.05),
        y: Math.round(height * 0.05),
        w: Math.round(width * 0.9),
        h: Math.round(height * 0.13),
        align: "center",
        color: dark ? "#F7F7FA" : "#292524",
        size,
        maxLines: 1,
        minSize: 12,
      }),
    );
  }
  const r = await api<{ id: string }>("/api/layouts", { body: { name: "商品精修排版", width, height } });
  if (!r.ok) throw Error(r.error);
  const saved = await api("/api/layouts/" + r.data.id, { method: "PATCH", body: { doc } });
  if (!saved.ok) throw Error(saved.error);
  const back = new URL(location.href);
  for (const k of ["op", "method", "settings", "ref"]) back.searchParams.delete(k);
  back.searchParams.set("view", "1");
  return "/layouts/" + r.data.id + "?back=" + encodeURIComponent(back.pathname + back.search);
}
