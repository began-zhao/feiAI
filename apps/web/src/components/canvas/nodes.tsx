"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo, useRef, useState } from "react";
import { Icon, type IconName } from "../icon";
import { VideoTile } from "../video-tile";
import { useCanvas } from "./context";
import { EDIT_META, UPSCALE_FACTORS } from "@feiai/core/edit-ops";
import {
  CANVAS_EDIT_OPS,
  DEFAULT_EXPAND,
  EXPAND_PRESETS,
  MAX_COUNT,
  MAX_VIDEO_COUNT,
  NODE_META,
  RATIOS,
  VIDEO_DURATIONS,
  currentTask,
  isActive,
  type CanvasEditOp,
  type EditNodeData,
  type FlowNode,
  type GenerateNodeData,
  type ImageNodeData,
  type NodeKind,
  type PortType,
  type ProductNodeData,
  type PromptNodeData,
  type RunData,
  type TemplateNodeData,
  type VideoNodeData,
} from "./graph";

const ICONS: Record<NodeKind, IconName> = {
  product: "package",
  template: "layers",
  prompt: "type",
  image: "image",
  generate: "sparkle",
  edit: "wand",
  video: "video",
  export: "download",
};
const TOOL_LABEL = { scene: "场景图", white_bg: "白底图", free: "自由生成", edit: "图片编辑", video: "商品视频" } as const;
const PORT_LABEL: Record<PortType, string> = { product: "商品", template: "模板", text: "提示词", image: "参考图", video: "视频" };

const textareaCls =
  "nodrag nowheel w-full resize-none rounded-lg border border-border bg-card px-2.5 py-2 text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3 focus:border-accent";
const fieldCls =
  "nodrag h-8 w-full rounded-lg border border-border bg-card px-2 text-xs text-fg outline-none focus:border-accent";

// ---------- 外壳 ----------

function Shell({
  id,
  kind,
  selected,
  status,
  width = 248,
  children,
}: {
  id: string;
  kind: NodeKind;
  selected: boolean;
  status?: React.ReactNode;
  width?: number;
  children: React.ReactNode;
}) {
  const role = useCanvas().roleOf(id);
  return (
    <div
      style={{ width }}
      className={`relative rounded-xl border bg-panel text-fg shadow-[0_6px_20px_rgb(0_0_0/0.18)] transition-[border-color,box-shadow] ${
        selected ? "border-accent shadow-[0_0_0_1px_var(--accent)]" : "border-border"
      }`}
    >
      {role && (
        <span
          title={role.hint}
          className={`absolute -top-[22px] left-1 inline-flex h-[18px] max-w-[calc(100%-8px)] items-center gap-1 truncate rounded-md px-1.5 text-[10.5px] font-medium ${
            role.tone === "output" ? "bg-accent text-accent-fg" : "border border-border bg-panel text-fg-2"
          }`}
        >
          <Icon name={role.tone === "output" ? "columns" : role.tone === "input" ? "package" : "sliders"} size={10} strokeWidth={2.2} />
          {role.label}
        </span>
      )}
      <div className="flex h-9 items-center gap-2 border-b border-line px-3">
        <Icon name={ICONS[kind]} size={14} className="text-fg-2" />
        <span className="text-[12.5px] font-medium">{NODE_META[kind].label}</span>
        <span className="flex-1" />
        {status}
      </div>
      <div className="flex flex-col gap-2.5 p-3">{children}</div>
    </div>
  );
}

/** 输出端口：放在节点右侧边缘，带类型颜色。 */
function Out({ port }: { port: PortType }) {
  return <Handle type="source" position={Position.Right} id={port} className={`feiai-handle feiai-port-${port}`} />;
}

/** 带文字标签的输入端口，一行一个。 */
function In({ port, filled, label, children }: { port: PortType; filled?: boolean; label?: string; children?: React.ReactNode }) {
  return (
    <div className="relative -mx-3 flex min-h-6 items-center gap-2 px-3 text-[11.5px]">
      <Handle type="target" position={Position.Left} id={port} className={`feiai-handle feiai-port-${port}`} />
      <span className={filled ? "text-fg-2" : "text-fg-3"}>{label ?? PORT_LABEL[port]}</span>
      <span className="min-w-0 flex-1 truncate text-right text-fg-3">{children}</span>
    </div>
  );
}

// ---------- 商品 ----------

export const ProductNode = memo(function ProductNode({ id, data, selected }: NodeProps<FlowNode & { type: "product" }>) {
  const { products, productById, update } = useCanvas();
  const d = data as ProductNodeData;
  const p = d.productId ? productById.get(d.productId) : undefined;
  return (
    <Shell id={id} kind="product" selected={selected}>
      <select
        aria-label="选择商品"
        value={d.productId ?? ""}
        onChange={(e) => update(id, { productId: e.target.value || undefined })}
        className={fieldCls}
      >
        <option value="">选择商品…</option>
        {products
          .filter((x) => !x.archived || x.id === d.productId)
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.sku} · {x.name}
              {x.archived ? "（已归档）" : ""}
            </option>
          ))}
      </select>
      {p && (
        <div className="flex gap-2.5">
          <span className="checker relative size-14 shrink-0 overflow-hidden rounded-lg">
            {p.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
              <img src={p.imageUrl} alt="" className="absolute inset-0 size-full object-contain" />
            ) : (
              <span className="absolute inset-0 grid place-items-center text-[10px] text-accent-text">无商品图</span>
            )}
          </span>
          <div className="min-w-0 text-[11.5px] leading-relaxed text-fg-2">
            <div className="truncate text-fg">{p.name}</div>
            <div className="line-clamp-2">{p.sellingPoints.join("、") || "没有填写卖点"}</div>
          </div>
        </div>
      )}
      <Out port="product" />
    </Shell>
  );
});

// ---------- 模板 ----------

export const TemplateNode = memo(function TemplateNode({ id, data, selected }: NodeProps<FlowNode & { type: "template" }>) {
  const { templates, templateById, update } = useCanvas();
  const d = data as TemplateNodeData;
  const t = d.templateId ? templateById.get(d.templateId) : undefined;
  return (
    <Shell id={id}
      kind="template"
      selected={selected}
      status={t && <span className="text-[11px] text-fg-3">{TOOL_LABEL[t.tool as keyof typeof TOOL_LABEL] ?? t.tool}</span>}
    >
      <div className="flex items-center gap-2">
        {t ? <TemplateSwatch template={t} className="size-8 shrink-0 rounded-lg border border-line" /> : <span className="size-8 shrink-0 rounded-lg border border-line" />}
        <select
          aria-label="选择模板"
          value={d.templateId ?? ""}
          onChange={(e) => update(id, { templateId: e.target.value || undefined })}
          className={fieldCls}
        >
          <option value="">选择模板…</option>
          {(["white_bg", "scene", "video"] as const).map((tool) => (
            <optgroup key={tool} label={tool === "video" ? "镜头（连到视频节点）" : TOOL_LABEL[tool]}>
              {templates
                .filter((x) => x.tool === tool && (!x.archived || x.id === d.templateId))
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                    {x.archived ? "（已归档）" : ""}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </div>
      <Out port="template" />
    </Shell>
  );
});

// ---------- 提示词 ----------

export const PromptNode = memo(function PromptNode({ id, data, selected }: NodeProps<FlowNode & { type: "prompt" }>) {
  const { update } = useCanvas();
  const d = data as PromptNodeData;
  return (
    <Shell id={id} kind="prompt" selected={selected} status={<span className="text-[11px] text-fg-3 tabular-nums">{d.text.length}/2000</span>}>
      <textarea
        aria-label="提示词"
        value={d.text}
        maxLength={2000}
        rows={4}
        placeholder="可以复用的描述，例如品牌调性：干净、高级、留白多"
        onChange={(e) => update(id, { text: e.target.value })}
        className={textareaCls}
      />
      <Out port="text" />
    </Shell>
  );
});

// ---------- 图片 ----------

export const ImageNode = memo(function ImageNode({ id, data, selected }: NodeProps<FlowNode & { type: "image" }>) {
  const { uploadImage, pickImage, preview, update } = useCanvas();
  const d = data as ImageNodeData;
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    setError(null);
    try {
      await uploadImage(id, f);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell id={id}
      kind="image"
      selected={selected}
      status={d.ref && <span className="text-[11px] text-fg-3">{d.ref.kind === "upload" ? "上传" : "作品库"}</span>}
    >
      {d.ref ? (
        <div className="group relative">
          <button
            type="button"
            onDoubleClick={() => d.ref?.url && preview(d.ref.url, "参考图")}
            className="checker block aspect-square w-full overflow-hidden rounded-lg"
            aria-label="参考图，双击查看大图"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files */}
            <img src={d.ref.url} alt="" className="size-full object-contain" />
          </button>
          <button
            type="button"
            onClick={() => update(id, { ref: undefined })}
            className="nodrag absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100"
            aria-label="移除图片"
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => file.current?.click()}
            className="nodrag flex h-16 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-[11px] text-fg-2 hover:border-fg-3 hover:text-fg disabled:opacity-50"
          >
            <Icon name="upload" size={15} />
            {busy ? "上传中…" : "上传"}
          </button>
          <button
            type="button"
            onClick={() => pickImage(id)}
            className="nodrag flex h-16 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-[11px] text-fg-2 hover:border-fg-3 hover:text-fg"
          >
            <Icon name="image" size={15} />
            从作品库选
          </button>
        </div>
      )}
      {error && <p className="text-[11px] text-danger">{error}</p>}
      <input
        ref={file}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(e) => {
          void onFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <Out port="image" />
    </Shell>
  );
});

// ---------- 生成 ----------

const COUNTS = [1, 2, MAX_COUNT];

function Mini<T extends string | number>({
  options,
  value,
  onChange,
  label,
  format,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  format?: (v: T) => string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="nodrag grid gap-0.5 rounded-lg border border-border bg-card p-0.5" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          role="radio"
          aria-checked={o === value}
          onClick={() => onChange(o)}
          className={`h-6 min-w-6 rounded-md px-1.5 text-[11px] whitespace-nowrap transition-colors ${o === value ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
        >
          {format ? format(o) : o}
        </button>
      ))}
    </div>
  );
}

export const GenerateNode = memo(function GenerateNode({ id, data, selected }: NodeProps<FlowNode & { type: "generate" }>) {
  return <GenNode id={id} kind="generate" data={data as GenerateNodeData} selected={selected} />;
});

export const VideoNode = memo(function VideoNode({ id, data, selected }: NodeProps<FlowNode & { type: "video" }>) {
  return <GenNode id={id} kind="video" data={data as VideoNodeData} selected={selected} />;
});

const VIDEO_COUNTS = Array.from({ length: MAX_VIDEO_COUNT }, (_, i) => i + 1);
const AUDIO = ["无声", "配音"] as const;

/** 生成节点和视频节点：同一套运行记录、结果翻页和运行按钮，视频多了时长和声音。 */
function GenNode({ id, kind, data: d, selected }: { id: string; kind: "generate" | "video"; data: GenerateNodeData | VideoNodeData; selected: boolean }) {
  const { models, update, inputsOf, run, productById, templateById } = useCanvas();
  const video = kind === "video" ? (d as VideoNodeData) : null;
  const info = inputsOf(id);
  const toolModels = models.filter((m) => m.tools.includes(info.tool));

  return (
    <Shell id={id} kind={kind} selected={selected} status={<RunStatus id={id} d={d} />} width={288}>
      <div className="-mt-0.5 flex flex-col">
        <In port="product" filled={!!info.productId}>
          {info.productId ? productById.get(info.productId)?.sku : ""}
        </In>
        <In port="template" label={video ? "镜头" : undefined} filled={!!info.templateId}>
          {info.templateId ? templateById.get(info.templateId)?.name : ""}
        </In>
        <In port="text" filled={info.linkedTexts > 0}>
          {info.linkedTexts > 0 ? `${info.linkedTexts} 段` : ""}
        </In>
        <In port="image" label={video ? "首帧" : undefined} filled={info.refs.length > 0}>
          {video ? (info.refs.length ? "已连接" : info.productId ? "用商品图" : "") : info.refs.length ? `${info.refs.length} 张` : ""}
        </In>
      </div>

      <textarea
        aria-label="提示词"
        value={d.prompt ?? ""}
        maxLength={2000}
        rows={3}
        placeholder={
          video
            ? "描述画面里的运动（可选），例如：杯口冒出热气，镜头慢慢推近"
            : info.tool === "free"
              ? "描述想要的画面，或者连一个模板"
              : "补充描述（可选），例如：画面右侧留出文字区域"
        }
        onChange={(e) => update(id, { prompt: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            run(id);
          }
        }}
        className={textareaCls}
      />

      <div className="flex items-center gap-1.5">
        <span className="shrink-0 rounded bg-chip px-1.5 py-0.5 text-[11px] text-fg-2">{TOOL_LABEL[info.tool]}</span>
        <select
          aria-label="模型"
          value={info.model ? `${info.model.providerId}::${info.model.id}` : ""}
          onChange={(e) => update(id, { modelKey: e.target.value })}
          className={fieldCls}
        >
          {toolModels.map((m) => (
            <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
              {m.name}（{m.creditsPerImage} 点/{video ? "秒" : "张"}）
            </option>
          ))}
        </select>
      </div>
      {video ? (
        <>
          <Mini label="比例" options={RATIOS} value={d.ratio} onChange={(v) => update(id, { ratio: v })} />
          <div className="grid grid-cols-[5fr_3fr_4fr] gap-1.5">
            <Mini label="时长" options={VIDEO_DURATIONS} value={video.duration as 5 | 10} format={(v) => `${v} 秒`} onChange={(v) => update(id, { duration: v })} />
            <Mini label="条数" options={VIDEO_COUNTS} value={d.count} onChange={(v) => update(id, { count: v })} />
            <Mini label="声音" options={AUDIO} value={video.audio ? "配音" : "无声"} onChange={(v) => update(id, { audio: v === "配音" })} />
          </div>
        </>
      ) : (
        <div className="grid grid-cols-[1fr_auto] gap-1.5">
          <Mini label="比例" options={RATIOS} value={d.ratio} onChange={(v) => update(id, { ratio: v })} />
          <Mini label="张数" options={COUNTS} value={d.count} onChange={(v) => update(id, { count: v })} />
        </div>
      )}

      <RunOutput id={id} d={d} ratio={d.ratio} runLabel="生成" />
      <Out port={video ? "video" : "image"} />
    </Shell>
  );
}

/** 运行状态：等待上游、排队、生成中、失败、输入已改动、完成。 */
function RunStatus({ id, d }: { id: string; d: RunData }) {
  const { tasks, stateOf } = useCanvas();
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  if (view?.status === "blocked") return <span className="text-[11px] text-fg-3">等待上游</span>;
  if (isActive(task)) return <span className="text-[11px] text-accent-text">{view?.status === "queued" ? "排队中" : "生成中…"}</span>;
  if (view?.status === "failed") return <span className="text-[11px] text-danger">失败</span>;
  if (stateOf(id) === "stale")
    return (
      <span className="text-[11px] text-accent-text" title="输入改过了，结果不是最新的；运行全部时会重新生成">
        输入已改动
      </span>
    );
  if (view?.status === "succeeded") return <span className="text-[11px] text-success-text">完成</span>;
  return null;
}

/** 结果格子、历史翻页、问题提示和运行按钮（生成、编辑、视频节点共用）。 */
function RunOutput({ id, d, ratio, runLabel }: { id: string; d: RunData; ratio: string; runLabel: string }) {
  const { tasks, update, inputsOf, run, submitting, preview, detachResult } = useCanvas();
  const info = inputsOf(id);
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  const active = isActive(task);
  const busy = submitting.has(id);
  const pos = d.taskIds.length ? Math.min(d.cursor ?? d.taskIds.length - 1, d.taskIds.length - 1) : -1;
  const outId = view?.status === "succeeded" ? (view.results.find((r) => r.id === d.selected) ?? view.results[0])?.id : undefined;
  const [w, h] = ratio.split(":").map(Number) as [number, number];
  return (
    <>
      {/* 结果 */}
      {view && (
        <div>
          {active ? (
            <div className="grid grid-cols-2 gap-1.5">
              {Array.from({ length: view.count }, (_, i) => (
                <div key={i} className="skeleton rounded-lg" style={{ aspectRatio: `${w} / ${h}` }} />
              ))}
            </div>
          ) : view.status === "failed" ? (
            <p className="rounded-lg border border-danger-line bg-danger-soft px-2.5 py-2 text-[11.5px] text-danger">
              {view.errorLabel ?? `${runLabel}失败`}，额度已退回
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {view.results.map((r, i) =>
                r.type === "video" ? (
                  <div key={r.id} data-video-hover className="nodrag fade-in relative overflow-hidden rounded-lg bg-card" style={{ aspectRatio: `${w} / ${h}` }}>
                    <VideoTile url={r.url} posterUrl={r.posterUrl} durationMs={r.durationMs} label={`视频 ${i + 1}`} className="size-full" />
                    <a
                      href={r.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`在新标签页打开视频 ${i + 1}`}
                      className="absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-black/55 text-white"
                    >
                      <Icon name="external" size={12} />
                    </a>
                  </div>
                ) : (
                <div key={r.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => update(id, { selected: r.id })}
                    onDoubleClick={() => preview(r.url, `${runLabel}结果 ${i + 1}`)}
                    aria-pressed={r.id === outId}
                    aria-label={`结果 ${i + 1}${r.id === outId ? "（传给下游）" : ""}，双击查看大图`}
                    className={`nodrag checker fade-in relative block w-full overflow-hidden rounded-lg transition-shadow ${
                      r.id === outId ? "ring-2 ring-accent" : "opacity-80 hover:opacity-100"
                    }`}
                    style={{ aspectRatio: `${w} / ${h}` }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files */}
                    <img src={r.url} alt="" className="absolute inset-0 size-full object-cover" />
                  </button>
                  <button
                    type="button"
                    onClick={() => detachResult(id, r)}
                    title="拆成单独的图片节点"
                    aria-label={`把结果 ${i + 1} 拆成图片节点`}
                    className="nodrag absolute top-1 right-1 grid size-6 place-items-center rounded-md bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Icon name="detach" size={12} />
                  </button>
                </div>
                ),
              )}
            </div>
          )}
          {d.taskIds.length > 1 && (
            <div className="mt-1.5 flex items-center justify-center gap-1 text-[11px] text-fg-3">
              <button
                type="button"
                aria-label="上一次运行"
                disabled={pos <= 0}
                onClick={() => update(id, { cursor: pos - 1, selected: undefined })}
                className="nodrag grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-30"
              >
                <Icon name="chevronLeft" size={12} />
              </button>
              <span className="tabular-nums">
                第 {pos + 1} / {d.taskIds.length} 次
              </span>
              <button
                type="button"
                aria-label="下一次运行"
                disabled={pos >= d.taskIds.length - 1}
                onClick={() => update(id, { cursor: pos + 1 === d.taskIds.length - 1 ? undefined : pos + 1, selected: undefined })}
                className="nodrag grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-30"
              >
                <Icon name="chevronRight" size={12} />
              </button>
            </div>
          )}
        </div>
      )}

      {info.problems.length > 0 && !active && <p className="text-[11px] leading-relaxed text-fg-3">{info.problems[0]}</p>}
      <button
        type="button"
        onClick={() => run(id)}
        disabled={busy || active || info.problems.length > 0}
        title={info.upstream ? `会先运行 ${info.upstream} 个还没出图的上游节点` : "Ctrl / ⌘ + Enter"}
        className="nodrag inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-accent text-xs font-semibold text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        <Icon name="sparkle" size={13} />
        {busy
          ? "提交中…"
          : `${view ? "再来一次" : "运行"}${info.upstream ? `（含上游 ${info.upstream} 个）` : ""} · ${info.total} 点`}
      </button>
    </>
  );
}

// ---------- 编辑 ----------

const EDIT_ICONS: Record<CanvasEditOp, IconName> = { outpaint: "expand", upscale: "upscale", instruct: "wand", remove_text: "textOff", cutout: "scissors" };

export const EditNode = memo(function EditNode({ id, data, selected }: NodeProps<FlowNode & { type: "edit" }>) {
  const { models, update, inputsOf, run, nodeRatio } = useCanvas();
  const d = data as EditNodeData;
  const info = inputsOf(id);
  const meta = EDIT_META[d.op];
  const opModels = models.filter((m) => m.tools.includes("edit") && m.editOps?.includes(d.op));
  const preset = EXPAND_PRESETS.find((p) => JSON.stringify(p.expand) === JSON.stringify(d.expand ?? DEFAULT_EXPAND))?.id ?? "custom";

  return (
    <Shell id={id} kind="edit" selected={selected} status={<RunStatus id={id} d={d} />} width={268}>
      <div className="-mt-0.5 flex flex-col">
        <In port="image" label="原图" filled={info.refs.length > 0}>
          {info.refs.length ? "已连接" : ""}
        </In>
        {meta.prompt !== "none" && (
          <In port="text" filled={info.linkedTexts > 0}>
            {info.linkedTexts > 0 ? `${info.linkedTexts} 段` : ""}
          </In>
        )}
      </div>

      <div role="radiogroup" aria-label="编辑操作" className="nodrag grid grid-cols-5 gap-0.5 rounded-lg border border-border bg-card p-0.5">
        {CANVAS_EDIT_OPS.map((op) => (
          <button
            key={op}
            type="button"
            role="radio"
            aria-checked={op === d.op}
            aria-label={EDIT_META[op].label}
            title={`${EDIT_META[op].label}：${EDIT_META[op].hint}`}
            onClick={() => update(id, { op, modelKey: undefined })}
            className={`grid h-7 place-items-center rounded-md transition-colors ${op === d.op ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
          >
            <Icon name={EDIT_ICONS[op]} size={14} />
          </button>
        ))}
      </div>
      <p className="-mt-1 text-[11px] leading-relaxed text-fg-3">
        <span className="font-medium text-fg-2">{meta.label}</span> · {meta.hint}
      </p>

      {d.op === "outpaint" && (
        <select
          aria-label="扩图方向"
          value={preset}
          onChange={(e) => update(id, { expand: EXPAND_PRESETS.find((p) => p.id === e.target.value)?.expand })}
          className={fieldCls}
        >
          {EXPAND_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {preset === "custom" && <option value="custom">自定义</option>}
        </select>
      )}
      {d.op === "upscale" && (
        <Mini label="放大倍数" options={UPSCALE_FACTORS} value={(d.scale ?? 2) as 2 | 3 | 4} format={(v) => `${v} 倍`} onChange={(v) => update(id, { scale: v })} />
      )}
      {meta.prompt !== "none" && (
        <textarea
          aria-label="提示词"
          value={d.prompt ?? ""}
          maxLength={800}
          rows={2}
          placeholder={d.op === "instruct" ? "怎么改，例如：背景换成海边日落" : "扩出来的部分画什么（可选），例如：木质桌面延伸"}
          onChange={(e) => update(id, { prompt: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              run(id);
            }
          }}
          className={textareaCls}
        />
      )}

      <div className={`grid gap-1.5 ${meta.multi ? "grid-cols-[1fr_auto]" : ""}`}>
        <select
          aria-label="模型"
          value={info.model ? `${info.model.providerId}::${info.model.id}` : ""}
          onChange={(e) => update(id, { modelKey: e.target.value })}
          className={fieldCls}
        >
          {opModels.length === 0 && <option value="">没有支持「{meta.label}」的模型</option>}
          {opModels.map((m) => (
            <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
              {m.name}（{m.creditsPerImage ? `${m.creditsPerImage} 点/张` : "免费"}）
            </option>
          ))}
        </select>
        {meta.multi && <Mini label="张数" options={EDIT_COUNTS} value={d.count} onChange={(v) => update(id, { count: v })} />}
      </div>

      <RunOutput id={id} d={d} ratio={nodeRatio(id)} runLabel="编辑" />
      <Out port="image" />
    </Shell>
  );
});

const EDIT_COUNTS = [1, 2, 4];

// ---------- 导出 ----------

export const ExportNode = memo(function ExportNode({ id, selected }: NodeProps<FlowNode & { type: "export" }>) {
  const { exportCount, openExport } = useCanvas();
  const n = exportCount(id);
  return (
    <Shell id={id} kind="export" selected={selected} width={220}>
      <In port="image" filled={n > 0}>
        {n ? `${n} 个` : ""}
      </In>
      <In port="video" />
      <p className="text-[11px] leading-relaxed text-fg-3">连接生成、编辑或视频节点，导出它当前那次运行的全部结果；图片按平台尺寸打包，视频原样导出，按 SKU 分目录。</p>
      <button
        type="button"
        disabled={n === 0}
        onClick={() => openExport(id)}
        className="nodrag inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border text-xs text-fg-btn hover:bg-hover disabled:opacity-40"
      >
        <Icon name="download" size={13} />
        {n ? `导出 ${n} 个` : "导出"}
      </button>
    </Shell>
  );
});

export const nodeTypes = {
  product: ProductNode,
  template: TemplateNode,
  prompt: PromptNode,
  image: ImageNode,
  generate: GenerateNode,
  edit: EditNode,
  video: VideoNode,
  export: ExportNode,
};
