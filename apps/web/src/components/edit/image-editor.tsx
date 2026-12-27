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
import { Ellipsis } from "lucide-react";
import { studioStep } from "@feiai/core/validation";
import { useLibrary } from "../library/context";
import { Controls, Rail, Protection, type Choice } from "./controls";
import { Methods,titles,type Action } from "./methods";
import { taskLabel,operation,runSeries,submitStep,trace } from "./process";
import { defaults,isLocal,names,type Tool,type Step } from "./raster";
import { Preview,downloadAll } from "./preview";
import { api } from "@/lib/client";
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
    return { ...source, label: t ? taskLabel(t) : source.label, taskId: t?.id };
  });

  const rawOp = searchParams.get("op");
  const requestedOp = rawOp && OPS.some((o) => o.op === rawOp) ? rawOp as EditOpName : null;
  const firstOp = requestedOp ?? OPS.find((o) => models.some((m) => m.editOps.includes(o.op)))?.op ?? "erase";
  const {data:book}=useLibrary();
  const skillId=searchParams.get("method");
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [action,show]=useState<Action|undefined>(skillId?"library":rawOp==="inspiration"?"inspiration":rawOp==="layers"?"layers":undefined);
  const [draft,setDraft]=useState<Step>(()=>{
    const raw=searchParams.get("settings");
    if(raw)try{const s=studioStep.parse(JSON.parse(raw));return {...defaults(s.tool),...s}}catch{}
    return defaults(rawOp&&Object.hasOwn(names,rawOp)?rawOp as Tool:firstOp);
  });
  const op=operation(draft);
  const local=isLocal(draft);
  const [reference,changeRef]=useState(()=>{
    const url=searchParams.get("ref");
    return url?.startsWith("/api/files/")?url:"";
  });
  const [viewing,view]=useState(searchParams.get("view")==="1");
  const resume=useRef<{step:Step;ref:string}|null>(null);
  const [safe,setSafe]=useState(false);
  const [pendingSteps,queue]=useState<Step[]>([]);
  const [customCompare,compareTo]=useState<TaskView["results"][number]>();
  const [running,setRunning]=useState(false);
  const stopped=useRef(false);
  useEffect(()=>{stopped.current=false;return ()=>{stopped.current=true}},[]);
  const [prompts, setPrompts] = useState<Partial<Record<EditOpName, string>>>({});
  const [count, setCount] = useState(2);
  const [chosen, setChosen] = useState<Partial<Record<EditOpName, string>>>({});
  const [ratio, setRatio] = useState<number | "custom">(draft.expand?"custom":3 / 4);
  const [custom, setCustom] = useState<Expand>(draft.expand??{ top: 0.25, bottom: 0.25, left: 0, right: 0 });
  const [scale, setScale] = useState<number>(draft.scale??2);
  const [tool, setTool] = useState<BrushTool>("brush");
  const [brush, setBrush] = useState(0.06);
  const [strokes, setStrokes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareRoot, setCompareRoot] = useState(false);
  const [hasPainted, setHasPainted] = useState(false);
  const [peeking, setPeeking] = useState(false);
  const [follow, setFollow] = useState<string | null>(null);
  const [starredIds, setStarredIds] = useState<Set<string>>(()=>new Set([...(root.picked?[root.id]:[]),...(history?.versions.flatMap(t=>t.results.filter(r=>r.picked).map(r=>r.id))??[])]));
  const [modelOpen, setModelOpen] = useState(false);
  const [countOpen, setCountOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);

  const maskRef = useRef<MaskHandle>(null);

  const meta = {...EDIT_META[op],label:names[draft.tool]};
  const needPrompt=!local&&!(draft.fill==="AI 场景"&&draft.scene&&draft.scene!=="自定义")&&draft.tool!=="light"&&draft.tool!=="repair"&&meta.prompt!=="none";
  const currentTask=versions.find(v=>v.id===current.taskId);
  const steps=trace(versions,current.id);
  const ActiveOpIcon = OPS.find((o) => o.op === op)!.icon;
  const candidates = models.filter((m) => m.editOps.includes(op));
  const model = candidates.find((m) => modelKey(m) === chosen[op]) ?? candidates[0];
  const n = meta.multi ? count : 1;
  const cost = model ? model.creditsPerImage * n : 0;
  const prompt = prompts[op] ?? "";
  const W = current.width;
  const H = current.height;
  const [adaptW,adaptH]=draft.sizes?.[0]?.split(":").map(Number)??[];
  const expand: Expand = draft.fit==="扩图"&&adaptW&&adaptH ? expandToRatio(W||1,H||1,adaptW/adaptH) : ratio === "custom" ? custom : expandToRatio(W || 1, H || 1, ratio);
  const output = W ? editOutputSize(op, W, H, { expand, scale }) : null;

  const sourceOfCurrent = useMemo(() => {
    const t = versions.find((v) => v.id === current.taskId);
    if (!t?.edit) return null;
    if (!t.edit.sourceResultId) return history&&!history.root?null:root;
    for (const v of versions) {
      const r = v.results.find((x) => x.id === t.edit!.sourceResultId);
      if (r) return { url: r.url, width: r.width ?? 0, height: r.height ?? 0 };
    }
    return root.kind === "result" && root.id === t.edit.sourceResultId ? root : null;
  }, [versions, current.taskId, root, history]);

  const hasPrevious = !!sourceOfCurrent && sourceOfCurrent !== root;
  const compareImage = customCompare ? {url:customCompare.url,width:customCompare.width??0,height:customCompare.height??0} : compareRoot && sourceOfCurrent ? root : sourceOfCurrent;
  const compareLabel = customCompare?"指定版本":hasPrevious && !compareRoot ? "上一步" : "原图";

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
      complete(t);
      toast.success(`${taskLabel(t)}已完成`);
    } else if (t.status === "failed") {
      resume.current=null;setError(t.error ?? "精修执行失败");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions, follow]);

  function select(t: TaskView | null, r?: { id: string; url: string; width: number | null; height: number | null }) {
    setCompareMode(false);
    setCompareRoot(false);compareTo(undefined);setError(null);
    setPeeking(false);
    setStrokes(0);
    view(true);
    const qs = "&view=1&op="+draft.tool+(returnTo ? `&returnTo=${encodeURIComponent(returnTo)}&returnTitle=${encodeURIComponent(returnTitle)}` : "");
    if (!t || !r) {
      setCurrent({ ...root });
      window.history.replaceState(null, "", `/edit?src=${editSourceParam(root)}${qs}`);
      return;
    }
    setCurrent({ kind: "result", id: r.id, url: r.url, width: r.width ?? 0, height: r.height ?? 0, label: taskLabel(t), taskId: t.id });
    window.history.replaceState(null, "", `/edit?src=result:${r.id}${qs}`);
  }

  async function toggleStarCurrent() {
    if (current.kind !== "result") return;
    const nextPicked = !starredIds.has(current.id);
    const res = await api(`/api/results/${current.id}`, { method: "PATCH", body: { picked: nextPicked } });
    if(!res.ok){toast.error(res.error);return}
    setStarredIds((prev) => {
      const s = new Set(prev);
      if (nextPicked) s.add(current.id);
      else s.delete(current.id);
      return s;
    });
    toast.success(nextPicked ? "已标星沉淀到「资产中心 → 精选资产」" : "已取消精选标记");
  }

  function activate(s:Step){
    view(false);setDraft({...defaults(s.tool),...s});setError(null);setCompareMode(false);changeRef("");setSafe(false);
    setScale(s.scale??2);setRatio(s.expand?"custom":3/4);
    if(s.expand)setCustom(s.expand);
    if(!meta.mask||!EDIT_META[operation(s)].mask){maskRef.current?.clear();setStrokes(0)}
  }
  function choose(k:Choice){
    if(busy||follow)return;
    if(k==="inspiration"||k==="library"||k==="layers"||k==="send"){show(k);return}
    queue([]);resume.current=null;activate(defaults(k));
  }
  function complete(t:TaskView){
    select(t,t.results[draft.outputIndex??0]??t.results[0]);
    if(resume.current){
      const next=resume.current;resume.current=null;
      activate(next.step);changeRef(next.ref);return;
    }
    if(pendingSteps.length){
      if(t.results.length>1&&draft.outputIndex===undefined){toast.success("选好版本后继续下一步");return}
      activate(pendingSteps[0]!);queue(pendingSteps.slice(1));
    }
  }
  async function start(plan:Step[],auto:boolean,bindings:import("./process").Bindings={}){
    show(undefined);queue([]);setError(null);setPrompts({});setCount(1);
    if(!auto){activate(plan[0]!);queue(plan.slice(1));return}
    setBusy(true);setRunning(true);stopped.current=false;
    try{
      await runSeries(current,plan,models,(t,index)=>{
        setVersions(list=>[...list,t]);select(t,t.results[index]);
      },()=>stopped.current,bindings);
    }catch(e){setError((e as Error).message)}
    finally{for(const item of Object.values(bindings))if(item.url)URL.revokeObjectURL(item.url);setBusy(false);setRunning(false);router.refresh()}
  }
  async function isolate(){
    setBusy(true);setError(null);
    try{
      const t=await submitStep(current,defaults("cutout"),models);
      resume.current={step:draft,ref:reference};
      setVersions(list=>[...list,t]);setFollow(t.id);
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function submit(exportOnly=false) {
    if(busy||follow||(!local&&!model))return;
    setError(null);setBusy(true);
    try{
      const mask=meta.mask?await maskRef.current?.toBlob():null;
      if(meta.mask&&!mask)throw Error("请先在画面上涂抹需要修改的区域");
      const s={...draft,...(draft.tool==="outpaint"?{expand}:{}),...(op==="upscale"?{scale}:{})};
      const t=await submitStep(current,s,model?[model]:[],reference,needPrompt?prompt:"",mask,pendingSteps.length?1:n);
      setVersions(list=>[...list,t]);
      if(local){
        if(exportOnly)await downloadAll(t);
        else{complete(t);toast.success("已保存 "+t.results.length+" 张 · 原图已保留")}

      }else{setFollow(t.id);toast.success("已提交「"+meta.label+"」任务")}
      if(meta.mask)maskRef.current?.clear();
      router.refresh();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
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
    const endPeek = () => setPeeking(false);
    window.addEventListener("blur", endPeek);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("blur", endPeek);
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [sourceOfCurrent]);

  const activeCompare = compareMode && !peeking ? compareImage : null;
  const stageMode = peeking || activeCompare ? "view" : meta.mask ? "mask" : op === "outpaint" ? "outpaint" : "view";
  const canSubmit =
    !busy && !follow && !compareMode && !peeking && (local || (!!model && (!meta.mask || strokes > 0) && (!needPrompt || meta.prompt !== "required" || !!prompt.trim()) && (op !== "outpaint" || !expandIsEmpty(expand))));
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
      className="edit-workspace dot-grid flex min-w-0 shrink-0 flex-col overflow-hidden"
    >
      {/* 1. 顶部轻磨砂玻璃栏（对齐原型与画布统一顶栏） */}
      <header className="edit-header z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-b border-line bg-bg/75 px-2 backdrop-blur-md md:px-5">
        <div className="flex min-w-0 items-center gap-2.5 text-xs">
          {returnTo ? (
            <Link
              href={returnTo}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-pill px-3 font-medium text-fg transition-colors hover:bg-hover"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.85} />
              <span className="max-w-[min(24vw,180px)] truncate">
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
          <span className="truncate font-medium text-fg max-sm:hidden">{current.label}</span>
          {W > 0 && (
            <span className="hidden shrink-0 text-[11px] text-fg-3 tabular-nums lg:inline">
              {W} × {H}
            </span>
          )}
        </div>

        <div className="edit-actions flex shrink-0 items-center gap-1 text-xs">
          {sourceOfCurrent && <button
            type="button"
            onClick={() => setCompareMode((v) => !v)}
            aria-pressed={compareMode}
            aria-label={compareMode ? "退出对比" : "对比" + compareLabel}
            title={`分屏对比${compareLabel} · 按住空格快速查看`}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2 font-medium transition-colors ${
              compareMode ? "bg-pill-active text-fg ring-1 ring-cta-bg/50" : "text-fg-2 hover:bg-hover hover:text-fg"
            }`}
          >
            <SplitSquareHorizontal className="size-3.5" strokeWidth={1.75} />
            <span className="edit-compare-label max-sm:hidden">{compareMode ? "退出对比" : "对比" + compareLabel}</span>
          </button>}
          {(!follow&&(hasPrevious||versions.some(t=>t.results.some(r=>r.id!==current.id)))) && (
            <Popover.Root>
              <Popover.Trigger aria-label="选择对比版本" className="grid size-7 place-items-center rounded-full hover:bg-hover">
                <ChevronDown size={14} />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content align="end" sideOffset={8} className="glass thin-scroll z-50 max-h-80 w-48 overflow-auto rounded-2xl p-1.5 text-xs text-fg">
                  {["上一步", "最初原图"].map((label, i) => (
                    <Popover.Close key={label} className="flex h-9 w-full items-center justify-between rounded-xl px-3 hover:bg-hover"
                      onClick={() => { compareTo(undefined);setCompareRoot(i === 1); setCompareMode(true); }}>
                      {label}{compareRoot === (i === 1) && <Check size={14} />}
                    </Popover.Close>
                  ))}
                  {versions.flatMap((v,i)=>v.results.filter(r=>r.id!==current.id).map(r=><Popover.Close key={r.id} onClick={()=>{compareTo(r);setCompareMode(true)}} className="flex h-10 w-full items-center gap-2 rounded-xl px-2 hover:bg-hover"><img src={r.url} alt="" className="size-7 rounded object-cover"/>{i+1} · {taskLabel(v)}</Popover.Close>))}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
          )}

          {current.kind === "result" && (
            <button
              type="button"
              onClick={() => void toggleStarCurrent()}
              title={isStarred ? "取消精选" : "标星保存到资产精选"}
              className={`grid size-8 place-items-center rounded-full transition-colors ${
                isStarred ? "bg-accent-soft text-accent-text" : "text-fg-2 hover:bg-hover hover:text-fg"
              }`}
            >
              <Star className={`size-3.5 ${isStarred ? "fill-current" : ""}`} strokeWidth={1.8} />
              <span className="sr-only">{isStarred ? "已精选" : "存精选"}</span>
            </button>
          )}

          {currentTask?.provider==="local"&&currentTask.results.length>1&&<button className="lib-btn" onClick={()=>void downloadAll(currentTask)}>下载全部</button>}
          <Popover.Root><Popover.Trigger disabled={busy||!!follow} aria-label="更多操作" className="grid size-8 place-items-center rounded-full hover:bg-hover"><Ellipsis size={16}/></Popover.Trigger><Popover.Portal><Popover.Content sideOffset={8} align="end" className="glass z-50 w-48 rounded-2xl p-2 text-xs text-fg">
            {(["skill","flow","library","inspiration","layout","send"] as const).map(k=><Popover.Close key={k} disabled={(k==="skill"||k==="flow")&&!steps.length} className="block h-9 w-full rounded-xl px-3 text-left hover:bg-hover disabled:opacity-40" onClick={()=>show(k)}>{titles[k]}</Popover.Close>)}
          </Popover.Content></Popover.Portal></Popover.Root>
          <a
            href={current.url}
            download
            title="下载成图"
            className="grid size-8 place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            <Download className="size-3.5" strokeWidth={1.8} />
            <span className="sr-only">下载成图</span>
          </a>

          {returnTo && (
            <button
              type="button"
              disabled={busy||!!follow}
              onClick={()=>void applyAndReturnToCanvas()}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 font-semibold transition-colors disabled:opacity-45 ${current.id !== source.id ? "bg-cta-bg text-cta-fg" : "bg-pill text-fg-2 hover:bg-hover"}`}
            >
              <Check className="size-3.5" strokeWidth={2.2} />
              <span>完成并{!origin && !isBatchReturn ? "带回" : "返回"}<span className="max-lg:sr-only">{origin ?? (isBatchReturn ? "批次" : "画布")}</span></span>
            </button>
          )}
        </div>
      </header>

      {action&&book&&<Methods key={action} action={action} steps={action==="skill"?steps.slice(-1):steps} models={models} image={current} root={root} close={()=>show(undefined)} start={start} initial={action==="library"?skillId??undefined:undefined} cutout={async()=>{
        await runSeries(current,[defaults("cutout")],models,t=>{setVersions(v=>[...v,t]);select(t,t.results[0])},()=>false);
        router.refresh();
      }}/>}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <Rail area={area} ops={OPS} models={models} active={draft.tool} choose={choose}/>
        <div ref={setArea} className="relative flex min-h-0 flex-1 px-1 md:px-18">
          {local&&!viewing&&!activeCompare&&!peeking?<Preview isolate={!busy&&!follow&&models.some(m=>m.editOps.includes("cutout"))?isolate:undefined} image={current} step={draft} reference={reference} safe={safe}/>:
          <Stage
            key={current.id}
            image={current}
            peekImage={peeking ? compareImage : null}
            compareLabel={compareLabel}
            showHint={!hasPainted}
            compareImage={activeCompare}
            mode={stageMode}
            expand={expand}
            tool={tool}
            brushSize={brush}
            onStrokes={(n) => { setStrokes(n); if (n) setHasPainted(true); }}
            maskRef={maskRef}
            busy={busy||!!follow}
          />}
        </div>

        {/* 底部悬浮上下文操作台（与画布同源居中对齐） */}
        <div className="edit-dock flex shrink-0 flex-col items-center justify-end gap-2 px-2 pb-3 md:px-14">
          {(error || (!local&&!model)) && (
            <div
              role="alert"
              className="glass-sm max-w-[680px] rounded-2xl border-danger-line/60 px-4 py-1.5 text-center text-xs text-danger"
            >
              {error ??
                (op === "cutout"
                  ? "自动抠图未开启（CUTOUT_MODEL=off），请联系管理员启用。"
                  : `暂无支持「${meta.label}」的模型，请在「管理后台 → 模型渠道」勾选对应编辑能力（${OP_SUPPORT[op]}）。`)}
            </div>
          )}

          <div className="dock-surface glass w-full max-w-[820px] rounded-[22px] p-2.5 text-xs text-fg">
            {currentTask?.edit?.op==="cutout"&&op==="cutout"&&<button className="lib-btn" onClick={()=>choose("background")}>设置背景</button>}
            {running&&<button className="lib-btn" onClick={()=>{stopped.current=true}}>当前步骤完成后停止</button>}
            {pendingSteps.length>0&&<div className="mb-2 flex items-center gap-3 text-fg-2">还剩 {pendingSteps.length} 步 · 下一步 {names[pendingSteps[0]!.tool]}<button onClick={()=>{activate(pendingSteps[0]!);queue(pendingSteps.slice(1))}}>使用当前版本继续</button><button onClick={()=>queue([])}>退出流程</button></div>}
            {local&&viewing?<div className="flex flex-wrap items-center gap-2">
              <b className="px-2">{current.label}</b><span className="mr-auto text-fg-3">{W} × {H} · 当前版本</span>
              <button className="lib-btn" onClick={()=>activate(defaults(draft.tool))}>继续{meta.label}</button>

            </div>:<>
            {!OPS.some(o=>o.op===draft.tool)&&<Controls key={draft.tool} s={draft} set={v=>{setDraft(v);setError(null)}} reference={reference} changeRef={changeRef} safe={safe} setSafe={setSafe}/>}
            {local?<div className="flex flex-wrap items-center gap-2"><b className="px-2">{meta.label}</b><span className="mr-auto text-fg-3">本地处理 · 免扣点</span>{draft.tool==="match"&&<Protection s={draft} set={setDraft}/>}<button className="lib-btn" onClick={()=>activate(defaults(draft.tool))}>重置</button>{draft.tool==="adapt"&&<button className="lib-btn" disabled={!canSubmit} onClick={()=>void submit(true)}>保存并打包下载</button>}<button className="lib-btn primary" disabled={!canSubmit} onClick={()=>void submit()}>{busy?"处理中…":"应用"+meta.label}</button></div>:<>
            {/* Zone 1：需要提示词时显示无边框多行输入框（局部重绘 / 一句话改图 / 扩图可选） */}
            {needPrompt && (
              <div className="mb-2.5 border-b border-line pb-2">
                <textarea
                  rows={1}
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
            <div className="edit-controls flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {!["cutout","upscale"].includes(draft.tool)&&<Protection s={draft} set={setDraft}/>}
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
                {draft.tool === "outpaint" && (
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
                    {op === "remove_text" ? draft.protect?.includes("包装文字与 Logo")?"去除背景文字，保留包装标识":"去除画面文字与贴纸" : "本机智能抠出透明商品主体，不消耗额度"}
                  </span>
                )}

              </div>
              <div className="ml-auto flex min-w-0 items-center gap-1.5">
                {/* 精修模型（多模型时可向上展开 Radix Popover 切换；单模型时展示静默模型标签） */}
                {candidates.length > 1 ? (
                  <Popover.Root open={modelOpen} onOpenChange={setModelOpen}>
                    <Popover.Trigger asChild>
                      <button
                        type="button"
                        className="inline-flex h-7.5 items-center gap-1 rounded-full bg-pill px-2.5 text-[11.5px] font-medium text-fg transition-colors hover:bg-hover"
                      >
                        <Sparkles className="size-3 shrink-0 text-accent" strokeWidth={2} />
                        <span className="max-w-[128px] truncate max-sm:max-w-16" title={model?.name}>{model?.name ?? "选择模型"}</span>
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
                  <span className="inline-flex h-7 items-center gap-1 px-1 text-[11px] text-fg-3" title={model.name}>
                    <Sparkles className="size-3 shrink-0" />
                    <span className="edit-single-model max-w-40 truncate">{model.name}</span>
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
                <button
                  type="button"
                  aria-label={busy ? "提交中…" : `开始${meta.label}`}
                  aria-description={model ? (cost ? `消耗 ${cost} 点` : "免费") : undefined}
                  disabled={!canSubmit}
                  onClick={() => void submit()}
                  className="inline-flex h-8.5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ActiveOpIcon className="size-3.5" strokeWidth={2} />}
                  <span>{busy ? "提交中…" : `开始${meta.label}`}</span>
                  {model && <span className="whitespace-nowrap text-[11px] font-medium tabular-nums opacity-75">{cost ? `✦ ${cost}` : "免费"}</span>}
                </button>
              </div>
            </div></>}</>}
          </div>
        </div>
      </div>

      {/* 3. 底部紧凑版本胶片链（纯白高对比当前态） */}
      {versions.length > 0 && <Versions root={root} versions={versions} current={current} onSelect={(t,r)=>{if(!busy&&!follow)select(t,r)}} />}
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
        const label = taskLabel(t);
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
