"use client";

import { EDIT_META, MAX_UPSCALE_SIDE, UPSCALE_FACTORS, editOutputSize, expandIsEmpty, expandToRatio, type Expand } from "@feiai/core/edit-ops";
import * as Popover from "@radix-ui/react-popover";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Download,
  Eraser,
  Loader2,
  Maximize2,
  Paintbrush,
  RemoveFormatting,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Star,
  Trash2,
  Undo2,
  Wand2,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { api, apiForm } from "@/lib/client";
import { editSourceParam } from "@/lib/edit-source";
import type { EditHistoryView, EditImageView, EditOpName, ModelView, TaskView } from "@/lib/types";
import { SourcePicker, type RecentImage } from "./source-picker";
import { Stage, type BrushTool, type MaskHandle } from "./stage";

const OPS: { op: EditOpName; short: string; icon: LucideIcon }[] = [
  { op: "erase", short: "消除", icon: Eraser },
  { op: "inpaint", short: "重绘", icon: Paintbrush },
  { op: "outpaint", short: "扩图", icon: Maximize2 },
  { op: "upscale", short: "超清", icon: ZoomIn },
  { op: "instruct", short: "改图", icon: Wand2 },
  { op: "remove_text", short: "去字", icon: RemoveFormatting },
  { op: "cutout", short: "抠图", icon: Scissors },
];

const RATIOS: { label: string; value: number }[] = [
  { label: "1:1", value: 1 },
  { label: "3:4", value: 3 / 4 },
  { label: "4:3", value: 4 / 3 },
  { label: "9:16", value: 9 / 16 },
  { label: "16:9", value: 16 / 9 },
];

const PLACEHOLDER: Partial<Record<EditOpName, string>> = {
  inpaint: "涂抹的区域想换成什么，例如「一盆极简绿植」「原木托盘」…",
  instruct: "直接描述如何修改画面，例如「背景换成清晨海边日落光影」「把杯身换成哑光墨绿色」…",
  outpaint: "可选：补充延展出来的场景画面，例如「自然延伸大理石台面与百叶窗光影」…",
};

const OP_SUPPORT: Record<EditOpName, string> = {
  erase: "支持百炼 wanx2.1-imageedit、OpenAI gpt-image",
  inpaint: "支持百炼 wanx2.1-imageedit、OpenAI gpt-image",
  outpaint: "支持百炼 wanx2.1-imageedit、OpenAI gpt-image",
  upscale: "支持百炼 wanx2.1-imageedit",
  instruct: "支持参考图的出图模型（如 Seedream、Gemini、gpt-image）",
  remove_text: "支持参考图的出图模型均可",
  cutout: "",
};

/** 编辑器里正在看的图（也是下一次精修的原图） */
interface Current extends EditImageView {
  taskId?: string;
}

const modelKey = (m: Pick<ModelView, "providerId" | "id">) => `${m.providerId}::${m.id}`;
const isActive = (t: TaskView) => t.status === "queued" || t.status === "running" || t.status === "blocked";

export function ImageEditor({
  source,
  missing,
  history,
  models,
  recent,
}: {
  source: EditImageView | null;
  missing: boolean;
  history: EditHistoryView | null;
  models: ModelView[];
  recent: RecentImage[];
}) {
  if (!source) return <SourcePicker missing={missing} recent={recent} />;
  return <Editor source={source} history={history} models={models} />;
}

/**
 * 沉浸式精修暗房工作台（以 V3 原型布局为主体）：
 * - 全屏点阵暗房画布（.dot-grid），彻底去除厚重右侧 312px 参数栏
 * - 顶部轻磨砂玻璃栏（返回画布/换图 + 尺寸信息 + 按住对比 + 标星精选 + 下载 + 纯白主 CTA）
 * - 左侧居中悬浮 .glass-sm 7 工具轨
 * - 底部居中悬浮 .dock-surface .glass 上下文操作台（与首页/画布同源，含向上 Radix 模型/张数/自定义边距弹层）
 * - 最底部紧凑版本胶片链（纯白高对比当前态）
 */
function Editor({ source, history, models }: { source: EditImageView; history: EditHistoryView | null; models: ModelView[] }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawReturnTo = searchParams.get("returnTo");
  const returnTo =
    rawReturnTo && /^\/(canvas\/|batch\/|(?:studio|skills|assets)(?:\?|$))/.test(rawReturnTo) ? rawReturnTo : null;
  const origin=returnTo?.startsWith("/skills")?"技能详情":returnTo?.startsWith("/assets")?"作品详情":returnTo?.startsWith("/studio")?returnTo.includes("case=")?"案例":"生成记录":null;
  const isBatchReturn = Boolean(returnTo?.startsWith("/batch/"));
  const returnTitle = searchParams.get("returnTitle") || (isBatchReturn ? "批量审图" : "当前画布");

  const [root] = useState<EditImageView>(history?.root ?? source);
  const [versions, setVersions] = useState<TaskView[]>(history?.versions ?? []);
  const [current, setCurrent] = useState<Current>(() => {
    const t = history?.versions.find((v) => v.results.some((r) => r.id === source.id));
    return { ...source, label: t ? EDIT_META[t.edit!.op].label : source.label, taskId: t?.id };
  });

  const rawOp = searchParams.get("op") as EditOpName | null;
  const requestedOp = rawOp && OPS.some((o) => o.op === rawOp) ? rawOp : null;
  const firstOp = requestedOp ?? OPS.find((o) => models.some((m) => m.editOps.includes(o.op)))?.op ?? "erase";
  const [op, setOp] = useState<EditOpName>(firstOp);
  const [prompts, setPrompts] = useState<Partial<Record<EditOpName, string>>>({});
  const [count, setCount] = useState(2);
  const [chosen, setChosen] = useState<Partial<Record<EditOpName, string>>>({});
  const [ratio, setRatio] = useState<number | "custom">(3 / 4);
  const [custom, setCustom] = useState<Expand>({ top: 0.25, bottom: 0.25, left: 0, right: 0 });
  const [scale, setScale] = useState<number>(2);
  const [tool, setTool] = useState<BrushTool>("brush");
  const [brush, setBrush] = useState(0.06);
  const [strokes, setStrokes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [peeking, setPeeking] = useState(false);
  const [follow, setFollow] = useState<string | null>(null);
  const [starredIds, setStarredIds] = useState<Set<string>>(new Set());
  const [modelOpen, setModelOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);

  const maskRef = useRef<MaskHandle>(null);

  const meta = EDIT_META[op];
  const ActiveOpIcon = OPS.find((o) => o.op === op)!.icon;
  const candidates = models.filter((m) => m.editOps.includes(op));
  const model = candidates.find((m) => modelKey(m) === chosen[op]) ?? candidates[0];
  const n = meta.multi ? count : 1;
  const cost = model ? model.creditsPerImage * n : 0;
  const prompt = prompts[op] ?? "";
  const W = current.width;
  const H = current.height;
  const expand: Expand = ratio === "custom" ? custom : expandToRatio(W || 1, H || 1, ratio);
  const output = W ? editOutputSize(op, W, H, { expand, scale }) : null;

  const sourceOfCurrent = useMemo(() => {
    const t = versions.find((v) => v.id === current.taskId);
    if (!t?.edit) return null;
    if (!t.edit.sourceResultId) return root;
    for (const v of versions) {
      const r = v.results.find((x) => x.id === t.edit!.sourceResultId);
      if (r) return { url: r.url, width: r.width ?? 0, height: r.height ?? 0 };
    }
    return root.kind === "result" && root.id === t.edit.sourceResultId ? root : null;
  }, [versions, current.taskId, root]);

  // 轮询正在进行中的精修任务
  const pendingKey = versions.filter(isActive).map((t) => t.id).join(",");
  useEffect(() => {
    if (!pendingKey) return;
    let stop = false;
    const timer = setInterval(async () => {
      const res = await api<{ tasks: TaskView[] }>(`/api/tasks?ids=${pendingKey}`);
      if (stop || !res.ok) return;
      const fresh = new Map(res.data.tasks.map((t) => [t.id, t]));
      setVersions((list) => list.map((t) => fresh.get(t.id) ?? t));
    }, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [pendingKey]);

  useEffect(() => {
    if (!follow) return;
    const t = versions.find((v) => v.id === follow);
    if (!t || isActive(t)) return;
    setFollow(null);
    const r = t.results[0];
    if (t.status === "succeeded" && r) {
      select(t, r);
      toast.success(`${EDIT_META[t.edit?.op ?? "instruct"].label}已完成`);
    } else if (t.status === "failed") {
      setError(t.error ?? "精修执行失败");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions, follow]);

  function select(t: TaskView | null, r?: { id: string; url: string; width: number | null; height: number | null }) {
    setCompareMode(false);
    setPeeking(false);
    setStrokes(0);
    const qs = returnTo ? `&returnTo=${encodeURIComponent(returnTo)}&returnTitle=${encodeURIComponent(returnTitle)}` : "";
    if (!t || !r) {
      setCurrent({ ...root });
      window.history.replaceState(null, "", `/edit?src=${editSourceParam(root)}${qs}`);
      return;
    }
    setCurrent({ kind: "result", id: r.id, url: r.url, width: r.width ?? 0, height: r.height ?? 0, label: EDIT_META[t.edit!.op].label, taskId: t.id });
    window.history.replaceState(null, "", `/edit?src=result:${r.id}${qs}`);
  }

  async function toggleStarCurrent() {
    if (current.kind !== "result") return;
    const nextPicked = !starredIds.has(current.id);
    setStarredIds((prev) => {
      const s = new Set(prev);
      if (nextPicked) s.add(current.id);
      else s.delete(current.id);
      return s;
    });
    const res = await api(`/api/results/${current.id}`, { method: "PATCH", body: { picked: nextPicked } });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(nextPicked ? "已标星沉淀到「资产中心 → 精选资产」" : "已取消精选标记");
  }

  async function submit() {
    if (!model) return;
    setError(null);
    let mask: Blob | null = null;
    if (meta.mask) {
      mask = (await maskRef.current?.toBlob()) ?? null;
      if (!mask) return setError("请先在画面上涂抹需要修改的区域");
    }
    const body = {
      source: { kind: current.kind, id: current.id, ...(current.kind === "product" ? { image: current.image ?? "original" } : {}) },
      op,
      providerId: model.providerId,
      modelId: model.id,
      prompt: meta.prompt === "none" ? undefined : prompt.trim() || undefined,
      count: n,
      ...(op === "outpaint" ? { expand } : {}),
      ...(op === "upscale" ? { scale } : {}),
    };
    const form = new FormData();
    form.set("body", JSON.stringify(body));
    if (mask) form.set("mask", mask, "mask.png");
    setBusy(true);
    const res = await apiForm<{ task: TaskView }>("/api/edits", form);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setVersions((list) => [...list, res.data.task]);
    setFollow(res.data.task.id);
    toast.success(`已提交「${meta.label}」任务`);
    if (meta.mask) maskRef.current?.clear();
    router.refresh();
  }

  // 快捷键：[ ] 调笔刷，B / E 切换画笔和橡皮，Ctrl/⌘ + Z 撤销涂抹
  useEffect(() => {
    if (!meta.mask) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "[") setBrush((b) => Math.max(0.01, +(b - 0.01).toFixed(2)));
      else if (e.key === "]") setBrush((b) => Math.min(0.3, +(b + 0.01).toFixed(2)));
      else if (e.key === "b" || e.key === "B") setTool("brush");
      else if (e.key === "e" || e.key === "E") setTool("eraser");
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        maskRef.current?.undo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [meta.mask]);

  // 按住空格键快速闪切对比原图（有上游精修版本且未在输入框打字时生效）
  useEffect(() => {
    if (!sourceOfCurrent) return;
    const onDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, button, [contenteditable]")) return;
      e.preventDefault();
      setPeeking(true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setPeeking(false);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [sourceOfCurrent]);

  const shown = peeking && sourceOfCurrent ? sourceOfCurrent : current;
  const activeCompare = compareMode && !peeking && sourceOfCurrent ? sourceOfCurrent : null;
  const stageMode = peeking || activeCompare ? "view" : meta.mask ? "mask" : op === "outpaint" ? "outpaint" : "view";
  const canSubmit =
    !!model && !busy && (!meta.mask || strokes > 0) && (meta.prompt !== "required" || !!prompt.trim()) && (op !== "outpaint" || !expandIsEmpty(expand));
  const bigUpscale = op === "upscale" && W && Math.max(W, H) * scale > MAX_UPSCALE_SIDE;
  const isStarred = current.kind === "result" && starredIds.has(current.id);

  async function applyAndReturnToCanvas() {
    if (!returnTo) return;
    if(origin||isBatchReturn){
      const dest=new URL(returnTo,location.origin);
      if(isBatchReturn && current.taskId && current.id!==dest.searchParams.get("result")){
        setBusy(true);
        const r=await api("/api/batches/"+dest.pathname.split("/")[2]+"/versions",{body:{result:current.id}});
        setBusy(false);
        if(!r.ok){toast.error(r.error);return;}
        dest.searchParams.set("result",current.id);
      }
      if(current.kind==="result" && current.taskId && origin==="生成记录") dest.searchParams.set("detail",current.id);
      if(current.kind==="result"&&origin==="作品详情")dest.searchParams.set("result",current.id);
      if(current.taskId&&(origin==="案例"||origin==="技能详情"))dest.searchParams.set("task",current.taskId);
      router.push(dest.pathname+dest.search);
      return;
    }
    const canvasId = returnTo.replace(/^\/canvas\//, "").split(/[/?#]/)[0];
    if (canvasId && current.kind === "result") {
      try {
        sessionStorage.setItem("feiai_edit_return", JSON.stringify({ canvasId, id: current.id, url: current.url }));
      } catch {
        // ignore storage errors
      }
    }
    router.push(returnTo);
  }

  return (
    <main
      className="dot-grid flex min-w-0 shrink-0 flex-col overflow-hidden"
      style={{ height: "calc(100dvh - var(--shell-top, 48px))" }}
    >
      {/* 1. 顶部轻磨砂玻璃栏（对齐原型与画布统一顶栏） */}
      <header className="glass-sm z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-x-0 border-t-0 px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          {returnTo ? (
            <Link
              href={returnTo}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-pill px-3 font-medium text-fg transition-colors hover:bg-hover"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.85} />
              <span className="max-w-[180px] truncate">
                {origin?"返回"+origin:isBatchReturn ? `返回批次「${returnTitle}」` : `返回画布「${returnTitle}」`}
              </span>
            </Link>
          ) : (
            <Link
              href="/edit"
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-pill px-3 font-medium text-fg transition-colors hover:bg-hover"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.85} />
              <span>换一张图</span>
            </Link>
          )}
          <span className="h-4 w-px shrink-0 bg-line" />
          <span className="truncate font-semibold text-fg">{current.label}</span>
          {W > 0 && (
            <span className="hidden shrink-0 rounded-full bg-pill px-2 py-0.5 text-[11px] text-fg-3 tabular-nums sm:inline">
              {W} × {H}
            </span>
          )}
          {returnTo && (
            <span className="hidden shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-text sm:inline">
              {origin?"来自"+origin:isBatchReturn ? "来自批量" : "来自画布"}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-xs">
          <button
            type="button"
            disabled={!sourceOfCurrent}
            onClick={() => setCompareMode((v) => !v)}
            aria-pressed={compareMode}
            title={sourceOfCurrent ? "点击开启/关闭分屏拉杆对比（也可按住空格键快速闪切原图）" : "生成精修版本后，可分屏对比精修前后效果"}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              compareMode ? "bg-pill-active text-fg ring-1 ring-cta-bg/50" : "text-fg-2 hover:bg-hover hover:text-fg"
            }`}
          >
            <SplitSquareHorizontal className="size-3.5" strokeWidth={1.75} />
            <span className="max-sm:hidden">{compareMode ? "退出对比" : "对比原图"}</span>
          </button>

          {current.kind === "result" && (
            <button
              type="button"
              onClick={() => void toggleStarCurrent()}
              title={isStarred ? "取消精选" : "标星保存到资产精选"}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-medium transition-colors ${
                isStarred ? "bg-accent-soft text-accent-text" : "text-fg-2 hover:bg-hover hover:text-fg"
              }`}
            >
              <Star className={`size-3.5 ${isStarred ? "fill-current" : ""}`} strokeWidth={1.8} />
              <span className="max-sm:hidden">{isStarred ? "已精选" : "存精选"}</span>
            </button>
          )}

          <a
            href={current.url}
            download
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-pill px-3 font-medium text-fg transition-colors hover:bg-hover"
          >
            <Download className="size-3.5" strokeWidth={1.8} />
            <span className="max-sm:hidden">下载成图</span>
          </a>

          {returnTo && (
            <button
              type="button"
              disabled={busy||!!follow}
              onClick={()=>void applyAndReturnToCanvas()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              <Check className="size-3.5" strokeWidth={2.2} />
              <span>{origin?"完成并返回"+origin:isBatchReturn ? "完成并返回批次" : "完成并带回画布"}</span>
            </button>
          )}
        </div>
      </header>

      {/* 移动端紧凑横向工具条 */}
      <div
        role="radiogroup"
        aria-label="精修工具"
        className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-sidebar/80 px-3 py-2 backdrop-blur-sm md:hidden"
      >
        {OPS.map(({ op: itemOp, short, icon: OpIcon }) => {
          const available = models.some((m) => m.editOps.includes(itemOp));
          const active = op === itemOp;
          return (
            <button
              key={itemOp}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => {
                setOp(itemOp);
                setError(null);
              }}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
                active ? "bg-pill-active text-fg" : available ? "text-fg-2 hover:bg-hover" : "text-fg-3 opacity-45"
              }`}
            >
              <OpIcon className="size-3.5" strokeWidth={1.75} />
              <span>{short}</span>
            </button>
          );
        })}
      </div>

      {/* 2. 中央暗房舞台（左侧悬浮图标轨移入展开文字 + 视觉居中画布 + 底部悬浮上下文操作台） */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* 左侧悬浮 7 工具玻璃轨（与画布完全一致：平时仅图标，移入整条统一展开名称） */}
        <div
          role="radiogroup"
          aria-label="精修操作"
          className="hover-rail-wrap glass-sm absolute top-1/2 left-4 z-30 hidden -translate-y-1/2 flex-col gap-1 rounded-2xl p-1.5 text-xs md:flex"
        >
          {OPS.map(({ op: itemOp, short, icon: OpIcon }) => {
            const available = models.some((m) => m.editOps.includes(itemOp));
            const active = op === itemOp;
            return (
              <button
                key={itemOp}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={EDIT_META[itemOp].label}
                onClick={() => {
                  setOp(itemOp);
                  setError(null);
                }}
                title={available ? `${EDIT_META[itemOp].label}：${EDIT_META[itemOp].hint}` : `${EDIT_META[itemOp].label}（暂无可用模型）`}
                className={`group flex h-9 items-center rounded-xl font-medium transition-colors ${
                  active
                    ? "bg-pill-active text-fg shadow-xs"
                    : available
                      ? "text-fg-3 hover:bg-hover hover:text-fg"
                      : "text-fg-3 opacity-40 hover:bg-hover"
                }`}
              >
                <span className="grid size-9 shrink-0 place-items-center">
                  <OpIcon className="size-4" strokeWidth={1.75} />
                </span>
                <span className={`hover-rail-label text-xs ${active ? "font-semibold text-fg" : "group-hover:font-semibold group-hover:text-fg"}`}>
                  {short}
                </span>
              </button>
            );
          })}
        </div>

        {/* 画布容器：左右对称留白 80px，视觉绝对居中 */}
        <div className="flex min-h-0 flex-1 px-4 pt-3 pb-2 md:px-20">
          <Stage
            key={current.url}
            image={shown}
            compareImage={activeCompare}
            mode={stageMode}
            expand={expand}
            tool={tool}
            brushSize={brush}
            onStrokes={setStrokes}
            maskRef={maskRef}
            busy={busy}
          />
        </div>

        {/* 底部悬浮上下文操作台（与画布同源居中对齐） */}
        <div className="flex shrink-0 flex-col items-center gap-2 px-4 pt-1 pb-4 md:px-20">
          {(error || !model) && (
            <div
              role="alert"
              className="glass-sm max-w-[680px] rounded-full border-danger-line/60 px-4 py-1.5 text-center text-xs text-danger"
            >
              {error ??
                (op === "cutout"
                  ? "自动抠图未开启（CUTOUT_MODEL=off），请联系管理员启用。"
                  : `暂无支持「${meta.label}」的模型，请在「管理后台 → 模型渠道」勾选对应编辑能力（${OP_SUPPORT[op]}）。`)}
            </div>
          )}

          <div className="dock-surface glass w-full max-w-[748px] rounded-[22px] p-3 text-xs text-fg">
            {/* Zone 1：需要提示词时显示无边框多行输入框（局部重绘 / 一句话改图 / 扩图可选） */}
            {meta.prompt !== "none" && (
              <div className="mb-2.5 border-b border-line pb-2">
                <textarea
                  rows={op === "instruct" ? 2 : 1}
                  value={prompt}
                  onChange={(e) => setPrompts((p) => ({ ...p, [op]: e.target.value }))}
                  maxLength={800}
                  placeholder={PLACEHOLDER[op]}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSubmit) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                  className="thin-scroll max-h-28 w-full resize-none bg-transparent text-xs leading-relaxed text-fg outline-none placeholder:text-fg-3"
                />
              </div>
            )}

            {/* Zone 2：当前工具核心控制条 + 向上 Radix 模型/张数弹层 + 点数 + 纯白主 CTA */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {/* 涂抹类工具（消除 / 局部重绘） */}
                {meta.mask && (
                  <>
                    <div className="inline-flex items-center gap-0.5 rounded-full bg-pill p-0.5" role="radiogroup" aria-label="涂抹工具">
                      {(["brush", "eraser"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          role="radio"
                          aria-checked={tool === t}
                          onClick={() => setTool(t)}
                          className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ${
                            tool === t ? "bg-pill-active text-fg shadow-xs" : "text-fg-2 hover:text-fg"
                          }`}
                        >
                          {t === "brush" ? <Paintbrush className="size-3" strokeWidth={1.85} /> : <Eraser className="size-3" strokeWidth={1.85} />}
                          <span>{t === "brush" ? "画笔" : "橡皮"}</span>
                        </button>
                      ))}
                    </div>

                    <label
                      className="inline-flex h-7.5 items-center gap-1.5 rounded-full bg-pill px-2.5 text-[11.5px] text-fg-2"
                      title="按 [ / ] 键可快速调节笔刷大小"
                    >
                      <span className="shrink-0">笔刷</span>
                      <input
                        type="range"
                        min={0.01}
                        max={0.3}
                        step={0.01}
                        value={brush}
                        onChange={(e) => setBrush(Number(e.target.value))}
                        className="w-14 cursor-pointer accent-[var(--cta-bg)]"
                        aria-label="笔刷大小"
                      />
                      <span className="w-4 text-right text-[10.5px] text-fg-3 tabular-nums">{Math.round(brush * 100)}</span>
                    </label>

                    <button
                      type="button"
                      disabled={strokes === 0}
                      onClick={() => maskRef.current?.undo()}
                      title="撤销上一笔 (Ctrl/⌘+Z)"
                      aria-label="撤销涂抹"
                      className="grid size-7.5 place-items-center rounded-full bg-pill text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35"
                    >
                      <Undo2 className="size-3.5" strokeWidth={1.8} />
                    </button>
                    <button
                      type="button"
                      disabled={strokes === 0}
                      onClick={() => maskRef.current?.clear()}
                      title="清除全部涂抹"
                      aria-label="清除涂抹"
                      className="grid size-7.5 place-items-center rounded-full bg-pill text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35"
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.8} />
                    </button>
                  </>
                )}

                {/* 扩图比例与自定义四边延展 Popover */}
                {op === "outpaint" && (
                  <>
                    <div className="inline-flex items-center gap-0.5 rounded-full bg-pill p-0.5" role="radiogroup" aria-label="扩图比例">
                      {RATIOS.map((r) => (
                        <button
                          key={r.label}
                          type="button"
                          role="radio"
                          aria-checked={ratio === r.value}
                          onClick={() => setRatio(r.value)}
                          className={`h-7 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ${
                            ratio === r.value ? "bg-pill-active text-fg" : "text-fg-2 hover:text-fg"
                          }`}
                        >
                          {r.label}
                        </button>
                      ))}
                      <Popover.Root open={customOpen} onOpenChange={setCustomOpen}>
                        <Popover.Trigger asChild>
                          <button
                            type="button"
                            onClick={() => setRatio("custom")}
                            className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium transition-colors ${
                              ratio === "custom" ? "bg-pill-active text-fg" : "text-fg-2 hover:text-fg"
                            }`}
                          >
                            <SlidersHorizontal className="size-3" />
                            <span>自定义</span>
                          </button>
                        </Popover.Trigger>
                        <Popover.Portal>
                          <Popover.Content side="top" align="start" sideOffset={10} className="glass fade-in z-50 w-64 space-y-3 rounded-2xl p-3.5 text-xs text-fg">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">四边延展比例</span>
                              {output && (
                                <span className="text-[11px] text-fg-3 tabular-nums">
                                  {output.width} × {output.height}
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                              {(["top", "bottom", "left", "right"] as const).map((side) => (
                                <label key={side} className="text-[11px] text-fg-2">
                                  <div className="flex justify-between">
                                    <span>{{ top: "上", bottom: "下", left: "左", right: "右" }[side]}</span>
                                    <span className="tabular-nums text-fg-3">{Math.round(custom[side] * 100)}%</span>
                                  </div>
                                  <input
                                    type="range"
                                    min={0}
                                    max={1}
                                    step={0.05}
                                    value={custom[side]}
                                    onChange={(e) => {
                                      setRatio("custom");
                                      setCustom((c) => ({ ...c, [side]: Number(e.target.value) }));
                                    }}
                                    className="mt-1 w-full cursor-pointer accent-[var(--cta-bg)]"
                                  />
                                </label>
                              ))}
                            </div>
                            <button
                              type="button"
                              onClick={() => setCustomOpen(false)}
                              className="h-7.5 w-full rounded-full bg-cta-bg text-xs font-semibold text-cta-fg"
                            >
                              完成
                            </button>
                          </Popover.Content>
                        </Popover.Portal>
                      </Popover.Root>
                    </div>
                    {output && !expandIsEmpty(expand) && (
                      <span className="hidden text-[11px] text-fg-3 tabular-nums sm:inline">
                        → {output.width}×{output.height}
                      </span>
                    )}
                  </>
                )}

                {/* 超清倍率 */}
                {op === "upscale" && (
                  <>
                    <div className="inline-flex items-center gap-0.5 rounded-full bg-pill p-0.5" role="radiogroup" aria-label="放大倍数">
                      {UPSCALE_FACTORS.map((f) => (
                        <button
                          key={f}
                          type="button"
                          role="radio"
                          aria-checked={scale === f}
                          onClick={() => setScale(f)}
                          className={`h-7 rounded-full px-3 text-xs font-medium transition-colors ${
                            scale === f ? "bg-pill-active text-fg" : "text-fg-2 hover:text-fg"
                          }`}
                        >
                          {f}×
                        </button>
                      ))}
                    </div>
                    {output && (
                      <span className="text-[11px] text-fg-3 tabular-nums">
                        {bigUpscale ? `长边约 ${MAX_UPSCALE_SIDE}px` : `预计输出 ${output.width} × ${output.height}`}
                      </span>
                    )}
                  </>
                )}

                {/* 去字 / 抠图简洁说明 */}
                {(op === "remove_text" || op === "cutout") && (
                  <span className="px-1 text-fg-2">
                    {op === "remove_text" ? "自动识别并无痕擦除画面中的文字与贴纸" : "本机智能抠出透明商品主体，不消耗额度"}
                  </span>
                )}

                {/* 精修模型（多模型时可向上展开 Radix Popover 切换；单模型时展示静默模型标签） */}
                {candidates.length > 1 ? (
                  <Popover.Root open={modelOpen} onOpenChange={setModelOpen}>
                    <Popover.Trigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-7.5 items-center gap-1 rounded-full bg-pill px-2.5 text-[11.5px] font-medium text-fg transition-colors hover:bg-hover"
                      >
                        <Sparkles className="size-3 shrink-0 text-accent" strokeWidth={2} />
                        <span className="max-w-[128px] truncate">{model?.name ?? "选择模型"}</span>
                        <ChevronDown className="size-3 opacity-60" />
                      </button>
                    </Popover.Trigger>
                    <Popover.Portal>
                      <Popover.Content side="top" align="start" sideOffset={10} className="glass fade-in z-50 w-64 rounded-2xl p-1.5 text-xs text-fg">
                        <div className="mb-1 flex items-center justify-between px-2.5 pt-1">
                          <span className="font-semibold">选择精修模型</span>
                          <span className="text-[10.5px] text-fg-3">选中即关</span>
                        </div>
                        {candidates.map((m) => {
                          const key = modelKey(m);
                          const active = model ? modelKey(model) === key : false;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => {
                                setChosen((c) => ({ ...c, [op]: key }));
                                setModelOpen(false);
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-hover ${
                                active ? "bg-pill-active font-semibold text-fg" : "text-fg-2"
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="truncate">{m.name}</div>
                                <div className="truncate text-[10.5px] text-fg-3">{m.providerName}</div>
                              </div>
                              <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{m.creditsPerImage} 点</span>
                            </button>
                          );
                        })}
                      </Popover.Content>
                    </Popover.Portal>
                  </Popover.Root>
                ) : model ? (
                  <span className="inline-flex h-7.5 items-center gap-1 rounded-full bg-pill px-2.5 text-[11.5px] text-fg-2" title={model.name}>
                    <Sparkles className="size-3 shrink-0 text-accent" strokeWidth={2} />
                    <span className="max-w-[104px] truncate">{model.name}</span>
                  </span>
                ) : null}

                {/* 多张输出选择器 Popover */}
                {meta.multi && (
                  <Popover.Root open={countOpen} onOpenChange={setCountOpen}>
                    <Popover.Trigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-7.5 items-center gap-1 rounded-full bg-pill px-2.5 text-[11.5px] font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                      >
                        <span className="tabular-nums">{count} 张</span>
                        <ChevronDown className="size-3 opacity-60" />
                      </button>
                    </Popover.Trigger>
                    <Popover.Portal>
                      <Popover.Content side="top" align="start" sideOffset={10} className="glass fade-in z-50 w-44 rounded-2xl p-2 text-xs text-fg">
                        <div className="mb-1.5 px-1 text-[11px] font-medium text-fg-2">每次生成张数</div>
                        <div className="grid grid-cols-4 gap-1">
                          {[1, 2, 3, 4].map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => {
                                setCount(c);
                                setCountOpen(false);
                              }}
                              className={`h-8 rounded-xl font-medium tabular-nums transition-colors ${
                                count === c ? "bg-cta-bg font-semibold text-cta-fg" : "bg-pill text-fg-2 hover:bg-hover"
                              }`}
                            >
                              {c}
                            </button>
                          ))}
                        </div>
                      </Popover.Content>
                    </Popover.Portal>
                  </Popover.Root>
                )}
              </div>

              {/* 右侧消耗与纯白执行 CTA */}
              <div className="ml-auto flex items-center gap-2.5">
                {model && (
                  <span className="text-[11.5px] text-fg-3 tabular-nums">
                    {cost ? `✦ ${cost} 点` : "免扣点"}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!canSubmit}
                  onClick={() => void submit()}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ActiveOpIcon className="size-3.5" strokeWidth={2} />}
                  <span>{busy ? "提交中…" : `开始${meta.label}`}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. 底部紧凑版本胶片链（纯白高对比当前态） */}
      <Versions root={root} versions={versions} current={current} onSelect={select} />
    </main>
  );
}

/** 底部版本胶片条：原图 + 每次精修结果（排队中/失败/成图一目了然）。 */
function Versions({
  root,
  versions,
  current,
  onSelect,
}: {
  root: EditImageView;
  versions: TaskView[];
  current: Current;
  onSelect: (t: TaskView | null, r?: TaskView["results"][number]) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = versions.length;
  useEffect(() => {
    ref.current?.scrollTo({ left: ref.current.scrollWidth, behavior: "smooth" });
  }, [last]);

  const tile = "relative size-[54px] shrink-0 overflow-hidden rounded-xl border transition-all";

  return (
    <div
      ref={ref}
      className="no-scrollbar flex h-[74px] shrink-0 items-center gap-2.5 overflow-x-auto border-t border-line bg-sidebar/92 px-5 backdrop-blur-md"
      role="list"
      aria-label="精修版本链"
    >
      <span className="shrink-0 text-[11px] font-medium text-fg-3">版本链</span>

      <button
        type="button"
        role="listitem"
        onClick={() => onSelect(null)}
        className={`${tile} ${
          current.kind === root.kind && current.id === root.id
            ? "border-cta-bg ring-[1.5px] ring-cta-bg"
            : "border-border hover:border-border-strong"
        }`}
        aria-label={`原图${current.id === root.id ? "（当前）" : ""}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={root.url} alt="" className="studio-stage size-full object-cover" />
        <span className="absolute inset-x-0 bottom-0 bg-black/68 py-px text-center text-[9.5px] font-medium text-white">原图</span>
      </button>

      {versions.map((t) => {
        const label = EDIT_META[t.edit?.op ?? "instruct"].label;
        if (isActive(t)) {
          return (
            <div
              key={t.id}
              role="listitem"
              className={`${tile} flex flex-col items-center justify-center gap-1 border-border bg-panel text-[10px] text-fg-3`}
            >
              <Loader2 className="size-3.5 animate-spin text-accent" />
              <span>{label}</span>
            </div>
          );
        }
        if (t.status === "failed") {
          return (
            <div
              key={t.id}
              role="listitem"
              title={t.error ?? "失败"}
              className={`${tile} flex flex-col items-center justify-center gap-0.5 border-danger-line bg-danger-soft px-1 text-center text-[10px] text-danger`}
            >
              <span>{label}</span>
              <span className="opacity-75">失败</span>
            </div>
          );
        }
        return t.results.map((r, i) => {
          const active = current.kind === "result" && current.id === r.id;
          return (
            <button
              key={r.id}
              type="button"
              role="listitem"
              onClick={() => onSelect(t, r)}
              className={`${tile} ${active ? "border-cta-bg ring-[1.5px] ring-cta-bg" : "border-border hover:border-border-strong"}`}
              aria-label={`${label}${t.results.length > 1 ? ` ${i + 1}` : ""}${active ? "（当前）" : ""}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={r.url} alt="" className="studio-stage size-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/68 px-0.5 py-px text-center text-[9.5px] font-medium text-white">
                {label}
                {t.results.length > 1 ? ` ${i + 1}` : ""}
              </span>
            </button>
          );
        });
      })}
    </div>
  );
}
