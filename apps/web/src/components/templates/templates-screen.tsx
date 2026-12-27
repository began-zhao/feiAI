"use client";

import { Archive, ArchiveRestore, ChevronLeft, ChevronRight, Copy, Pencil, Plus, Search, Sparkles, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api, apiForm, fileForm } from "@/lib/client";
import type { TemplateRowView } from "@/lib/types";
import { TemplateSwatch } from "../template-swatch";
import { toast } from "../toast";
import { ConfirmDialog, Dialog, ErrorNote, Field, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

export type TemplateTool = "scene" | "white_bg" | "video";

export interface TemplatesData {
  templates: TemplateRowView[];
  isAdmin: boolean;
}

const TOOLS: { value: TemplateTool; label: string; hint: string; placeholder: string }[] = [
  {
    value: "scene",
    label: "场景风格",
    hint: "实时同步至创作首页、批量矩阵与画布，自动融合商品卖点",
    placeholder: "北欧风格室内，浅色木纹桌面，清晨柔和侧逆光，浅景深，干净留白",
  },
  {
    value: "white_bg",
    label: "白底棚拍",
    hint: "实时同步至创作首页与批量矩阵，控制棚拍打光与接触底影",
    placeholder: "纯白背景 #FFFFFF，商品居中，柔和自然投影，电商主图规范",
  },
  {
    value: "video",
    label: "视频运镜",
    hint: "实时同步至创作首页视频模式与画布视频节点，描述镜头运动与节奏",
    placeholder: "镜头从中景缓慢平稳推近到商品特写，突出材质与细节，背景稳定自然",
  },
];

const SWATCH_PRESETS: { name: string; pair: [string, string] }[] = [
  { name: "北欧暖木", pair: ["#EADFCF", "#B88B5F"] },
  { name: "极简洞石", pair: ["#E5E3DE", "#9C988F"] },
  { name: "黑曜轻奢", pair: ["#262B36", "#0C0E13"] },
  { name: "夏日水韵", pair: ["#7CC2D8", "#27667E"] },
  { name: "棚拍纯白", pair: ["#F5F5F7", "#DCDCE2"] },
];

type Editing = { mode: "new"; tool: TemplateTool } | { mode: "edit"; template: TemplateRowView };

/** 模板排版 · 风格模板库（与「主图排版」共享统一双行无边框顶栏，常态纯画廊去噪） */
export function TemplatesScreen({ templates, isAdmin }: TemplatesData) {
  const router = useRouter();
  const [tool, setTool] = useState<TemplateTool>("scene");
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [archiving, setArchiving] = useState<TemplateRowView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const ofTool = useMemo(
    () =>
      templates.filter(
        (t) => t.tool === tool && (!q || `${t.name} ${t.prompt} ${t.author ?? ""}`.toLowerCase().includes(q)),
      ),
    [templates, tool, q],
  );
  const active = ofTool.filter((t) => !t.archived);
  const archived = ofTool.filter((t) => t.archived);
  const totalArchivedOfTool = templates.filter((t) => t.tool === tool && t.archived).length;
  const meta = TOOLS.find((t) => t.value === tool)!;

  async function act(id: string, call: () => Promise<{ ok: boolean; error?: string }>, successMsg?: string) {
    setBusy(id);
    setError(null);
    const res = await call();
    setBusy(null);
    if (!res.ok) setError(res.error ?? "操作失败");
    else {
      if (successMsg) toast.success(successMsg);
      router.refresh();
    }
  }
  const patch = (id: string, body: Record<string, unknown>, msg?: string) =>
    act(id, () => api(`/api/templates/${id}`, { method: "PATCH", body }), msg);

  function card(t: TemplateRowView, i: number) {
    return (
      <li
        key={t.id}
        onClick={() => {
          if (t.canEdit) setEditing({ mode: "edit", template: t });
        }}
        className={`group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-panel p-2 transition-colors hover:border-border-strong ${
          t.canEdit ? "cursor-pointer" : ""
        } ${t.archived ? "opacity-65" : ""}`}
      >
        <div className="relative overflow-hidden rounded-xl">
          <TemplateSwatch
            template={t}
            split
            className="aspect-[4/3] w-full rounded-xl transition-transform duration-300 group-hover:scale-[1.03]"
          />

          {/* 右上角悬停轻磨砂操作组（常态隐藏，彻底消除底部按钮噪点） */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100"
          >
            {t.canEdit && (
              <button
                type="button"
                title="编辑模板"
                aria-label={`编辑 ${t.name}`}
                disabled={!!busy}
                onClick={() => setEditing({ mode: "edit", template: t })}
                className="glass-sm grid size-7 place-items-center rounded-lg text-white/90 transition-colors hover:text-white"
              >
                <Pencil className="size-3.5" strokeWidth={1.85} />
              </button>
            )}
            <button
              type="button"
              title="复制一份"
              aria-label={`复制 ${t.name}`}
              disabled={!!busy}
              onClick={() =>
                void act(t.id, () => api(`/api/templates/${t.id}/duplicate`, { method: "POST" }), `已复制模板「${t.name}」`)
              }
              className="glass-sm grid size-7 place-items-center rounded-lg text-white/90 transition-colors hover:text-white"
            >
              <Copy className="size-3.5" strokeWidth={1.85} />
            </button>
            {t.canEdit && (
              <button
                type="button"
                title={t.archived ? "恢复模板" : "归档模板"}
                aria-label={t.archived ? `恢复 ${t.name}` : `归档 ${t.name}`}
                disabled={!!busy}
                onClick={() => (t.archived ? void patch(t.id, { archived: false }, "已恢复模板") : setArchiving(t))}
                className={`glass-sm grid size-7 place-items-center rounded-lg transition-colors ${
                  t.archived ? "text-white/90 hover:text-white" : "text-white/90 hover:text-danger"
                }`}
              >
                {t.archived ? <ArchiveRestore className="size-3.5" strokeWidth={1.85} /> : <Archive className="size-3.5" strokeWidth={1.85} />}
              </button>
            )}
          </div>

          {isAdmin && !t.archived && !q && active.length > 1 && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-2 bottom-2 flex overflow-hidden rounded-lg border border-white/15 bg-black/55 text-white opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100"
            >
              <button
                type="button"
                className="grid size-6.5 place-items-center hover:bg-white/15 disabled:opacity-35"
                disabled={!!busy || i === 0}
                onClick={() => void patch(t.id, { move: "up" })}
                aria-label={`${t.name} 前移`}
                title="前移"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                className="grid size-6.5 place-items-center border-l border-white/15 hover:bg-white/15 disabled:opacity-35"
                disabled={!!busy || i === active.length - 1}
                onClick={() => void patch(t.id, { move: "down" })}
                aria-label={`${t.name} 后移`}
                title="后移"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-col px-1.5 pt-2.5 pb-1">
          <div className="flex items-center justify-between gap-1.5">
            <span className="truncate text-[13px] font-semibold text-fg">{t.name}</span>
            {t.archived ? (
              <span className="shrink-0 rounded-full bg-pill px-2 py-0.5 text-[10px] text-fg-3">已归档</span>
            ) : (
              <span className="shrink-0 text-[10.5px] text-fg-3">{t.author ?? "内置"}</span>
            )}
          </div>
          <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-fg-3" title={t.prompt}>
            {t.prompt}
          </p>
        </div>
      </li>
    );
  }

  return (
    <main className="flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      <header className="sticky top-0 z-20 bg-bg/92 px-6 pt-5 pb-3 backdrop-blur-md md:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-3">
          <div className="no-scrollbar flex items-center gap-6 overflow-x-auto whitespace-nowrap">
            <Link href="/layouts" className="pb-1 text-sm font-medium text-fg-3 transition-colors hover:text-fg-2">
              主图排版
            </Link>
            <Link href="/templates" className="relative pb-1 text-sm font-semibold text-fg">
              风格模板
              <span className="ml-1.5 text-xs font-normal text-fg-3 tabular-nums">
                {templates.filter((x) => !x.archived).length}
              </span>
              <span className="absolute inset-x-0 -bottom-[13px] h-[2px] rounded-full bg-fg" />
            </Link>
          </div>
          <button
            type="button"
            onClick={() => setEditing({ mode: "new", tool })}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
          >
            <Plus className="size-3.5" strokeWidth={2.2} />
            新建风格模板
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div role="tablist" aria-label="风格类型" className="flex flex-wrap items-center gap-1">
            {TOOLS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={tool === t.value}
                onClick={() => setTool(t.value)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 font-medium transition-colors ${
                  tool === t.value ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
                }`}
              >
                <span>{t.label}</span>
                <span className="text-[11px] text-fg-3 tabular-nums">
                  {templates.filter((x) => x.tool === t.value && !x.archived).length}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="hidden text-fg-3 xl:inline">{meta.hint}</span>
            {totalArchivedOfTool > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className={`h-7 rounded-full px-3 transition-colors ${
                  showArchived ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
                }`}
              >
                {showArchived ? `隐藏归档 (${totalArchivedOfTool})` : `已归档 (${totalArchivedOfTool})`}
              </button>
            )}
            <label className="relative block w-48 max-sm:w-full">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3" strokeWidth={1.75} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                type="search"
                placeholder="搜索名称或提示词…"
                aria-label="搜索模板"
                className="h-7.5 w-full rounded-full border border-border bg-pill pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 focus:border-border-strong"
              />
            </label>
          </div>
        </div>
      </header>

      <div className="flex-1 px-6 pt-3 md:px-10">
        {error && (
          <div className="mb-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}

        {active.length === 0 && (!showArchived || archived.length === 0) ? (
          <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
            <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
              <Sparkles className="size-5" strokeWidth={1.75} />
            </div>
            <div className="text-sm font-medium text-fg">{q ? "没有匹配的风格模板" : `还没有${meta.label}模板`}</div>
            {q && (
              <button type="button" onClick={() => setQuery("")} className="text-xs text-fg-2 underline-offset-2 hover:underline">
                清空搜索条件
              </button>
            )}
          </div>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {active.map(card)}
            {showArchived && archived.map(card)}
          </ul>
        )}
      </div>

      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.mode === "edit" ? `编辑风格模板 · ${editing.template.name}` : "新建风格模板"}
        width={620}
      >
        {editing && (
          <TemplateForm
            key={editing.mode === "edit" ? editing.template.id : `new-${editing.tool}`}
            editing={editing}
            onDone={() => {
              setEditing(null);
              toast.success("已保存风格模板，已同步至创作与批量");
              router.refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        )}
      </Dialog>

      <ConfirmDialog
        open={!!archiving}
        onClose={() => setArchiving(null)}
        onConfirm={async () => {
          if (!archiving) return;
          const target = archiving;
          setArchiving(null);
          await patch(target.id, { archived: true }, `已归档模板「${target.name}」`);
        }}
        title={`归档风格模板「${archiving?.name ?? ""}」？`}
        description="归档后不会出现在新建生成与画布选择列表中，可随时在页面右上角「已归档」中恢复。"
        confirmLabel="确认归档"
      />
    </main>
  );
}

function TemplateForm({ editing, onDone, onCancel }: { editing: Editing; onDone: () => void; onCancel: () => void }) {
  const t = editing.mode === "edit" ? editing.template : null;
  const [tool, setTool] = useState<TemplateTool>(t ? (t.tool as TemplateTool) : editing.mode === "new" ? editing.tool : "scene");
  const [name, setName] = useState(t?.name ?? "");
  const [prompt, setPrompt] = useState(t?.prompt ?? "");
  const [swatch, setSwatch] = useState<[string, string]>(t?.swatch ?? ["#EADFCF", "#B88B5F"]);
  const [cover, setCover] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(t?.coverUrl ?? null);
  const [removeCover, setRemoveCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const meta = TOOLS.find((x) => x.value === tool)!;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = { name: name.trim(), prompt: prompt.trim(), swatch };
    const res = t
      ? await api<{ template: { id: string } }>(`/api/templates/${t.id}`, { method: "PATCH", body })
      : await api<{ template: { id: string } }>("/api/templates", { body: { ...body, tool } });
    if (!res.ok) {
      setSaving(false);
      setError(res.error);
      return;
    }
    const id = res.data.template.id;
    const extra = cover
      ? await apiForm(`/api/templates/${id}/cover`, fileForm("image", cover), "PUT")
      : removeCover && t?.coverUrl
        ? await api(`/api/templates/${id}/cover`, { method: "DELETE" })
        : null;
    setSaving(false);
    if (extra && !extra.ok) {
      setError(`模板已保存，但封面没有上传成功：${extra.error}`);
      return;
    }
    onDone();
  }

  return (
    <form onSubmit={submit} className="grid gap-5 sm:grid-cols-[172px_1fr]">
      <div className="flex flex-col gap-2.5">
        <TemplateSwatch template={{ swatch, coverUrl: preview }} split className="aspect-[4/3] w-full rounded-2xl border border-line" />
        <label className={`${btnSmall} cursor-pointer justify-center rounded-xl`}>
          <Upload className="size-3" />
          {preview ? "更换封面" : "上传封面"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              setCover(f);
              setRemoveCover(false);
              setPreview(URL.createObjectURL(f));
            }}
          />
        </label>
        {preview && (
          <button
            type="button"
            className={`${btnSmall} justify-center rounded-xl`}
            onClick={() => {
              setCover(null);
              setPreview(null);
              setRemoveCover(true);
            }}
          >
            移除封面
          </button>
        )}

        <div className="space-y-2.5 pt-1 text-[11px] text-fg-3">
          <div className="flex items-center justify-between">
            <span className="font-medium text-fg-2">色板预览</span>
            <span>无封面时使用</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {swatch.map((color, i) => (
              <label
                key={i}
                className="relative flex cursor-pointer flex-col gap-1 rounded-lg focus-within:ring-2 focus-within:ring-cta-bg"
              >
                <span className="h-8 rounded-lg border border-border" style={{ backgroundColor: color }} />
                <span className="flex items-center justify-between">
                  {i === 0 ? "主色" : "辅色"}
                  <span className="font-mono text-[10px] text-fg-2">{color.toUpperCase()}</span>
                </span>
                <input
                  type="color"
                  aria-label={i === 0 ? "主色" : "辅色"}
                  value={color}
                  onChange={(e) => {
                    const next = e.target.value.toUpperCase();
                    setSwatch(i === 0 ? [next, swatch[1]] : [swatch[0], next]);
                  }}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between px-0.5">
            {SWATCH_PRESETS.map((p) => {
              const on = swatch[0].toUpperCase() === p.pair[0] && swatch[1].toUpperCase() === p.pair[1];
              return (
                <button
                  key={p.name}
                  type="button"
                  title={p.name}
                  aria-pressed={on}
                  onClick={() => setSwatch(p.pair)}
                  className={`size-6 rounded-full transition-transform hover:scale-110 ${
                    on ? "ring-2 ring-cta-bg ring-offset-2 ring-offset-panel" : "ring-1 ring-border"
                  }`}
                  style={{ background: `linear-gradient(135deg, ${p.pair[0]} 50%, ${p.pair[1]} 50%)` }}
                />
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3.5">
        {!t && (
          <div role="radiogroup" aria-label="模板类别" className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-pill p-1">
            {TOOLS.map((x) => (
              <button
                key={x.value}
                type="button"
                role="radio"
                aria-checked={tool === x.value}
                onClick={() => setTool(x.value)}
                className={`h-7 rounded-lg text-xs font-medium transition-colors ${
                  tool === x.value ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                }`}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}
        <Field label="模板名称">
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={30} placeholder="北欧暖木晨光" className={`${inputCls} rounded-xl`} />
        </Field>
        <Field label="提示词" hint={meta.hint}>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            required
            maxLength={800}
            rows={5}
            placeholder={meta.placeholder}
            className={`${inputCls} h-auto resize-y rounded-xl py-2 leading-relaxed`}
          />
          <span className="mt-1 block text-right font-normal text-fg-3 tabular-nums">{prompt.length} / 800</span>
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="mt-auto flex justify-end gap-2 pt-1">
          <button type="button" onClick={onCancel} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving ? "保存中…" : "保存模板"}
          </button>
        </div>
      </div>
    </form>
  );
}
