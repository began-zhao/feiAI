"use client";

import * as Popover from "@radix-ui/react-popover";
import { EDIT_META } from "@feiai/core/edit-ops";
import { Handle, useViewport, useNodeId, NodeToolbar, Position, type NodeProps } from "@xyflow/react";
import {
  Grid2X2,
  Check,
  Download,
  GitBranch,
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
import { Wave } from "./film/editor";
import { stamp,takePlayback } from "./film/media";
import { Pause,Clapperboard,AudioLines } from "lucide-react";
import { NodeTools } from "./creative-tools";
import { memo, useState, useRef, useLayoutEffect } from "react";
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
  const { roleOf, openNodeMenu, decorate, toggleReference } = useCanvas();
  const { label, choosing, eligible, chosen, multiple,timelineSource } = decorate(id);
  const role = roleOf(id);

  return (
    <div style={{ width }} className={`cv-shell ${selected ? "is-active" : ""} ${chosen ? "is-reference" : ""}`}>
      {choosing && (eligible || chosen) && (
        <button
          type="button"
          aria-label={`引用 ${label || title}`}
          aria-pressed={chosen}
          className="nodrag cv-ref-target"
          onClick={(e) => {
            e.stopPropagation();
            toggleReference(id);
          }}
        >
          {chosen ? <Check size={18} /> : "＋"}
        </button>
      )}
      {/* 选中正上方高频浮条（原型同款 .glass-sm 深玻璃；存在工作流角色徽章时自动抬高避让） */}
      {toolbar && (
        <NodeToolbar isVisible={selected && !choosing && !multiple} position={Position.Top} offset={role ? 34 : 10}>
          <ToolbarBody>{toolbar}</ToolbarBody>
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
      <div className="cv-title flex h-8 items-center justify-between gap-2 px-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 font-medium text-fg">
          {(dotClass.includes("accent") || dotClass.includes("danger")) && <span className={`size-1.5 shrink-0 rounded-full ${dotClass}`} />}
          <span className="truncate">{label || title}</span>
          {timelineSource&&<span draggable className="nodrag cursor-grab whitespace-nowrap rounded-full bg-accent-soft px-2 py-1 text-[10px] text-accent-text" onDragStart={e=>{e.dataTransfer.setData("application/film",id);e.dataTransfer.effectAllowed="copy"}}>拖入时间线</span>}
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
      <div className="cv-body">{children}</div>
    </div>
  );
}

const barBtn =
  "inline-flex h-6.5 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg";

function ToolbarBody({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const viewport = useViewport();
  useLayoutEffect(() => {
    const el = ref.current!;
    const stage = el.closest(".feiai-flow")!;
    const sync = () => {
      const area = stage.getBoundingClientRect();
      el.style.maxWidth = Math.max(240, area.width - 92) + "px";
      const rect = el.parentElement!.getBoundingClientRect();
      const x = Math.max(area.left + 76 - rect.left, Math.min(0, area.right - 12 - rect.right));
      const y = Math.max(area.top + 66 - rect.top, Math.min(0, area.bottom - 60 - rect.bottom));
      el.style.translate = x + "px " + y + "px";
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [viewport, children]);
  return (
    <div
      ref={ref}
      className="glass-sm cv-node-actions flex flex-wrap items-center gap-0.5 rounded-xl px-1.5 py-1 text-xs whitespace-nowrap"
    >
      {children}
    </div>
  );
}

function More({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger className={barBtn} aria-label={label}>
        <MoreHorizontal size={15} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="glass cv-choices" sideOffset={6} collisionPadding={12}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Port({ port, side, top }: { port: PortType; side: "source" | "target"; top?: string }) {
  const id = useNodeId();
  const { openPort } = useCanvas();
  const start = useRef<{ x: number; y: number } | null>(null);
  const name = { product: "商品", image: "图片", text: "提示词", template: "模板", video: "视频", audio:"音频" }[port];
  return (
    <Handle
      type={side}
      position={side === "source" ? Position.Right : Position.Left}
      id={port}
      style={{ top }}
      className={`feiai-handle feiai-port-${port}`}
    >
      <button
        className="nodrag nopan cv-port"
        aria-label={side === "source" ? `接续${name}` : `添加上游${name}`}
        title={side === "source" ? "拖到节点连接，单击继续创作" : `拖动连接上游，单击添加${name}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          start.current = { x: e.clientX, y: e.clientY };
        }}
        onClick={(e) => {
          e.stopPropagation();
          const from = start.current;
          if (!id || (e.detail && (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 5))) return;
          const r = e.currentTarget.getBoundingClientRect();
          openPort(id, port, side, r.right, r.bottom);
        }}
      >
        +
      </button>
    </Handle>
  );
}

function Out({ port }: { port: PortType }) {
  return <Port port={port} side="source" />;
}
function InPorts({ ports }: { ports: { port: PortType; top: string }[] }) {
  return (
    <>
      {ports.map((p) => (
        <Port key={p.port} {...p} side="target" />
      ))}
    </>
  );
}

export const ProductNode = memo(function ProductNode({ id, data, selected }: NodeProps<FlowNode & { type: "product" }>) {
  const { productById, refine, branch,creative } = useCanvas();
  const d = data as ProductNodeData;
  const p = d.productId ? productById.get(d.productId) : undefined;

  return (
    <MediaShell
      id={id}
      title="商品输入"
      dotClass={p ? "bg-success" : "bg-fg-3"}
      selected={selected}
      width={220}
      toolbar={
        <>
          {p && (
            <>
              <button className={barBtn} onClick={() => branch(id, "generate")}>
                生成主图
              </button>
              <button className={barBtn} onClick={()=>creative(id,"suite")}>商品套图</button>
              <button className={barBtn} onClick={() => branch(id, "video")}>
                生成视频
              </button>
            </>
          )}
          {p?.imageUrl && <>
            <NodeTools kind="product" button={barBtn} launch={tool => creative(id, tool)}/>
            <More label="更多商品操作">
              <Popover.Close onClick={() => refine(id, "product:" + p.id)}>精修原图</Popover.Close>
            </More>
          </>}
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
        <div className="grid h-16 place-items-center rounded-xl border border-dashed border-border text-xs text-fg-3">选择商品</div>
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
        <div className="grid h-12 place-items-center rounded-xl border border-dashed border-border text-xs text-fg-3">点击底部选择风格模板</div>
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
  const { pickImage, preview, refine, review, branch,creative } = useCanvas();
  const d = data as ImageNodeData & {angleUrl?:string};
  if(d.binding) return <MediaShell id={id} title={d.binding.angle+"参考图"} dotClass={d.angleUrl?"bg-success":"bg-fg-3"} selected={selected} width={200} toolbar={<a className={barBtn} target="_blank" rel="noreferrer" href="/products">管理商品参考图</a>}>
    {d.angleUrl?<button className="checker block w-full overflow-hidden rounded-xl" onDoubleClick={()=>preview(d.angleUrl!,d.binding!.angle+"参考图")}><img className="max-h-80 w-full object-contain" src={d.angleUrl} alt={d.binding.angle+"参考图"}/></button>:<p className="p-4 text-xs text-fg-3">请在商品库补充{d.binding.angle}参考图，或移除此连线</p>}
    <Out port="image"/>
  </MediaShell>;

  return (
    <MediaShell
      id={id}
      title="参考图片"
      dotClass={d.ref ? "bg-success" : "bg-fg-3"}
      selected={selected}
      width={200}
      toolbar={
        <>
          {d.ref && (
            <button className={barBtn} onClick={() => branch(id, "generate")}>
              继续生成
            </button>
          )}
          {d.ref && (
            <button className={barBtn} onClick={() => refine(id, d.ref!.kind + ":" + d.ref!.id)}>
              精修
            </button>
          )}
          {d.ref?.url && <>
            <NodeTools kind="result" button={barBtn} launch={tool => creative(id, tool)}/>
            <More label="更多图片操作">
              {d.derived && d.ref.kind === "result" && <Popover.Close onClick={() => review(d.ref!.id)}>请同事确认</Popover.Close>}
              {!d.derived && <Popover.Close onClick={() => pickImage(id)}>更换图片</Popover.Close>}
              <Popover.Close onClick={() => preview(d.ref!.url!, "参考图")}>查看大图</Popover.Close>
            </More>
          </>}
        </>
      }
    >
      {d.ref ? (
        <button
          type="button"
          onDoubleClick={() => d.ref?.url && preview(d.ref.url, "参考图")}
          className="checker block w-full overflow-hidden rounded-xl"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={d.ref.url} alt="" className="size-full max-h-80 object-contain" />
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

function GenMediaNode({
  id,
  kind,
  data: d,
  selected,
}: {
  id: string;
  kind: "generate" | "video";
  data: GenerateNodeData | VideoNodeData;
  selected: boolean;
}) {
  const {
    tasks,
    inputsOf,
    templateById,
    preview,
    detachResult,
    enterSelectMode,
    starResult,
    quickExport,
    spawnEditNode,
    creative,refine,film,
    review,
    branch,
    run,
  } = useCanvas();
  const [grid, setGrid] = useState(false);
  const isVid = kind === "video";
  const video = isVid ? (d as VideoNodeData) : null;
  const info = inputsOf(id);
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  const active = isActive(task);
  const dot = statusDotClass(id, d);

  const selectedRes = view?.status === "succeeded" ? (view.results.find((r) => r.id === d.selected) ?? view.results[0]) : undefined;
  const selectedIdx = selectedRes && view ? view.results.findIndex((r) => r.id === selectedRes.id) : -1;
  const tplName = info.templateId ? templateById.get(info.templateId)?.name : undefined;
  const history = d.taskIds.flatMap((tid) => tasks.get(tid)?.results ?? []);

  const title = isVid ? `商品视频 · ${video?.duration ?? 5}s` : (TOOL_LABEL[info.tool] ?? "场景图生成");

  const toolbar = selectedRes ? (
    <>
      {isVid ? (
        <button onClick={() => preview(selectedRes.url, title, view?.results, id, selectedRes.id)} className={barBtn}>
          <Play size={12} />
          预览
        </button>
      ) : (
        <>
          <button onClick={() => refine(id, "result:" + selectedRes.id)} className={barBtn}>
            <Wand2 size={12} />
            精修
          </button>
          <button onClick={() => branch(id, "video")} className={barBtn}>
            生成视频
          </button>
        </>
      )}
      {isVid&&<button className={barBtn} onClick={()=>film(id)}><Clapperboard/>编辑成片</button>}
      <NodeTools kind={isVid ? "video" : "result"} button={barBtn} launch={(tool, mode) => creative(id, tool, mode)} />
      <button disabled={selectedRes.picked} onClick={() => void starResult(selectedRes.id)} className={barBtn + " !text-accent"}>
        <Star size={12} />
        {selectedRes.picked ? "已精选" : "精选"}
      </button>
      <More label={isVid ? "更多视频操作" : "更多图片操作"}>
        <Popover.Close onClick={() => review(selectedRes.id)}>请同事确认</Popover.Close>
        {isVid ? (
          <Popover.Close onClick={() => enterSelectMode(id)}>画布参考</Popover.Close>
        ) : (
          <>
            <Popover.Close onClick={() => detachResult(id, selectedRes)}>
              <Unplug size={14} />
              拆出图片
            </Popover.Close>
            <Popover.Close onClick={() => spawnEditNode(id, "upscale")}>
              <ZoomIn size={14} />
              高清 2×
            </Popover.Close>
            <Popover.Close onClick={() => spawnEditNode(id, "outpaint")}>
              <Maximize2 size={14} />
              智能扩图
            </Popover.Close>
          </>
        )}
        <Popover.Close onClick={() => quickExport([selectedRes.id])}>
          <Download size={14} />
          导出当前
        </Popover.Close>
        {view && view.results.length > 1 && (
          <Popover.Close onClick={() => quickExport(view.results.map((r) => r.id))}>
            导出全部 {view.results.length} {isVid ? "条" : "张"}
          </Popover.Close>
        )}
      </More>
    </>
  ) : isVid ? (
    <>
      <button className={barBtn} onClick={() => creative(id, "existing")}>
        选择已有视频
      </button>
      <button className={barBtn} onClick={() => enterSelectMode(id)}>
        <Target size={12} />
        画布参考
      </button>
    </>
  ) : null;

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
          <button className="nodrag ml-2 underline" onClick={() => run(id)}>
            仅重试此节点
          </button>
        </div>
      ) : view?.status === "succeeded" && view.results.length > 0 ? (
        <div className="cv-set">
          {isVid && selectedRes ? (
            <div className="nodrag max-h-[37vh] overflow-hidden rounded-xl" style={{ aspectRatio: view.aspectRatio.replace(":", "/") }}>
              <VideoTile
                key={selectedRes.id}
                url={selectedRes.url}
                posterUrl={selectedRes.posterUrl}
                durationMs={selectedRes.durationMs}
                label="商品视频"
                className="size-full"
              />
            </div>
          ) : (
            <div className={grid && selected ? "grid grid-cols-2 gap-1" : "block"}>
              {(grid && selected ? view.results : view.results.filter((r) => r.id === selectedRes?.id)).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="cv-main"
                  aria-label={`预览图 ${view.results.indexOf(r) + 1}`}
                  onClick={(e) => {
                    if (grid && selected) {
                      e.stopPropagation();
                      preview(r.url, title, view.results, id, r.id);
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    preview(r.url, title, view.results, id, r.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      preview(r.url, title, view.results, id, r.id);
                    }
                  }}
                >
                  <img
                    src={r.url}
                    alt=""
                    draggable={false}
                    style={{ aspectRatio: r.width && r.height ? `${r.width}/${r.height}` : view.aspectRatio.replace(":", "/") }}
                  />
                  {grid && selected && r.id === selectedRes?.id && <Check size={16} />}
                </button>
              ))}
            </div>
          )}
          {view.results.length > 1 && selected && (
            <div className="nodrag cv-strip">
              {view.results.map((r, i) => (
                <button
                  key={r.id}
                  aria-pressed={selectedRes?.id === r.id}
                  aria-label={`预览第 ${i + 1} 项`}
                  onClick={(e) => {
                    e.stopPropagation();
                    preview(r.url, title, view.results, id, r.id);
                  }}
                >
                  <img src={r.posterUrl ?? r.url} alt="" />
                  {selectedRes?.id === r.id && <Check size={11} />}
                </button>
              ))}
              {!isVid && (
                <button
                  aria-label="切换宫格"
                  aria-pressed={grid}
                  onClick={(e) => {
                    e.stopPropagation();
                    setGrid(!grid);
                  }}
                >
                  <Grid2X2 size={15} />
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          aria-label="配置生成节点"
          className="nodrag flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-surface/60 text-xs text-fg-3 transition-colors hover:border-border-strong hover:text-fg disabled:cursor-default disabled:opacity-70"
        >
          <Sparkles className="size-4 text-accent opacity-80" strokeWidth={1.75} />
          <span>{info.problems[0] ?? "点击配置生成"}</span>
        </button>
      )}

      {/* 底部 1 行精简元信息（模板名 + 已选编号 / 翻页） */}
      <div className="mt-2 flex items-center justify-between gap-2 px-0.5 text-[11px] text-fg-2">
        <span className="truncate">{tplName ? `模板：${tplName}` : `${d.ratio} · ${d.count}${isVid ? "条" : "张"}`}</span>
        <div className="flex shrink-0 items-center gap-1 text-fg-3 tabular-nums">
          {selectedIdx >= 0 && !isVid && (
            <span>
              输出 {selectedIdx + 1}/{view?.results.length}
            </span>
          )}
          {d.taskIds.length > 1 && history.length > 0 && (
            <button
              type="button"
              className="nodrag rounded-md px-1 hover:bg-hover"
              onClick={(e) => {
                e.stopPropagation();
                preview(selectedRes?.url ?? history[0]!.url, title + " · 历史", history, id, selectedRes?.id);
              }}
            >
              历史 {d.taskIds.length}
            </button>
          )}
        </div>
      </div>

      <Out port={isVid ? "video" : "image"} />
    </MediaShell>
  );
}

// ---------- 7. 智能精修节点 ----------

export const EditNode = memo(function EditNode({ id, data, selected }: NodeProps<FlowNode & { type: "edit" }>) {
  const { tasks, inputsOf, preview, starResult, quickExport, refine, review, creative, branch } = useCanvas();
  const d = data as EditNodeData;
  const meta = EDIT_META[d.op];
  const info = inputsOf(id);
  const task = currentTask(d, tasks);
  const view = task ? tasks.get(task.id) : undefined;
  const active = isActive(task);
  const dot = statusDotClass(id, d);
  const selectedRes = view?.status === "succeeded" ? (view.results.find((r) => r.id === d.selected) ?? view.results[0]) : undefined;
  const title = d.op === "upscale" ? `超清精修 ${d.scale ?? 2}×` : meta.label;

  return (
    <MediaShell
      id={id}
      title={title}
      dotClass={dot}
      selected={selected}
      width={220}
      toolbar={
        <>
          {selectedRes && <>
            <button onClick={() => refine(id, "result:" + selectedRes.id)} className={barBtn}>画笔精修</button>
            <button onClick={() => branch(id, "video")} className={barBtn}>生成视频</button>
            <NodeTools kind="result" button={barBtn} launch={tool => creative(id, tool)}/>
            <button disabled={selectedRes.picked} onClick={() => void starResult(selectedRes.id)} className={barBtn + " !text-accent"}>
              <Star size={12}/>{selectedRes.picked ? "已精选" : "精选"}
            </button>
            <More label="更多图片操作">
              <Popover.Close onClick={() => review(selectedRes.id)}>请同事确认</Popover.Close>
              <Popover.Close onClick={() => quickExport([selectedRes.id])}>导出</Popover.Close>
            </More>
          </>}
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
          onDoubleClick={() => preview(selectedRes.url, title, view?.results, id, selectedRes.id)}
          className="checker blur-in block w-full overflow-hidden rounded-xl"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={selectedRes.url} alt="" className="size-full max-h-80 object-contain" />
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

function MediaNode({id,data,selected}:NodeProps<FlowNode & {type:"media"}>){
  const {media,creative,preview,film}=useCanvas();
  const asset=media.get(data.id);
  return <MediaShell id={id} title={asset?.type==="audio"?"原声音频":"视频素材"} dotClass={asset?"bg-success":"bg-fg-3"} selected={selected} width={248} toolbar={asset?<><button className={barBtn} onClick={()=>film(id)}>{asset.type==="video"?"编辑成片":"加入成片"}</button>{asset.type==="video"&&<NodeTools kind="video" button={barBtn} launch={(tool,mode)=>creative(id,tool,mode)}/>}<a className={barBtn} href={asset.url} download>下载文件</a></>:null}>
    {!asset?<a className="block p-3 text-xs text-fg-3" href="/assets">素材加载中或已失效 · 查看资产中心</a>:asset.type==="audio"?<audio className="nodrag w-full" controls preload="none" src={asset.url}/>:<video className="nodrag max-h-72 w-full rounded-xl" poster={asset.posterUrl??undefined} src={asset.url} controls playsInline preload="metadata" onDoubleClick={()=>preview(asset.url,"视频素材",[asset])}/>}
    {asset&&asset.type!=="image"&&<Out port={asset.type}/>}
    {data.source && <span className="block pt-2 text-xs text-fg-3">派生版本 · 保留原片</span>}
  </MediaShell>
}
function AudioNode({ id, data, selected }: NodeProps<FlowNode & { type: "audio" }>) {
  const { media } = useCanvas();
  const asset = media.get(data.versions.at(-1) ?? "");
  const ref = useRef<HTMLAudioElement>(null);
  const gain=useRef<GainNode|null>(null);
  const frame=useRef(0);
  const current = useRef(data);
  current.current = data;
  function syncPlayback(){
    const el=ref.current;
    if(!el||el.paused)return;
    const data=current.current;
    const fade=Math.min(data.fade,data.length/2),out=Math.min(data.fadeOut??data.fade,data.length/2);
    const t=(el.currentTime-data.offset)/data.speed;
    if(t>=data.length){
      el.currentTime=data.offset;
      seek(0);
      if(!data.loop){el.pause();return;}
    }else seek(Math.max(0,t));
    if(gain.current)gain.current.gain.value=data.gain*Math.max(0,Math.min(1,fade?t/fade:1,out?(data.length-t)/out:1));
    frame.current=requestAnimationFrame(syncPlayback);
  }
  useLayoutEffect(()=>{
    const el=ref.current;
    seek(0);
    play(false);
    return ()=>{
      el?.pause();
      cancelAnimationFrame(frame.current);
      if(gain.current)void (gain.current.context as AudioContext).close();
      gain.current=null;
    };
  },[asset?.url]);
  useLayoutEffect(()=>{
    const el=ref.current;
    if (!el) return;
    el.pause();
    seek(0);
  },[data.offset,data.speed,data.length]);
  const [progress, seek] = useState(0),
    [playing, play] = useState(false);
  return (
    <MediaShell
      id={id}
      title={data.draft ? data.draft.mode + " · 草稿" : data.name || data.role}
      selected={selected}
      width={250}
      dotClass={asset ? "bg-success" : "bg-fg-3"}

    >
      {asset ? (
        <div className="fm fm-sound nodrag" data-role={data.role} draggable onDragStart={(e) => e.dataTransfer.setData("application/film", id)}>
          <audio
            key={asset.url}
            ref={ref}
            preload="none"
            src={asset.url}
            onPlay={()=>{ play(true);cancelAnimationFrame(frame.current);syncPlayback(); }}
            onPause={()=>{play(false);cancelAnimationFrame(frame.current)}}
            onEnded={e=>{seek(0); if(data.loop){e.currentTarget.currentTime=data.offset;void e.currentTarget.play().catch(()=>play(false));}}}
          />
          <button
            aria-label={playing ? "暂停试听" : "试听音频"}
            onClick={() => {
              const a = ref.current!;
              if (playing) return a.pause();
              takePlayback();
              if(!gain.current){
                const context=new AudioContext();
                gain.current=context.createGain();
                context.createMediaElementSource(a).connect(gain.current).connect(context.destination);
              }
              void (gain.current.context as AudioContext).resume();
              gain.current.gain.value=data.fade?0:data.gain;
              a.preservesPitch=false;
              a.playbackRate = data.speed;
              a.currentTime = data.offset + progress * data.speed;
              void a.play().catch(() => play(false));
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <div className="fm-scrub">
            <div style={{width:Math.max(100,(asset.durationMs??0)/10/(data.length*data.speed))+"%",marginLeft:-100*data.offset/(data.length*data.speed)+"%"}} className="fm-signal"><Wave values={data.peaks} /></div>
            <span style={{left:progress/data.length*100+"%"}}/>
            <input
              aria-label="试听进度"
              type="range"
              value={progress}
              max={data.length}
              step={0.01}
              onChange={(e) => {
                seek(+e.target.value);
                ref.current!.currentTime = data.offset + +e.target.value * data.speed;
              }}
            />
          </div>
          <small>{stamp(playing ? progress : data.length)}</small>
        </div>
      ) : (
        <button className="fm-empty nodrag">
          <AudioLines size={19} />
          {data.versions.length ? "读取音频 · 点击编辑" : data.draft?.forms.length ? "继续创作" : "等待生成"}
        </button>
      )}
      <Out port="audio" />
    </MediaShell>
  );
}
function MovieNode({ id, data, selected }: NodeProps<FlowNode & { type: "movie" }>) {
  const { media, film } = useCanvas();
  const shots = data.clips.filter((c) => c.kind === "画面"),
    cover = media.get(shots[0]?.result ?? "");
  return (
    <MediaShell
      id={id}
      selected={selected}
      width={246}
      title={"成片 · " + stamp(shots.reduce((t, c) => t + c.length, 0))}
      dotClass={cover ? "bg-success" : "bg-fg-3"}
      toolbar={
        <>
          <button className={barBtn} onClick={() => film(id)}>
            快速合成
          </button>
          <button className={barBtn} onClick={() => film(id, "mini")}>
            时间线
          </button>
          <button className={barBtn} onClick={() => film(id, "export")}>
            导出
          </button>
        </>
      }
    >
      <InPorts
        ports={[
          { port: "image", top: "30%" },
          { port: "video", top: "50%" },
          { port: "audio", top: "70%" },
        ]}
      />
      <button className="fm-cover nodrag" aria-label={cover ? "预览成片" : "快速合成"} onClick={() => film(id, "quick", !!cover)}>
        {cover ? (
          <>
            {cover.type === "image" || cover.posterUrl ? (
              <img src={cover.posterUrl || cover.url} alt="" />
            ) : (
              <video src={cover.url} muted preload="metadata" />
            )}
            <Play />
          </>
        ) : (
          <>
            <Clapperboard />
            添加画面与声音
          </>
        )}
      </button>
    </MediaShell>
  );
}
export const nodeTypes = {
  audio:AudioNode,movie:MovieNode,
  media:MediaNode,
  product: ProductNode,
  template: TemplateNode,
  prompt: PromptNode,
  image: ImageNode,
  generate: GenerateNode,
  edit: EditNode,
  video: VideoNode,
  export: ExportNode,
};
