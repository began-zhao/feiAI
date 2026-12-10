"use client";

import { EDIT_META, MAX_UPSCALE_SIDE, UPSCALE_FACTORS, editOutputSize, expandIsEmpty, expandToRatio, type Expand } from "@feiai/core/edit-ops";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icon";
import { btnPrimary, btnSmall, ErrorNote, inputCls } from "@/components/ui";
import { editSourceParam } from "@/lib/edit-source";
import { api, apiForm } from "@/lib/client";
import type { EditHistoryView, EditImageView, EditOpName, ModelView, TaskView } from "@/lib/types";
import { SourcePicker, type RecentImage } from "./source-picker";
import { Stage, type BrushTool, type MaskHandle } from "./stage";

const OPS: { op: EditOpName; icon: IconName }[] = [
  { op: "erase", icon: "eraser" },
  { op: "inpaint", icon: "inpaint" },
  { op: "outpaint", icon: "expand" },
  { op: "upscale", icon: "upscale" },
  { op: "instruct", icon: "wand" },
  { op: "remove_text", icon: "textOff" },
  { op: "cutout", icon: "scissors" },
];

const RATIOS: { label: string; value: number }[] = [
  { label: "1:1", value: 1 },
  { label: "3:4", value: 3 / 4 },
  { label: "4:3", value: 4 / 3 },
  { label: "9:16", value: 9 / 16 },
  { label: "16:9", value: 16 / 9 },
];

const PLACEHOLDER: Partial<Record<EditOpName, string>> = {
  inpaint: "涂抹的区域换成什么，比如「一盆绿植」「木质托盘」",
  instruct: "怎么改，比如「背景换成海边日落」「把杯子换成墨绿色」",
  outpaint: "可选：补出来的部分是什么，比如「延伸成大理石台面」",
};

/** 编辑器里正在看的图（也是下一次编辑的原图） */
interface Current extends EditImageView {
  /** 是哪个编辑任务的结果 */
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

function Editor({ source, history, models }: { source: EditImageView; history: EditHistoryView | null; models: ModelView[] }) {
  const router = useRouter();
  const [root] = useState<EditImageView>(history?.root ?? source);
  const [versions, setVersions] = useState<TaskView[]>(history?.versions ?? []);
  const [current, setCurrent] = useState<Current>(() => {
    const t = history?.versions.find((v) => v.results.some((r) => r.id === source.id));
    return { ...source, label: t ? EDIT_META[t.edit!.op].label : source.label, taskId: t?.id };
  });
  const firstOp = OPS.find((o) => models.some((m) => m.editOps.includes(o.op)))?.op ?? "erase";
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
  const [comparing, setComparing] = useState(false);
  /** 刚提交的任务：完成后自动切到它的第一张结果 */
  const [follow, setFollow] = useState<string | null>(null);
  const maskRef = useRef<MaskHandle>(null);

  const meta = EDIT_META[op];
  const candidates = models.filter((m) => m.editOps.includes(op));
  const model = candidates.find((m) => modelKey(m) === chosen[op]) ?? candidates[0];
  const n = meta.multi ? count : 1;
  const cost = model ? model.creditsPerImage * n : 0;
  const prompt = prompts[op] ?? "";
  const W = current.width;
  const H = current.height;
  const expand: Expand = ratio === "custom" ? custom : expandToRatio(W || 1, H || 1, ratio);
  const output = W ? editOutputSize(op, W, H, { expand, scale }) : null;

  // 原图：当前图是哪张图编辑出来的（对比用）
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

  // 轮询还没完成的编辑任务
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

  // 跟随的任务完成后切到它的第一张结果
  useEffect(() => {
    if (!follow) return;
    const t = versions.find((v) => v.id === follow);
    if (!t || isActive(t)) return;
    setFollow(null);
    const r = t.results[0];
    if (t.status === "succeeded" && r) select(t, r);
    else if (t.status === "failed") setError(t.error ?? "编辑失败");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions, follow]);

  function select(t: TaskView | null, r?: { id: string; url: string; width: number | null; height: number | null }) {
    setComparing(false);
    setStrokes(0);
    if (!t || !r) {
      setCurrent({ ...root });
      window.history.replaceState(null, "", `/edit?src=${editSourceParam(root)}`);
      return;
    }
    setCurrent({ kind: "result", id: r.id, url: r.url, width: r.width ?? 0, height: r.height ?? 0, label: EDIT_META[t.edit!.op].label, taskId: t.id });
    window.history.replaceState(null, "", `/edit?src=result:${r.id}`);
  }

  async function submit() {
    if (!model) return;
    setError(null);
    let mask: Blob | null = null;
    if (meta.mask) {
      mask = (await maskRef.current?.toBlob()) ?? null;
      if (!mask) return setError("先在图上涂抹要修改的区域");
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
    if (meta.mask) maskRef.current?.clear();
    router.refresh();
  }

  // 快捷键：[ ] 调笔刷，B / E 切换画笔和橡皮，Ctrl+Z 撤销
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
      } else return;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [meta.mask]);

  const shown = comparing && sourceOfCurrent ? sourceOfCurrent : current;
  const stageMode = comparing ? "view" : meta.mask ? "mask" : op === "outpaint" ? "outpaint" : "view";
  const canSubmit =
    !!model && !busy && (!meta.mask || strokes > 0) && (meta.prompt !== "required" || !!prompt.trim()) && (op !== "outpaint" || !expandIsEmpty(expand));
  const bigUpscale = op === "upscale" && W && Math.max(W, H) * scale > MAX_UPSCALE_SIDE;

  return (
    <main className="flex min-w-0 flex-1 flex-col md:h-[calc(100dvh-53px)]">
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <h1 className="text-[15px] font-semibold">图片编辑</h1>
        <span className="truncate text-xs text-fg-3">
          {current.label}
          {W ? ` · ${W}×${H}` : ""}
        </span>
        <div className="flex-1" />
        {sourceOfCurrent && (
          <button
            type="button"
            className={btnSmall}
            onPointerDown={() => setComparing(true)}
            onPointerUp={() => setComparing(false)}
            onPointerLeave={() => setComparing(false)}
            onKeyDown={(e) => e.key === " " && setComparing(true)}
            onKeyUp={() => setComparing(false)}
            aria-pressed={comparing}
            title="按住查看编辑前的图"
          >
            <Icon name="compare" size={13} />
            按住对比
          </button>
        )}
        <a href={current.url} download className={btnSmall}>
          <Icon name="download" size={13} />
          下载
        </a>
        <Link href="/edit" className={btnSmall}>
          换一张图
        </Link>
      </div>

      <div className="flex min-h-0 flex-1 max-md:flex-col">
        {/* 操作 */}
        <div role="radiogroup" aria-label="编辑操作" className="flex shrink-0 gap-1 border-line p-2 max-md:overflow-x-auto max-md:border-b md:w-[76px] md:flex-col md:border-r">
          {OPS.map((o) => {
            const available = models.some((m) => m.editOps.includes(o.op));
            return (
              <button
                key={o.op}
                type="button"
                role="radio"
                aria-checked={op === o.op}
                onClick={() => {
                  setOp(o.op);
                  setError(null);
                }}
                title={available ? EDIT_META[o.op].hint : `${EDIT_META[o.op].hint}（没有可用的模型）`}
                className={`flex shrink-0 flex-col items-center gap-1 rounded-[10px] px-1.5 py-2 text-[11px] transition-colors max-md:min-w-16 ${
                  op === o.op ? "bg-selected text-fg" : available ? "text-fg-2 hover:bg-hover hover:text-fg" : "text-fg-3 opacity-60 hover:bg-hover"
                }`}
              >
                <Icon name={o.icon} size={18} />
                {EDIT_META[o.op].label}
              </button>
            );
          })}
        </div>

        {/* 画面 + 版本 */}
        <div className="flex min-h-[360px] min-w-0 flex-1 flex-col">
          <Stage
            key={current.url}
            image={shown}
            mode={stageMode}
            expand={expand}
            tool={tool}
            brushSize={brush}
            onStrokes={setStrokes}
            maskRef={maskRef}
            busy={busy}
          />
          <Versions root={root} versions={versions} current={current} onSelect={select} />
        </div>

        {/* 设置 */}
        <aside className="flex shrink-0 flex-col gap-4 overflow-y-auto border-line p-4 md:w-[300px] md:border-l max-md:border-t">
          <div>
            <h2 className="text-[13px] font-semibold">{meta.label}</h2>
            <p className="mt-1 text-xs leading-relaxed text-fg-3">{meta.hint}</p>
          </div>

          {meta.mask && (
            <div className="flex flex-col gap-2.5">
              <div className="flex gap-1 rounded-[10px] border border-border bg-card p-[3px]" role="radiogroup" aria-label="涂抹工具">
                {(["brush", "eraser"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={tool === t}
                    onClick={() => setTool(t)}
                    className={`flex h-7 flex-1 items-center justify-center gap-1 rounded-[7px] text-xs ${tool === t ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
                  >
                    <Icon name={t === "brush" ? "brush" : "eraser"} size={13} />
                    {t === "brush" ? "画笔 B" : "橡皮 E"}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-fg-2">
                笔刷
                <input type="range" min={0.01} max={0.3} step={0.01} value={brush} onChange={(e) => setBrush(Number(e.target.value))} className="flex-1 accent-[var(--color-accent)]" aria-label="笔刷大小" />
              </label>
              <div className="flex gap-1.5">
                <button type="button" className={btnSmall} disabled={strokes === 0} onClick={() => maskRef.current?.undo()}>
                  <Icon name="undo" size={13} />
                  撤销
                </button>
                <button type="button" className={btnSmall} disabled={strokes === 0} onClick={() => maskRef.current?.clear()}>
                  清除涂抹
                </button>
              </div>
              <p className="text-[11px] text-fg-3">{strokes ? "涂抹范围可以比物体稍大一点，包括它的影子。" : "在图上按住拖动来涂抹。[ ] 调整笔刷大小。"}</p>
            </div>
          )}

          {op === "outpaint" && (
            <div className="flex flex-col gap-2.5">
              <div className="text-xs font-medium text-fg-2">扩成</div>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="扩图比例">
                {[...RATIOS, { label: "自定义", value: "custom" as const }].map((r) => (
                  <button
                    key={r.label}
                    type="button"
                    role="radio"
                    aria-checked={ratio === r.value}
                    onClick={() => setRatio(r.value)}
                    className={`h-8 rounded-lg border text-xs ${ratio === r.value ? "border-accent bg-accent-soft text-accent-text" : "border-border text-fg-2 hover:bg-hover"}`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
              {ratio === "custom" && (
                <div className="grid grid-cols-2 gap-2">
                  {(["top", "bottom", "left", "right"] as const).map((side) => (
                    <label key={side} className="text-[11px] text-fg-2">
                      {{ top: "上", bottom: "下", left: "左", right: "右" }[side]} {Math.round(custom[side] * 100)}%
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={custom[side]}
                        onChange={(e) => setCustom((c) => ({ ...c, [side]: Number(e.target.value) }))}
                        className="mt-1 w-full accent-[var(--color-accent)]"
                      />
                    </label>
                  ))}
                </div>
              )}
              {output && <p className="text-[11px] text-fg-3">{expandIsEmpty(expand) ? "已经是这个比例了，换一个比例或自定义" : `结果 ${output.width}×${output.height}，原图部分保持不变`}</p>}
            </div>
          )}

          {op === "upscale" && (
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="放大倍数">
                {UPSCALE_FACTORS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    role="radio"
                    aria-checked={scale === f}
                    onClick={() => setScale(f)}
                    className={`h-8 rounded-lg border text-xs ${scale === f ? "border-accent bg-accent-soft text-accent-text" : "border-border text-fg-2 hover:bg-hover"}`}
                  >
                    {f}×
                  </button>
                ))}
              </div>
              {output && (
                <p className="text-[11px] text-fg-3">
                  {bigUpscale ? `原图较大，会先缩小再放大，结果长边约 ${MAX_UPSCALE_SIDE}` : `结果 ${output.width}×${output.height}`}
                </p>
              )}
            </div>
          )}

          {meta.prompt !== "none" && (
            <label className="block text-xs font-medium text-fg-2">
              描述{meta.prompt === "optional" && <span className="font-normal text-fg-3">（可选）</span>}
              <textarea
                value={prompt}
                onChange={(e) => setPrompts((p) => ({ ...p, [op]: e.target.value }))}
                maxLength={800}
                rows={3}
                placeholder={PLACEHOLDER[op]}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSubmit) {
                    e.preventDefault();
                    void submit();
                  }
                }}
                className={`${inputCls} mt-1.5 h-auto resize-y py-2 leading-relaxed`}
              />
            </label>
          )}

          <div className="flex flex-col gap-2.5">
            {candidates.length > 1 && (
              <label className="block text-xs font-medium text-fg-2">
                模型
                <select value={model ? modelKey(model) : ""} onChange={(e) => setChosen((c) => ({ ...c, [op]: e.target.value }))} className={`${inputCls} mt-1.5`}>
                  {candidates.map((m) => (
                    <option key={modelKey(m)} value={modelKey(m)}>
                      {m.name} · {m.providerName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {meta.multi && (
              <div className="flex items-center gap-2 text-xs text-fg-2">
                张数
                <div className="flex gap-1" role="radiogroup" aria-label="张数">
                  {[1, 2, 3, 4].map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={count === c}
                      onClick={() => setCount(c)}
                      className={`size-7 rounded-md border text-xs ${count === c ? "border-accent bg-accent-soft text-accent-text" : "border-border text-fg-2 hover:bg-hover"}`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {!model && (
            <p className="rounded-lg border border-line bg-card px-3 py-2 text-xs leading-relaxed text-fg-2">
              {op === "cutout"
                ? "自动抠图没有开启（CUTOUT_MODEL=off），请联系管理员。"
                : `还没有支持「${meta.label}」的模型。管理员可以在「管理后台 → 模型渠道」里给模型勾选「图片编辑」（${OP_SUPPORT[op]}）。`}
            </p>
          )}
          <ErrorNote>{error}</ErrorNote>

          <div className="mt-auto flex flex-col gap-2">
            <button type="button" className={btnPrimary} disabled={!canSubmit} onClick={submit}>
              <Icon name={OPS.find((o) => o.op === op)!.icon} size={15} />
              {busy ? "提交中…" : meta.label}
            </button>
            <p className="text-center text-[11px] text-fg-3">
              {model ? (cost ? `预计消耗 ${cost} 点` : "本机处理，不消耗额度") : ""}
              {model && candidates.length === 1 ? ` · ${model.name}` : ""}
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
}

const OP_SUPPORT: Record<EditOpName, string> = {
  erase: "支持百炼 wanx2.1-imageedit、OpenAI gpt-image",
  inpaint: "支持百炼 wanx2.1-imageedit、OpenAI gpt-image",
  outpaint: "支持百炼 wanx2.1-imageedit、OpenAI gpt-image",
  upscale: "支持百炼 wanx2.1-imageedit",
  instruct: "能接收参考图的出图模型都可以，比如 Seedream、Gemini、gpt-image",
  remove_text: "能接收参考图的出图模型都可以",
  cutout: "",
};

/** 底部的版本条：最初的图 + 每次编辑的结果（排队中、失败的也显示）。 */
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
  const tile = "relative size-[68px] shrink-0 overflow-hidden rounded-lg border-2";
  return (
    <div ref={ref} className="flex shrink-0 gap-2 overflow-x-auto border-t border-line px-3 py-2.5" role="list" aria-label="编辑记录">
      <button
        type="button"
        role="listitem"
        onClick={() => onSelect(null)}
        className={`${tile} ${current.kind === root.kind && current.id === root.id ? "border-accent" : "border-transparent hover:border-border"}`}
        aria-label={`原图${current.id === root.id ? "（当前）" : ""}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={root.url} alt="" className="checker size-full object-contain" />
        <span className="absolute inset-x-0 bottom-0 bg-black/55 py-0.5 text-center text-[10px] text-white">原图</span>
      </button>
      {versions.map((t) => {
        const label = EDIT_META[t.edit?.op ?? "instruct"].label;
        if (isActive(t))
          return (
            <div key={t.id} role="listitem" className={`${tile} grid place-items-center border-dashed border-border bg-card`} aria-label={`${label}处理中`}>
              <span className="size-5 animate-spin rounded-full border-2 border-fg-3 border-t-accent" aria-hidden="true" />
              <span className="absolute inset-x-0 bottom-0 py-0.5 text-center text-[10px] text-fg-3">{label}</span>
            </div>
          );
        if (t.status !== "succeeded" || t.results.length === 0)
          return (
            <div key={t.id} role="listitem" className={`${tile} grid place-items-center border-danger-line bg-danger-soft p-1 text-center text-[10px] leading-tight text-danger`} title={t.error ?? ""}>
              {label}失败
            </div>
          );
        return t.results.map((r, i) => (
          <button
            key={r.id}
            type="button"
            role="listitem"
            onClick={() => onSelect(t, r)}
            className={`${tile} ${current.id === r.id ? "border-accent" : "border-transparent hover:border-border"}`}
            aria-label={`${label}${t.results.length > 1 ? ` ${i + 1}` : ""}${current.id === r.id ? "（当前）" : ""}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={r.url} alt="" loading="lazy" className="checker size-full object-contain" />
            <span className="absolute inset-x-0 bottom-0 bg-black/55 py-0.5 text-center text-[10px] text-white">
              {label}
              {t.results.length > 1 ? ` ${i + 1}` : ""}
            </span>
          </button>
        ));
      })}
    </div>
  );
}
