"use client";

import { EDIT_META, UPSCALE_FACTORS } from "@feiai/core/edit-ops";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUp,
  Plus,
  ChevronDown,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Package,
  RemoveFormatting,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import { toast } from "../toast";
import { QuickSkills } from "../library/skills";
import { renderPrompt } from "@/lib/library";
import { useMemo, useRef, useState } from "react";
import { ProductThumb } from "@/components/product-thumb";
import { TemplateSwatch } from "@/components/template-swatch";
import type { ModelView, ProductView, TemplateView } from "@/lib/types";
import { useCanvas, type RunInfo } from "./context";
import {
  CANVAS_EDIT_OPS,
  DEFAULT_EXPAND,
  EXPAND_PRESETS,
  MAX_COUNT,
  MAX_VIDEO_COUNT,
  RATIOS,
  VIDEO_DURATIONS,
  type CanvasEditOp,
  type EditNodeData,
  type FlowNode,
  type GenerateNodeData,
  type ImageNodeData,
  type ProductNodeData,
  type PromptNodeData,
  type Ratio,
  type TemplateNodeData,
  type VideoNodeData,
} from "./graph";

const EDIT_ICONS: Record<CanvasEditOp, LucideIcon> = {
  outpaint: Maximize2,
  upscale: ZoomIn,
  instruct: Wand2,
  remove_text: RemoveFormatting,
  cutout: Scissors,
};

const RATIO_SPECS: { id: Ratio; platform: string; bw: number; bh: number }[] = [
  { id: "1:1", platform: "淘宝/天猫", bw: 15, bh: 15 },
  { id: "3:4", platform: "小红书", bw: 12, bh: 16 },
  { id: "9:16", platform: "抖店/视频", bw: 10, bh: 18 },
  { id: "16:9", platform: "横版海报", bw: 18, bh: 10 },
];

const COUNTS = [1, 2, MAX_COUNT];
const VIDEO_COUNTS = Array.from({ length: MAX_VIDEO_COUNT }, (_, i) => i + 1);

/**
 * 沉浸画布节点就近悬浮操作台（与首页 2-Zone 极简创作框 100% 同源设计）：
 * - 上半区：紧凑参考缩略图 + 无边框多行输入框 + 放大编辑 / 画布参考 / 收起图标
 * - 下半区：模型 / 风格 / 比例与数量 统一 Radix 向上弹层（零横滑滚轮、零原生 select）+ 点数消耗 + 纯白圆形 ↑ 运行按钮
 */
export function CanvasContextDock({
  startWithSkill,
  node,
  products,
  productById,
  templates,
  templateById,
  models,
  inputsOf,
  update,
  onPickTemplateForGen,
  run,
  submitting,
  exportCount,
  openExport,
  pickImage,
  uploadImage,
  locked,
  onToggleSelectMode,
  onClose,
}: {
  startWithSkill: boolean;
  node: FlowNode;
  products: ProductView[];
  productById: Map<string, ProductView>;
  templates: TemplateView[];
  templateById: Map<string, TemplateView>;
  models: ModelView[];
  inputsOf: (id: string) => RunInfo;
  update: (id: string, patch: Partial<FlowNode["data"]>) => void;
  onPickTemplateForGen: (genNodeId: string, templateId: string | undefined) => void;
  run: (id: string) => void;
  submitting: Set<string>;
  exportCount: (id: string) => number;
  openExport: (id: string) => void;
  pickImage: (id: string) => void;
  uploadImage: (id: string, file: File) => Promise<void>;
  locked: boolean;
  onToggleSelectMode: (nodeId: string) => void;
  onClose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [quick, setQuick] = useState(startWithSkill);
  const { attach, referenceEdges, editReference } = useCanvas();
  const [expanded, setExpanded] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [styleOpen, setStyleOpen] = useState(false);
  const [paramsOpen, setParamsOpen] = useState(false);
  const [skuSearch, setSkuSearch] = useState("");

  const activeProducts = useMemo(() => {
    const q = skuSearch.trim().toLowerCase();
    return products.filter(
      (p) =>
        (!p.archived || (node.type === "product" && (node.data as ProductNodeData).productId === p.id)) &&
        (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)),
    );
  }, [products, skuSearch, node]);

  const whiteBgTpls = useMemo(() => templates.filter((t) => !t.archived && t.tool === "white_bg"), [templates]);
  const sceneTpls = useMemo(() => templates.filter((t) => !t.archived && t.tool === "scene"), [templates]);
  const videoTpls = useMemo(() => templates.filter((t) => !t.archived && t.tool === "video"), [templates]);

  const shellCls = "dock-surface glass fade-in pointer-events-auto relative w-full rounded-[22px] p-3 text-fg";

  const closeBtn = (
    <button
      type="button"
      onClick={onClose}
      aria-label="收起操作台"
      title="收起操作台"
      className="grid size-7 shrink-0 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-hover hover:text-fg"
    >
      <X className="size-3.5" strokeWidth={2} />
    </button>
  );

  // 1. 商品输入节点（可搜索 2 列网格，无尴尬横滑）
  if (node.type === "product") {
    const d = node.data as ProductNodeData;
    return (
      <div className={shellCls}>
        <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Package className="size-3.5 text-accent" strokeWidth={1.85} />
            <span className="font-semibold">选择商品档案</span>
          </div>
          <div className="flex items-center gap-1.5">
            {products.length > 4 && (
              <label className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 size-3 text-fg-3" />
                <input
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="搜名称或 SKU"
                  className="h-7 w-36 rounded-full border border-border bg-card pr-2.5 pl-7 text-[11px] text-fg outline-none placeholder:text-fg-3"
                />
              </label>
            )}
            {closeBtn}
          </div>
        </div>
        <div className="thin-scroll grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto">
          {activeProducts.map((p) => {
            const active = d.productId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => update(node.id, { productId: p.id })}
                className={`flex items-center gap-2 rounded-xl border p-1.5 text-left transition-colors ${
                  active ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                }`}
              >
                <ProductThumb product={p} className="size-9 shrink-0 rounded-lg" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{p.name}</div>
                  <div className="truncate font-mono text-[10.5px] text-fg-3">{p.sku}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // 2. 风格模板节点（分组网格，无横滑）
  if (node.type === "template") {
    const d = node.data as TemplateNodeData;
    return (
      <div className={shellCls}>
        <div className="mb-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <Layers className="size-3.5 text-accent" strokeWidth={1.85} />
            <span className="font-semibold">选择风格模板</span>
          </div>
          {closeBtn}
        </div>
        <div className="thin-scroll max-h-48 space-y-2.5 overflow-y-auto">
          {whiteBgTpls.length > 0 && (
            <div>
              <div className="mb-1 text-[10.5px] text-fg-3">白底棚拍</div>
              <div className="grid grid-cols-2 gap-1.5">
                {whiteBgTpls.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => update(node.id, { templateId: t.id })}
                    className={`flex items-center gap-2 rounded-xl border p-1.5 text-left transition-colors ${
                      d.templateId === t.id ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                    }`}
                  >
                    <TemplateSwatch template={t} className="size-7 shrink-0 rounded-lg" />
                    <span className="truncate text-xs font-medium">{t.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {sceneTpls.length > 0 && (
            <div>
              <div className="mb-1 text-[10.5px] text-fg-3">电商场景</div>
              <div className="grid grid-cols-3 gap-1.5">
                {sceneTpls.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => update(node.id, { templateId: t.id })}
                    className={`flex items-center gap-1.5 rounded-xl border p-1.5 text-left transition-colors ${
                      d.templateId === t.id ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                    }`}
                  >
                    <TemplateSwatch template={t} className="size-7 shrink-0 rounded-lg" />
                    <span className="truncate text-[11px] font-medium">{t.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {videoTpls.length > 0 && (
            <div>
              <div className="mb-1 text-[10.5px] text-fg-3">视频运镜</div>
              <div className="grid grid-cols-2 gap-1.5">
                {videoTpls.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => update(node.id, { templateId: t.id })}
                    className={`rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                      d.templateId === t.id ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                    }`}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 3. 提示词节点
  if (node.type === "prompt") {
    const d = node.data as PromptNodeData;
    return (
      <div className={shellCls}>
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="font-semibold">可复用提示词</span>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-fg-3 tabular-nums">{d.text.length}/2000</span>
            {closeBtn}
          </div>
        </div>
        <textarea
          value={d.text}
          maxLength={2000}
          rows={3}
          onChange={(e) => update(node.id, { text: e.target.value })}
          placeholder="输入品牌通用视觉调性，例如：极简商业杂志光影，顶部留白 25%…"
          className="w-full resize-none rounded-xl bg-transparent text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3"
        />
      </div>
    );
  }

  // 4. 图片参考节点
  if (node.type === "image") {
    const d = node.data as ImageNodeData;
    return (
      <div className={shellCls}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <ImageIcon className="size-3.5 text-accent" strokeWidth={1.85} />
            <span className="font-semibold">参考图片</span>
            <span className="text-fg-3">{d.ref ? "已载入，可拖线给下游节点" : "上传或从资产挑选"}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
              本地上传
            </button>
            <button
              type="button"
              onClick={() => pickImage(node.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-pill px-3 text-xs font-medium text-fg-2 hover:bg-hover hover:text-fg"
            >
              <ImageIcon className="size-3.5" />
              资产选图
            </button>
            {d.ref && (
              <button
                type="button"
                onClick={() => update(node.id, { ref: undefined })}
                className="grid size-8 place-items-center rounded-full border border-border bg-pill text-fg-3 hover:bg-hover hover:text-danger"
                title="移除图片"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
            {closeBtn}
          </div>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            setUploading(true);
            try {
              await uploadImage(node.id, f);
            } finally {
              setUploading(false);
            }
          }}
        />
      </div>
    );
  }

  // 5. 多平台导出节点
  if (node.type === "export") {
    const n = exportCount(node.id);
    return (
      <div className={shellCls}>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <Download className="size-3.5 text-accent" strokeWidth={1.85} />
            <span className="font-semibold">多平台打包导出</span>
            <span className="text-fg-3">{n ? `已就绪 ${n} 项，按 SKU 自动分目录` : "请先连入上游生成或精修节点"}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={n === 0}
              onClick={() => openExport(node.id)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:opacity-35"
            >
              <Download className="size-3.5" />
              打包导出 {n ? `(${n})` : ""}
            </button>
            {closeBtn}
          </div>
        </div>
      </div>
    );
  }

  // 6. 精修节点（2-Zone 统一风格）
  if (node.type === "edit") {
    const d = node.data as EditNodeData;
    const info = inputsOf(node.id);
    const meta = EDIT_META[d.op];
    const opModels = models.filter((m) => m.tools.includes("edit") && m.editOps?.includes(d.op));
    const preset = EXPAND_PRESETS.find((p) => JSON.stringify(p.expand) === JSON.stringify(d.expand ?? DEFAULT_EXPAND))?.id ?? "custom";
    const busy = submitting.has(node.id);

    return (
      <div className={shellCls}>
        <div className="flex items-start justify-between gap-2 pb-2.5">
          {meta.prompt !== "none" ? (
            <textarea
              rows={2}
              value={d.prompt ?? ""}
              onChange={(e) => update(node.id, { prompt: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !locked) {
                  e.preventDefault();
                  run(node.id);
                }
              }}
              placeholder={d.op === "instruct" ? "描述你想如何修改画面，例如：背景换成落日海边…" : "可选：描述扩图延展区域的画面内容…"}
              className="w-full resize-none bg-transparent text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3"
            />
          ) : (
            <div className="py-1 text-xs text-fg-2">
              <span className="font-semibold text-fg">{meta.label}</span>
              <span className="ml-2 text-fg-3">{info.problems[0] ?? meta.hint}</span>
            </div>
          )}
          {closeBtn}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center gap-0.5 rounded-full bg-pill p-0.5">
              {CANVAS_EDIT_OPS.map((op) => {
                const OpIcon = EDIT_ICONS[op];
                return (
                  <button
                    key={op}
                    type="button"
                    onClick={() => update(node.id, { op, modelKey: undefined })}
                    className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                      d.op === op ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                    }`}
                  >
                    <OpIcon className="size-3" />
                    {EDIT_META[op].label}
                  </button>
                );
              })}
            </div>

            {d.op === "upscale" && (
              <div className="inline-flex items-center gap-0.5 rounded-full bg-pill p-0.5">
                {UPSCALE_FACTORS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => update(node.id, { scale: f })}
                    className={`h-7 rounded-full px-2.5 text-[11px] font-medium ${
                      (d.scale ?? 2) === f ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                    }`}
                  >
                    {f}×
                  </button>
                ))}
              </div>
            )}

            {d.op === "outpaint" && (
              <Popover.Root>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-7.5 items-center gap-1 rounded-full bg-pill px-3 text-[11px] font-medium text-fg-2 hover:bg-hover hover:text-fg"
                  >
                    <span>{EXPAND_PRESETS.find((p) => p.id === preset)?.label ?? "扩图方向"}</span>
                    <ChevronDown className="size-3 opacity-60" />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    side="top"
                    align="start"
                    sideOffset={10}
                    className="fade-in z-50 w-52 rounded-2xl border border-border bg-elevated p-1.5 shadow-float"
                  >
                    {EXPAND_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => update(node.id, { expand: p.expand })}
                        className={`flex h-8 w-full items-center rounded-xl px-2.5 text-left text-xs transition-colors hover:bg-hover ${
                          preset === p.id ? "bg-pill-active font-semibold text-fg" : "text-fg-2"
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )}

            {opModels.length > 1 && (
              <Popover.Root open={modelOpen} onOpenChange={setModelOpen}>
                <Popover.Trigger asChild>
                  <button
                    type="button"
                    className="inline-flex h-7.5 items-center gap-1 rounded-full bg-pill px-2.5 text-[11px] font-medium text-fg hover:bg-hover"
                  >
                    <Sparkles className="size-3 text-accent" />
                    <span className="max-w-[120px] truncate">
                      {opModels.find((m) => info.model && m.providerId === info.model.providerId && m.id === info.model.id)?.name ??
                        info.model?.id ??
                        "模型"}
                    </span>
                    <ChevronDown className="size-3 opacity-60" />
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    side="top"
                    align="start"
                    sideOffset={10}
                    className="fade-in z-50 w-64 rounded-2xl border border-border bg-elevated p-1.5 shadow-float"
                  >
                    {opModels.map((m) => {
                      const key = `${m.providerId}::${m.id}`;
                      const cur = info.model && `${info.model.providerId}::${info.model.id}` === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => {
                            update(node.id, { modelKey: key });
                            setModelOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs hover:bg-hover ${
                            cur ? "bg-pill-active font-semibold text-fg" : "text-fg-2"
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          <span className="shrink-0 text-[11px] text-fg-3">{m.creditsPerImage ? `${m.creditsPerImage}点` : "免费"}</span>
                        </button>
                      );
                    })}
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-fg-2 tabular-nums">
              <Sparkles className="size-3 text-accent" />
              {info.total}
            </span>
            <button
              type="button"
              disabled={locked || busy || info.problems.length > 0}
              onClick={() => run(node.id)}
              aria-label="运行精修"
              title={locked ? "选参考中已锁定" : (info.problems[0] ?? `消耗 ${info.total} 点运行精修`)}
              className="grid size-8.5 place-items-center rounded-full bg-cta-bg text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
            >
              {locked ? (
                <Lock className="size-3.5" />
              ) : busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ArrowUp className="size-4" strokeWidth={2.2} />
              )}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // 7. 生成 & 视频节点：100% 首页同源 2-Zone 极简创作 Dock
  const isVid = node.type === "video";
  const d = node.data as GenerateNodeData | VideoNodeData;
  const video = isVid ? (d as VideoNodeData) : null;
  const info = inputsOf(node.id);
  const toolModels = models.filter((m) => m.tools.includes(info.tool));
  const filteredModels = modelSearch.trim()
    ? toolModels.filter((m) => `${m.name} ${m.providerName}`.toLowerCase().includes(modelSearch.trim().toLowerCase()))
    : toolModels;
  const linkedProd = info.productId ? productById.get(info.productId) : undefined;
  const activeTpl = info.templateId ? templateById.get(info.templateId) : undefined;
  const busy = submitting.has(node.id);

  return (
    <div className={shellCls}>
      {/* Zone 1: 紧凑参考缩略图 + 无边框多行输入框 + 右上工具（画布参考 / 放大编辑 / 收起） */}
      <div className="flex items-start gap-2.5 pb-2.5">
        <div className="cv-inputs">
          {linkedProd && (
            <button title={linkedProd.name} className="cv-thumb" onClick={() => attach(node.id, "product")}>
              <ProductThumb product={linkedProd} className="size-full" />
              <small>商品</small>
            </button>
          )}
          {referenceEdges(node.id).map((edge, i) => {
            return (
              <Popover.Root key={edge.id}>
                <Popover.Trigger asChild>
                  <button aria-label={`参考图 ${i + 1}`} className="cv-thumb">
                    {edge.url ? <img src={edge.url} alt="" /> : <ImageIcon size={15} />}
                    <small>{isVid ? "首帧" : (edge.purpose ?? `参考${i + 1}`)}</small>
                  </button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content className="glass cv-choices" sideOffset={6}>
                    {edge.bound && <small className="px-2 text-fg-3">按当前商品匹配角度</small>}
                    {!isVid && !edge.bound &&
                      (["商品主体", "风格", "构图", "场景"] as const).map((p) => (
                        <Popover.Close key={p} onClick={() => editReference(edge.id, p)}>
                          {p}
                        </Popover.Close>
                      ))}
                    <Popover.Close onClick={() => editReference(edge.id, null)}>移除引用</Popover.Close>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            );
          })}
          <Popover.Root>
            <Popover.Trigger className="cv-add" aria-label="添加创作素材">
              <Plus size={16} />
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content className="glass cv-choices" sideOffset={8}>
                <Popover.Close onClick={() => attach(node.id, "product")}>选择商品</Popover.Close>
                <Popover.Close onClick={() => attach(node.id, "upload")}>上传图片</Popover.Close>
                <Popover.Close onClick={() => onToggleSelectMode(node.id)}>从画布引用</Popover.Close>
                <Popover.Close onClick={() => attach(node.id, "asset")}>从资产中心选择</Popover.Close>
                <Popover.Close onClick={() => setQuick(true)}>使用技能</Popover.Close>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {d.skill && (
            <button className="cv-skill" title={d.skill.prompt} onClick={() => update(node.id, { skill: undefined })}>
              <Sparkles size={12} />
              {d.skill.name}
              <X size={12} />
            </button>
          )}
          <textarea
            rows={expanded ? 5 : 2}
            value={d.prompt ?? ""}
            onChange={(e) => update(node.id, { prompt: e.target.value })}
            onKeyDown={(e) => {
              if (
                !e.nativeEvent.isComposing &&
                !e.ctrlKey &&
                !e.metaKey &&
                (e.key === "/" || e.key === "@") &&
                (!e.currentTarget.selectionStart || /\s/.test(e.currentTarget.value[e.currentTarget.selectionStart - 1] ?? ""))
              ) {
                e.preventDefault();
                if (e.key === "/") setQuick(true);
                else onToggleSelectMode(node.id);
                return;
              }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !locked) {
                e.preventDefault();
                run(node.id);
              }
            }}
            placeholder={
              isVid
                ? "描述画面里的运动与运镜，例如：缓慢推镜，杯口升腾微热气，窗外光斑微动…"
                : "描述你想生成的画面，例如：清晨侧逆光，原木桌面自然投影，顶部留白方便排版…"
            }
            className="thin-scroll max-h-40 min-w-0 flex-1 resize-none bg-transparent pt-0.5 text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3"
          />
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <QuickSkills
            canvas
            templates={templates}
            open={quick}
            setOpen={setQuick}
            insert={(v) => update(node.id, { prompt: [d.prompt, v].filter(Boolean).join("，") })}
            choose={(s) => {
              if ((s.tool === "video") !== isVid) {
                toast.error(isVid ? "请选择视频技能" : "请选择图片技能");
                return;
              }
              update(node.id, {
                skill: { name: s.name, prompt: renderPrompt(s) },
                ratio: s.ratio,
                ...(toolModels.some((m) => m.providerId + "::" + m.id === s.model) ? { modelKey: s.model } : {}),
                ...(isVid ? { duration: s.duration } : {}),
              });
            }}
          />
          <button
            type="button"
            onClick={() => onToggleSelectMode(node.id)}
            title="从画布选择参考图 (@)"
            aria-label="画布参考 / 标记"
            className={`grid size-7 place-items-center rounded-lg transition-colors ${
              locked ? "bg-[#2563eb]/25 text-[#60a5fa]" : "text-fg-3 hover:bg-hover hover:text-fg"
            }`}
          >
            <Target className="size-3.5" strokeWidth={1.85} />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? "还原输入框大小" : "放大编辑提示词"}
            aria-label={expanded ? "还原输入框大小" : "放大编辑提示词"}
            className="grid size-7 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-hover hover:text-fg"
          >
            {expanded ? <Minimize2 className="size-3.5" strokeWidth={1.85} /> : <Maximize2 className="size-3.5" strokeWidth={1.85} />}
          </button>
          {closeBtn}
        </div>
      </div>

      {/* Zone 2: 首页同款单行胶囊控制条（向上 Radix Popover，零横滑滚轮） + 点数 + 纯白圆形 ↑ */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* 模型选择 Popover（单选即关，纵向列表 + 搜索） */}
          <Popover.Root open={modelOpen} onOpenChange={setModelOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="inline-flex h-7.5 items-center gap-1.5 rounded-full bg-pill px-2.5 text-xs font-medium text-fg transition-colors hover:bg-hover"
              >
                <Sparkles className="size-3 shrink-0 text-accent" strokeWidth={2} />
                <span className="max-w-[136px] truncate">
                  {toolModels.find((m) => info.model && m.providerId === info.model.providerId && m.id === info.model.id)?.name ??
                    info.model?.id ??
                    "选择模型"}
                </span>
                <ChevronDown className="size-3 shrink-0 opacity-60" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content side="top" align="start" sideOffset={10} className="glass fade-in z-50 w-72 rounded-2xl p-2 text-xs text-fg">
                <div className="mb-1.5 flex items-center justify-between px-2 pt-0.5">
                  <span className="font-semibold">选择模型</span>
                  <span className="text-[10.5px] text-fg-3">选中即关</span>
                </div>
                {toolModels.length > 4 && (
                  <label className="relative mb-1.5 flex items-center px-1">
                    <Search className="pointer-events-none absolute left-3.5 size-3 text-fg-3" />
                    <input
                      value={modelSearch}
                      onChange={(e) => setModelSearch(e.target.value)}
                      placeholder="搜索模型名称…"
                      className="h-7 w-full rounded-xl border border-border bg-card pr-2.5 pl-7 text-[11px] outline-none placeholder:text-fg-3"
                    />
                  </label>
                )}
                <div className="thin-scroll max-h-60 space-y-0.5 overflow-y-auto">
                  {filteredModels.map((m) => {
                    const key = `${m.providerId}::${m.id}`;
                    const active = info.model && `${info.model.providerId}::${info.model.id}` === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          update(node.id, { modelKey: key });
                          setModelOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-hover ${
                          active ? "bg-pill-active text-fg" : "text-fg-2"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-fg">{m.name}</div>
                          <div className="truncate text-[10.5px] text-fg-3">{m.providerName}</div>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-fg-2 tabular-nums">
                          {m.creditsPerImage}点/{isVid ? "秒" : "张"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          {/* 风格模板 Popover（2 列白底 + 3 列场景视觉网格，彻底告别横滑滚轮） */}
          <Popover.Root open={styleOpen} onOpenChange={setStyleOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors hover:bg-hover ${
                  activeTpl ? "bg-pill-active text-fg" : "bg-pill text-fg-2"
                }`}
              >
                <span className="max-w-[116px] truncate">{activeTpl ? `风格 · ${activeTpl.name}` : isVid ? "运镜预设" : "风格"}</span>
                <ChevronDown className="size-3 shrink-0 opacity-60" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content side="top" align="start" sideOffset={10} className="glass fade-in z-50 w-80 rounded-2xl p-3 text-xs text-fg">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="font-semibold">{isVid ? "视频运镜预设" : "选择风格模板"}</span>
                  {activeTpl && (
                    <button
                      type="button"
                      onClick={() => {
                        onPickTemplateForGen(node.id, undefined);
                        setStyleOpen(false);
                      }}
                      className="text-[11px] text-fg-3 hover:text-fg"
                    >
                      清除风格
                    </button>
                  )}
                </div>

                {isVid ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    {videoTpls.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          onPickTemplateForGen(node.id, t.id);
                          setStyleOpen(false);
                        }}
                        className={`rounded-xl border p-2.5 text-left transition-colors hover:bg-hover ${
                          activeTpl?.id === t.id ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2"
                        }`}
                      >
                        <div className="truncate font-medium text-fg">{t.name}</div>
                        <div className="mt-0.5 text-[10.5px] text-fg-3">视频运镜</div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="thin-scroll max-h-72 space-y-3 overflow-y-auto">
                    {whiteBgTpls.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] text-fg-3">白底棚拍</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {whiteBgTpls.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                onPickTemplateForGen(node.id, t.id);
                                setStyleOpen(false);
                              }}
                              className={`flex items-center gap-2 rounded-xl border p-1.5 text-left transition-colors hover:bg-hover ${
                                activeTpl?.id === t.id ? "border-fg bg-pill-active" : "border-border bg-card"
                              }`}
                            >
                              <TemplateSwatch template={t} className="size-7 shrink-0 rounded-lg" />
                              <span className="truncate text-xs font-medium text-fg">{t.name}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {sceneTpls.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] text-fg-3">电商场景</div>
                        <div className="grid grid-cols-3 gap-2">
                          {sceneTpls.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                onPickTemplateForGen(node.id, t.id);
                                setStyleOpen(false);
                              }}
                              className="text-left"
                            >
                              <TemplateSwatch
                                template={t}
                                className={`aspect-square w-full rounded-xl border-2 ${activeTpl?.id === t.id ? "border-fg" : "border-transparent"}`}
                              />
                              <div className={`mt-1 truncate text-[11px] ${activeTpl?.id === t.id ? "font-semibold text-fg" : "text-fg-2"}`}>
                                {t.name}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          {/* 合并参数 Popover（多参数连调保持展开，点「完成」关闭，100% 对齐首页规则） */}
          <Popover.Root open={paramsOpen} onOpenChange={setParamsOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="inline-flex h-7.5 items-center gap-1.5 rounded-full bg-pill px-2.5 text-xs font-medium text-fg-2 tabular-nums transition-colors hover:bg-hover hover:text-fg"
              >
                <SlidersHorizontal className="size-3 opacity-70" />
                <span>
                  {d.ratio} · {isVid && video ? `${video.duration}s · ` : ""}
                  {d.count}
                  {isVid ? "条" : "张"}
                </span>
                <ChevronDown className="size-3 opacity-60" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content side="top" align="start" sideOffset={10} className="glass fade-in z-50 w-76 rounded-2xl p-3.5 text-xs text-fg">
                <div className="mb-3 flex items-center justify-between">
                  <span className="font-semibold">尺寸与生成参数</span>
                  <button
                    type="button"
                    onClick={() => setParamsOpen(false)}
                    className="h-6 rounded-full bg-cta-bg px-2.5 text-[11px] font-semibold text-cta-fg transition-opacity hover:opacity-90"
                  >
                    完成
                  </button>
                </div>

                {/* 4 宫格比例线框 */}
                <div className="grid grid-cols-4 gap-1.5">
                  {RATIO_SPECS.map((spec) => {
                    const active = d.ratio === spec.id;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => update(node.id, { ratio: spec.id })}
                        className={`flex flex-col items-center gap-1 rounded-xl border py-2 transition-colors ${
                          active ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                        }`}
                      >
                        <span className="grid h-5 place-items-center">
                          <span
                            className={`rounded-[3px] border-[1.5px] ${active ? "border-fg" : "border-fg-3"}`}
                            style={{ width: spec.bw, height: spec.bh }}
                          />
                        </span>
                        <span className="text-[11px] font-semibold tabular-nums">{spec.id}</span>
                        <span className="text-[9.5px] text-fg-3">{spec.platform}</span>
                      </button>
                    );
                  })}
                </div>

                {/* 数量 / 时长 / 模型原声 */}
                {isVid && video ? (
                  <div className="mt-3 space-y-2 border-t border-line pt-3">
                    <div className="grid grid-cols-2 gap-1.5">
                      {VIDEO_DURATIONS.map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => update(node.id, { duration: sec })}
                          className={`h-8 rounded-xl border font-medium transition-colors ${
                            video.duration === sec ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                          }`}
                        >
                          {sec} 秒视频
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="grid grid-cols-2 gap-1 rounded-xl bg-pill p-0.5">
                        <button
                          type="button"
                          onClick={() => update(node.id, { audio: true })}
                          className={`inline-flex h-7 items-center justify-center gap-1 rounded-lg text-[11px] font-medium ${
                            video.audio ? "bg-pill-active text-fg" : "text-fg-3"
                          }`}
                        >
                          <Volume2 className="size-3" />
                          模型原声
                        </button>
                        <button
                          type="button"
                          onClick={() => update(node.id, { audio: false })}
                          className={`h-7 rounded-lg text-[11px] font-medium ${!video.audio ? "bg-pill-active text-fg" : "text-fg-3"}`}
                        >
                          静音
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1 rounded-xl bg-pill p-0.5">
                        {VIDEO_COUNTS.map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => update(node.id, { count: n })}
                            className={`h-7 rounded-lg text-[11px] font-medium ${d.count === n ? "bg-pill-active text-fg" : "text-fg-3"}`}
                          >
                            {n} 条
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 border-t border-line pt-3">
                    <div className="grid grid-cols-3 gap-1.5">
                      {COUNTS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => update(node.id, { count: n })}
                          className={`h-8 rounded-xl border font-medium transition-colors ${
                            d.count === n ? "border-fg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover"
                          }`}
                        >
                          {n} 张
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>

        {/* 右侧：清晰消耗点数（含上游提示） + 纯白圆形 ↑ 运行按钮 */}
        <div className="flex items-center gap-2">
          <span
            className="inline-flex items-center gap-1 text-xs font-semibold text-fg-2 tabular-nums"
            title={info.upstream ? `包含上游 ${info.upstream} 个未运行节点，共消耗 ${info.total} 点` : `本次运行消耗 ${info.total} 点`}
          >
            {info.upstream > 0 && <span className="text-[10.5px] font-normal text-fg-3">含上游 ·</span>}
            <Sparkles className="size-3 text-accent" strokeWidth={2} />
            <span>{info.total} 点</span>
          </span>
          <button
            type="button"
            disabled={locked || busy || info.problems.length > 0}
            onClick={() => run(node.id)}
            aria-label={locked ? "选参考中已锁定" : "运行此节点"}
            title={locked ? "画布参考状态锁开启中，按 ESC 退出" : (info.problems[0] ?? `消耗 ${info.total} 点运行此节点 (Ctrl/⌘ + Enter)`)}
            className="grid size-8.5 shrink-0 place-items-center rounded-full bg-cta-bg text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
          >
            {locked ? (
              <Lock className="size-3.5" />
            ) : busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ArrowUp className="size-4" strokeWidth={2.2} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
