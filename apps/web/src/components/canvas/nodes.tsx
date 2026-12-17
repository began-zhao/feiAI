"use client";

import { EDIT_META } from "@feiai/core/edit-ops";
import { Handle, NodeToolbar, Position, type NodeProps } from "@xyflow/react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  MoreHorizontal,
  Package,
  Play,
  SlidersHorizontal,
  Sparkles,
  Star,
  Target,
  Type,
  Unplug,
  Upload,
  Wand2,
  ZoomIn,
} from "lucide-react";
import Link from "next/link";
import { memo } from "react";
import { TemplateSwatch } from "@/components/template-swatch";
import { VideoTile } from "../video-tile";
import { useCanvas } from "./context";
import {
  NODE_META,
  currentTask,
  isActive,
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

const TOOL_LABEL = { scene: "场景图生成", white_bg: "白底棚拍", free: "自由生成", edit: "智能精修", video: "商品视频" } as const;

/** 语义状态圆点（原型规范：只用语义状态点，不用彩虹色块） */
function statusDotClass(id: string, d?: RunData) {
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const { tasks, stateOf } = useCanvas();
  if (!d) return "bg-fg-3";
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  if (isActive(task)) return "bg-accent animate-pulse";
  if (view?.status === "failed") return "bg-danger";
  if (stateOf(id) === "stale") return "bg-accent";
  if (view?.status === "succeeded") return "bg-success";
  return "bg-fg-3";
}

// ---------- 轻媒体画框外壳（1:1 对齐 V3 定稿原型） ----------

function MediaShell({
  id,
  title,
  dotClass,
  selected,
  width = 224,
  toolbar,
  children,
}: {
  id: string;
  title: string;
  dotClass: string;
  selected: boolean;
  width?: number;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { roleOf, openNodeMenu } = useCanvas();
  const role = roleOf(id);

  return (
    <div
      style={{ width }}
      className={`relative rounded-2xl border bg-card text-fg transition-[border-color,box-shadow] duration-150 ${
        selected
          ? "border-cta-bg shadow-[0_0_0_1.5px_var(--cta-bg),var(--shadow-sm)]"
          : "border-border-strong shadow-soft hover:border-fg-3/50"
      }`}
    >
      {/* 选中正上方高频浮条（原型同款 .glass-sm 深玻璃；存在工作流角色徽章时自动抬高避让） */}
      {toolbar && (
        <NodeToolbar isVisible={selected} position={Position.Top} offset={role ? 34 : 10}>
          <div className="glass-sm fade-in flex items-center gap-0.5 rounded-xl px-1.5 py-1 text-xs whitespace-nowrap">
            {toolbar}
          </div>
        </NodeToolbar>
      )}

      {/* 工作流角色徽章（打开工作流发布面板时显示） */}
      {role && (
        <span
          title={role.hint}
          className={`absolute -top-6 left-1 inline-flex h-5 max-w-[calc(100%-8px)] items-center gap-1 truncate rounded-full px-2 text-[10.5px] font-medium ${
            role.tone === "output" ? "bg-cta-bg text-cta-fg" : "border border-border bg-elevated text-fg-2"
          }`}
        >
          {role.tone === "output" ? (
            <GitBranch className="size-2.5" strokeWidth={2.2} />
          ) : role.tone === "input" ? (
            <Package className="size-2.5" strokeWidth={2.2} />
          ) : (
            <SlidersHorizontal className="size-2.5" strokeWidth={2.2} />
          )}
          {role.label}
        </span>
      )}

      {/* 极简卡片头：状态圆点 + 标题 + ⋯ 菜单 */}
      <div className="flex h-9 items-center justify-between gap-2 border-b border-line px-3 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-fg">
          <span className={`size-2 shrink-0 rounded-full ${dotClass}`} />
          <span className="truncate">{title}</span>
        </span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openNodeMenu(id, e.clientX, e.clientY);
          }}
          aria-label="节点操作"
          className="nodrag grid size-6 shrink-0 place-items-center rounded-md text-fg-3 transition-colors hover:bg-hover hover:text-fg"
        >
          <MoreHorizontal className="size-3.5" strokeWidth={2} />
        </button>
      </div>

      {/* 纯视觉主体 */}
      <div className="p-2.5">{children}</div>
    </div>
  );
}

const barBtn =
  "inline-flex h-6.5 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg";

function Out({ port }: { port: PortType }) {
  return <Handle type="source" position={Position.Right} id={port} className={`feiai-handle feiai-port-${port}`} />;
}

function InPorts({ ports }: { ports: { port: PortType; top: string }[] }) {
  return (
    <>
      {ports.map((p) => (
        <Handle
          key={p.port}
          type="target"
          position={Position.Left}
          id={p.port}
          style={{ top: p.top }}
          className={`feiai-handle feiai-port-${p.port}`}
        />
      ))}
    </>
  );
}

// ---------- 1. 商品输入节点 ----------

export const ProductNode = memo(function ProductNode({ id, data, selected }: NodeProps<FlowNode & { type: "product" }>) {
  const { productById, canvasId, canvasName } = useCanvas();
  const d = data as ProductNodeData;
  const p = d.productId ? productById.get(d.productId) : undefined;
  const returnQuery = `&returnTo=${encodeURIComponent(`/canvas/${canvasId}`)}&returnTitle=${encodeURIComponent(canvasName)}`;

  return (
    <MediaShell
      id={id}
      title="商品输入"
      dotClass={p ? "bg-success" : "bg-fg-3"}
      selected={selected}
      width={220}
      toolbar={
        <>
          <span className="px-2 text-[11px] text-fg-3">下方操作台可快速切换 SKU</span>
          {p && (
            <Link href={`/edit?src=product:${p.id}${returnQuery}`} className={barBtn}>
              <Wand2 className="size-3" />
              精修原图
            </Link>
          )}
        </>
      }
    >
      {p ? (
        <div className="flex items-center gap-2.5">
          <div className="studio-stage relative size-16 shrink-0 overflow-hidden rounded-xl border border-line">
            {p.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.imageUrl} alt={p.name} className="size-full object-contain p-1.5" />
            ) : (
              <span className="grid size-full place-items-center text-[10px] text-fg-3">无图</span>
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-fg">{p.name}</div>
            <div className="mt-1 font-mono text-[11px] text-fg-3">{p.sku}</div>
          </div>
        </div>
      ) : (
        <div className="grid h-16 place-items-center rounded-xl border border-dashed border-border text-xs text-fg-3">
          点击底部选择商品 SKU
        </div>
      )}
      <Out port="product" />
    </MediaShell>
  );
});

// ---------- 2. 风格模板节点 ----------

export const TemplateNode = memo(function TemplateNode({ id, data, selected }: NodeProps<FlowNode & { type: "template" }>) {
  const { templateById } = useCanvas();
  const d = data as TemplateNodeData;
  const t = d.templateId ? templateById.get(d.templateId) : undefined;

  return (
    <MediaShell id={id} title="风格模板" dotClass={t ? "bg-success" : "bg-fg-3"} selected={selected} width={212}>
      {t ? (
        <div className="flex items-center gap-2.5">
          <TemplateSwatch template={t} className="size-12 shrink-0 rounded-xl border border-line" />
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-fg">{t.name}</div>
            <div className="mt-0.5 text-[11px] text-fg-3">{TOOL_LABEL[t.tool as keyof typeof TOOL_LABEL] ?? t.tool}</div>
          </div>
        </div>
      ) : (
        <div className="grid h-12 place-items-center rounded-xl border border-dashed border-border text-xs text-fg-3">
          点击底部选择风格模板
        </div>
      )}
      <Out port="template" />
    </MediaShell>
  );
});

// ---------- 3. 提示词节点 ----------

export const PromptNode = memo(function PromptNode({ id, data, selected }: NodeProps<FlowNode & { type: "prompt" }>) {
  const d = data as PromptNodeData;
  return (
    <MediaShell id={id} title="提示词" dotClass={d.text.trim() ? "bg-success" : "bg-fg-3"} selected={selected} width={220}>
      <div className="min-h-[56px] rounded-xl bg-surface/80 p-2.5 text-xs leading-relaxed text-fg-2">
        {d.text.trim() ? <p className="line-clamp-3">{d.text}</p> : <span className="text-fg-3">选中节点后在底部输入可复用提示词…</span>}
      </div>
      <Out port="text" />
    </MediaShell>
  );
});

// ---------- 4. 参考图片节点 ----------

export const ImageNode = memo(function ImageNode({ id, data, selected }: NodeProps<FlowNode & { type: "image" }>) {
  const { pickImage, preview } = useCanvas();
  const d = data as ImageNodeData;

  return (
    <MediaShell
      id={id}
      title="参考图片"
      dotClass={d.ref ? "bg-success" : "bg-fg-3"}
      selected={selected}
      width={200}
      toolbar={
        <>
          <button type="button" onClick={() => pickImage(id)} className={barBtn}>
            <ImageIcon className="size-3" />
            更换图片
          </button>
          {d.ref?.url && (
            <button type="button" onClick={() => d.ref?.url && preview(d.ref.url, "参考图")} className={barBtn}>
              查看大图
            </button>
          )}
        </>
      }
    >
      {d.ref ? (
        <button
          type="button"
          onDoubleClick={() => d.ref?.url && preview(d.ref.url, "参考图")}
          className="nodrag checker block aspect-square w-full overflow-hidden rounded-xl border border-line"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={d.ref.url} alt="" className="size-full object-cover" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => pickImage(id)}
          className="nodrag flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs text-fg-3 transition-colors hover:border-border-strong hover:text-fg"
        >
          <Upload className="size-4" strokeWidth={1.75} />
          <span>选图 / 上传</span>
        </button>
      )}
      <Out port="image" />
    </MediaShell>
  );
});

// ---------- 5 & 6. 场景图生成 & 商品视频节点（媒体画框流） ----------

export const GenerateNode = memo(function GenerateNode({ id, data, selected }: NodeProps<FlowNode & { type: "generate" }>) {
  return <GenMediaNode id={id} kind="generate" data={data as GenerateNodeData} selected={selected} />;
});

export const VideoNode = memo(function VideoNode({ id, data, selected }: NodeProps<FlowNode & { type: "video" }>) {
  return <GenMediaNode id={id} kind="video" data={data as VideoNodeData} selected={selected} />;
});

function GenMediaNode({ id, kind, data: d, selected }: { id: string; kind: "generate" | "video"; data: GenerateNodeData | VideoNodeData; selected: boolean }) {
  const { tasks, update, inputsOf, templateById, preview, detachResult, enterSelectMode, starResult, quickExport, run, spawnEditNode, canvasId, canvasName } =
    useCanvas();
  const isVid = kind === "video";
  const video = isVid ? (d as VideoNodeData) : null;
  const info = inputsOf(id);
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  const active = isActive(task);
  const dot = statusDotClass(id, d);

  const selectedRes = view?.status === "succeeded" ? view.results.find((r) => r.id === d.selected) ?? view.results[0] : undefined;
  const selectedIdx = selectedRes && view ? view.results.findIndex((r) => r.id === selectedRes.id) : -1;
  const tplName = info.templateId ? templateById.get(info.templateId)?.name : undefined;
  const pos = d.taskIds.length ? Math.min(d.cursor ?? d.taskIds.length - 1, d.taskIds.length - 1) : -1;
  const returnQuery = `&returnTo=${encodeURIComponent(`/canvas/${canvasId}`)}&returnTitle=${encodeURIComponent(canvasName)}`;

  const title = isVid ? `商品视频 · ${video?.duration ?? 5}s` : TOOL_LABEL[info.tool] ?? "场景图生成";

  const toolbar = isVid ? (
    <>
      {selectedRes && (
        <a href={selectedRes.url} target="_blank" rel="noreferrer" className={barBtn}>
          <Play className="size-3" />
          预览
        </a>
      )}
      <button type="button" onClick={() => enterSelectMode(id)} className={barBtn}>
        <Target className="size-3" />
        画布参考
      </button>
      {selectedRes && (
        <button type="button" onClick={() => void starResult(selectedRes.id)} className={`${barBtn} !text-accent`}>
          <Star className="size-3" />
          存资产
        </button>
      )}
      {selectedRes && (
        <a href={selectedRes.url} download className={barBtn}>
          <Download className="size-3" />
          下载
        </a>
      )}
    </>
  ) : (
    <>
      {selectedRes && (
        <Link href={`/edit?src=result:${selectedRes.id}${returnQuery}`} className={barBtn}>
          <Wand2 className="size-3" />
          消除/重绘
        </Link>
      )}
      <button type="button" onClick={() => spawnEditNode(id, "upscale")} title="在画布原地派生下游 2× 超清节点（零跳转）" className={barBtn}>
        <ZoomIn className="size-3" />
        高清 2×
      </button>
      <button type="button" onClick={() => spawnEditNode(id, "outpaint")} title="在画布原地派生下游智能扩图节点（零跳转）" className={barBtn}>
        <Maximize2 className="size-3" />
        扩图
      </button>
      {selectedRes && (
        <button type="button" onClick={() => detachResult(id, selectedRes)} className={barBtn}>
          <Unplug className="size-3" />
          拆图
        </button>
      )}
      <button type="button" onClick={() => enterSelectMode(id)} className={barBtn}>
        <Target className="size-3" />
        标注
      </button>
      {selectedRes && (
        <button type="button" onClick={() => void starResult(selectedRes.id)} className={`${barBtn} !text-accent`}>
          <Star className="size-3" />
          存资产
        </button>
      )}
      {view?.status === "succeeded" && view.results.length > 0 && (
        <button type="button" onClick={() => quickExport(view.results.map((r) => r.id))} className={barBtn}>
          <Download className="size-3" />
          导出
        </button>
      )}
    </>
  );

  return (
    <MediaShell id={id} title={title} dotClass={dot} selected={selected} width={236} toolbar={toolbar}>
      <InPorts
        ports={[
          { port: "product", top: "24%" },
          { port: "template", top: "44%" },
          { port: "text", top: "64%" },
          { port: "image", top: "82%" },
        ]}
      />

      {/* 媒体画框主体 */}
      {active ? (
        <div className="grid grid-cols-2 gap-1.5">
          {Array.from({ length: Math.min(4, view?.count ?? d.count) }, (_, i) => (
            <div key={i} className="breathe-card grid aspect-square place-items-center rounded-xl border border-line">
              <Loader2 className="size-4 animate-spin text-accent" />
            </div>
          ))}
        </div>
      ) : view?.status === "failed" ? (
        <div className="rounded-xl border border-danger-line bg-danger-soft p-3 text-xs text-danger">
          {view.errorLabel ?? "生成失败"}，额度已退回
        </div>
      ) : view?.status === "succeeded" && view.results.length > 0 ? (
        isVid ? (
          <div className="nodrag relative aspect-[16/9] overflow-hidden rounded-xl bg-surface">
            <VideoTile
              url={view.results[0]!.url}
              posterUrl={view.results[0]!.posterUrl}
              durationMs={view.results[0]!.durationMs}
              label="商品视频"
              className="size-full"
            />
            <a
              href={view.results[0]!.url}
              target="_blank"
              rel="noreferrer"
              aria-label="新标签打开视频"
              className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md bg-black/60 text-white"
            >
              <ExternalLink className="size-3" />
            </a>
          </div>
        ) : (
          <div className={`grid gap-1.5 ${view.results.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
            {view.results.map((r, i) => {
              const isOut = r.id === selectedRes?.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    update(id, { selected: r.id });
                  }}
                  onDoubleClick={() => preview(r.url, `${title} #${i + 1}`)}
                  className={`nodrag checker blur-in relative aspect-square w-full overflow-hidden rounded-xl transition-all ${
                    isOut ? "ring-[1.5px] ring-cta-bg" : "opacity-80 hover:opacity-100"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={r.url} alt="" className="size-full object-cover" />
                </button>
              );
            })}
          </div>
        )
      ) : (
        <button
          type="button"
          onClick={() => run(id)}
          disabled={info.problems.length > 0}
          className="nodrag flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-surface/60 text-xs text-fg-3 transition-colors hover:border-border-strong hover:text-fg disabled:cursor-default disabled:opacity-70"
        >
          <Sparkles className="size-4 text-accent opacity-80" strokeWidth={1.75} />
          <span>{info.problems[0] ?? "点击底部配置或运行生成"}</span>
        </button>
      )}

      {/* 底部 1 行精简元信息（模板名 + 已选编号 / 翻页） */}
      <div className="mt-2 flex items-center justify-between gap-2 px-0.5 text-[11px] text-fg-2">
        <span className="truncate">{tplName ? `模板：${tplName}` : `${d.ratio} · ${d.count}${isVid ? "条" : "张"}`}</span>
        <div className="flex shrink-0 items-center gap-1 text-fg-3 tabular-nums">
          {selectedIdx >= 0 && !isVid && <span>已选 #{selectedIdx + 1}</span>}
          {d.taskIds.length > 1 && (
            <>
              <button
                type="button"
                disabled={pos <= 0}
                onClick={(e) => {
                  e.stopPropagation();
                  update(id, { cursor: pos - 1, selected: undefined });
                }}
                aria-label="上一次"
                className="nodrag grid size-4 place-items-center rounded hover:bg-hover disabled:opacity-30"
              >
                <ChevronLeft className="size-3" />
              </button>
              <span>
                {pos + 1}/{d.taskIds.length}
              </span>
              <button
                type="button"
                disabled={pos >= d.taskIds.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  update(id, { cursor: pos + 1 === d.taskIds.length - 1 ? undefined : pos + 1, selected: undefined });
                }}
                aria-label="下一次"
                className="nodrag grid size-4 place-items-center rounded hover:bg-hover disabled:opacity-30"
              >
                <ChevronRight className="size-3" />
              </button>
            </>
          )}
        </div>
      </div>

      <Out port={isVid ? "video" : "image"} />
    </MediaShell>
  );
}

// ---------- 7. 智能精修节点 ----------

export const EditNode = memo(function EditNode({ id, data, selected }: NodeProps<FlowNode & { type: "edit" }>) {
  const { tasks, inputsOf, preview, starResult, quickExport, canvasId, canvasName } = useCanvas();
  const d = data as EditNodeData;
  const meta = EDIT_META[d.op];
  const info = inputsOf(id);
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  const active = isActive(task);
  const dot = statusDotClass(id, d);
  const selectedRes = view?.status === "succeeded" ? view.results.find((r) => r.id === d.selected) ?? view.results[0] : undefined;
  const title = d.op === "upscale" ? `超清精修 ${d.scale ?? 2}×` : meta.label;
  const returnQuery = `&returnTo=${encodeURIComponent(`/canvas/${canvasId}`)}&returnTitle=${encodeURIComponent(canvasName)}`;

  return (
    <MediaShell
      id={id}
      title={title}
      dotClass={dot}
      selected={selected}
      width={220}
      toolbar={
        <>
          {selectedRes && (
            <Link href={`/edit?src=result:${selectedRes.id}${returnQuery}`} className={barBtn}>
              <Wand2 className="size-3" />
              画笔精修
            </Link>
          )}
          {selectedRes && (
            <button type="button" onClick={() => void starResult(selectedRes.id)} className={`${barBtn} !text-accent`}>
              <Star className="size-3" />
              存资产
            </button>
          )}
          {selectedRes && (
            <button type="button" onClick={() => quickExport([selectedRes.id])} className={barBtn}>
              <Download className="size-3" />
              导出
            </button>
          )}
        </>
      }
    >
      <InPorts
        ports={[
          { port: "image", top: "38%" },
          { port: "text", top: "68%" },
        ]}
      />
      {active ? (
        <div className="breathe-card grid aspect-[16/10] place-items-center rounded-xl border border-line">
          <Loader2 className="size-4 animate-spin text-accent" />
        </div>
      ) : selectedRes ? (
        <button
          type="button"
          onDoubleClick={() => preview(selectedRes.url, title)}
          className="nodrag checker blur-in block aspect-[16/10] w-full overflow-hidden rounded-xl"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={selectedRes.url} alt="" className="size-full object-cover" />
        </button>
      ) : (
        <div className="grid aspect-[16/10] place-items-center rounded-xl border border-dashed border-border bg-surface/60 px-3 text-center text-[11px] text-fg-3">
          {info.refs.length ? `已连原图 · 底部配置「${meta.label}」` : "连入上游图片节点"}
        </div>
      )}
      <Out port="image" />
    </MediaShell>
  );
});

// ---------- 8. 多平台导出节点 ----------

export const ExportNode = memo(function ExportNode({ id, selected }: NodeProps<FlowNode & { type: "export" }>) {
  const { exportCount, openExport } = useCanvas();
  const n = exportCount(id);

  return (
    <MediaShell
      id={id}
      title="多平台导出"
      dotClass={n > 0 ? "bg-success" : "bg-fg-3"}
      selected={selected}
      width={176}
      toolbar={
        <button type="button" disabled={n === 0} onClick={() => openExport(id)} className={`${barBtn} !font-semibold !text-fg disabled:opacity-40`}>
          <Download className="size-3" />
          立即打包导出 {n ? `(${n})` : ""}
        </button>
      }
    >
      <InPorts
        ports={[
          { port: "image", top: "38%" },
          { port: "video", top: "68%" },
        ]}
      />
      <div className="space-y-1.5 text-[11px] text-fg-2">
        <div className="rounded-lg bg-pill px-2.5 py-1">淘宝 800×800</div>
        <div className="rounded-lg bg-pill px-2.5 py-1">小红书 3:4</div>
        <div className="rounded-lg bg-pill px-2.5 py-1">抖店 9:16</div>
      </div>
      <button
        type="button"
        disabled={n === 0}
        onClick={() => openExport(id)}
        className="nodrag mt-2.5 inline-flex h-7.5 w-full items-center justify-center gap-1 rounded-xl bg-cta-bg text-[11.5px] font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
      >
        <Download className="size-3" strokeWidth={2} />
        {n ? `打包导出 ${n} 项` : "等待连接"}
      </button>
    </MediaShell>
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
