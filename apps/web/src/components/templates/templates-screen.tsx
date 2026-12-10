"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, apiForm, fileForm } from "@/lib/client";
import type { TemplateRowView } from "@/lib/types";
import { Icon } from "../icon";
import { TemplateSwatch } from "../template-swatch";
import { Dialog, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

export type TemplateTool = "scene" | "white_bg" | "video";

export interface TemplatesData {
  templates: TemplateRowView[];
  isAdmin: boolean;
}

const TOOLS: { value: TemplateTool; label: string; hint: string; placeholder: string }[] = [
  {
    value: "scene",
    label: "场景",
    hint: "场景图的背景和氛围，会和商品信息、用户补充的描述拼成提示词",
    placeholder: "北欧风格室内，浅色木纹桌面，清晨柔和侧逆光，浅景深，干净留白",
  },
  { value: "white_bg", label: "白底背景", hint: "白底图、影棚图的背景要求", placeholder: "纯白背景 #FFFFFF，商品居中，柔和自然投影，电商主图规范" },
  {
    value: "video",
    label: "视频镜头",
    hint: "图生视频的镜头和画面里的运动；画面本身由首帧决定",
    placeholder: "镜头从中景缓慢平稳地推近到商品特写，突出材质和细节，背景保持稳定",
  },
];

type Editing = { mode: "new"; tool: TemplateTool } | { mode: "edit"; template: TemplateRowView };

/** 模板管理页。 */
export function TemplatesScreen({ templates, isAdmin }: TemplatesData) {
  const router = useRouter();
  const [tool, setTool] = useState<TemplateTool>("scene");
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const ofTool = templates.filter((t) => t.tool === tool);
  const active = ofTool.filter((t) => !t.archived);
  const archived = ofTool.filter((t) => t.archived);
  const meta = TOOLS.find((t) => t.value === tool)!;

  async function act(id: string, call: () => Promise<{ ok: boolean; error?: string }>) {
    setBusy(id);
    setError(null);
    const res = await call();
    setBusy(null);
    if (!res.ok) setError(res.error ?? "操作失败");
    else router.refresh();
  }
  const patch = (id: string, body: Record<string, unknown>) => act(id, () => api(`/api/templates/${id}`, { method: "PATCH", body }));

  function card(t: TemplateRowView, i: number) {
    return (
      <li key={t.id} className={`flex flex-col rounded-xl border border-line bg-card p-1.5 ${t.archived ? "opacity-70" : ""}`}>
        <div className="relative">
          <TemplateSwatch template={t} split className="aspect-[3/4] w-full rounded-[10px]" />
          {isAdmin && !t.archived && active.length > 1 && (
            // 排序放在封面角上，操作行留给编辑、复制、归档
            <div className="absolute right-1.5 bottom-1.5 flex overflow-hidden rounded-lg border border-white/15 bg-black/55 text-white backdrop-blur-sm">
              <button
                type="button"
                className="grid size-7 place-items-center hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent"
                disabled={!!busy || i === 0}
                onClick={() => patch(t.id, { move: "up" })}
                aria-label={`${t.name} 前移`}
                title="前移"
              >
                <Icon name="chevronLeft" size={13} />
              </button>
              <button
                type="button"
                className="grid size-7 place-items-center border-l border-white/15 hover:bg-white/15 disabled:opacity-35 disabled:hover:bg-transparent"
                disabled={!!busy || i === active.length - 1}
                onClick={() => patch(t.id, { move: "down" })}
                aria-label={`${t.name} 后移`}
                title="后移"
              >
                <Icon name="chevronRight" size={13} />
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-1 flex-col px-1 pt-2.5 pb-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-medium">{t.name}</span>
            {t.archived && <span className="shrink-0 rounded bg-chip px-1.5 text-[10.5px] text-fg-3">已归档</span>}
          </div>
          <p className="mt-1 line-clamp-3 text-[11.5px] leading-relaxed text-fg-2" title={t.prompt}>
            {t.prompt}
          </p>
          <div className="mt-1.5 text-[11px] text-fg-3">{t.author ? `${t.author} 创建` : "内置模板"}</div>
          <div className="mt-auto flex items-center gap-1 pt-2.5">
            {t.canEdit && (
              <button type="button" className={btnSmall} disabled={!!busy} onClick={() => setEditing({ mode: "edit", template: t })}>
                编辑
              </button>
            )}
            <button
              type="button"
              className={btnSmall}
              disabled={!!busy}
              onClick={() => act(t.id, () => api(`/api/templates/${t.id}/duplicate`, { method: "POST" }))}
              aria-label={`复制 ${t.name}`}
              title="复制一份"
            >
              <Icon name="copy" size={12} />
            </button>
            {t.canEdit && (
              <button type="button" className={`${btnSmall} ml-auto ${t.archived ? "" : "text-danger"}`} disabled={!!busy} onClick={() => patch(t.id, { archived: !t.archived })}>
                {t.archived ? "恢复" : "归档"}
              </button>
            )}
          </div>
        </div>
      </li>
    );
  }

  return (
    <main className="min-w-0 flex-1 px-7 py-6 pb-24 max-sm:px-4">
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">模板</h1>
          <p className="mt-1 text-[13px] text-fg-3">工作台、批量生产和画布里用的模板，团队共享。所有人都能新建；创建者和管理员可以修改、归档。</p>
        </div>
        <button type="button" onClick={() => setEditing({ mode: "new", tool })} className={`${btnPrimary} h-8 px-3 text-[12.5px]`}>
          <Icon name="plus" size={14} strokeWidth={2.2} />
          新建模板
        </button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2.5">
        <div role="tablist" aria-label="工具" className="flex gap-1 rounded-[10px] border border-border bg-card p-[3px]">
          {TOOLS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={tool === t.value}
              onClick={() => setTool(t.value)}
              className={`h-[28px] rounded-[7px] px-3 text-xs transition-colors ${tool === t.value ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
            >
              {t.label}{" "}
              <span className="text-fg-3">{templates.filter((x) => x.tool === t.value && !x.archived).length}</span>
            </button>
          ))}
        </div>
        <span className="text-xs text-fg-3">{meta.hint}</span>
        <span className="flex-1" />
        {archived.length > 0 && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-fg-2">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-[var(--accent)]" />
            显示已归档（{archived.length}）
          </label>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {active.length === 0 && !showArchived ? (
        <div className="grid place-items-center rounded-2xl border border-dashed border-border py-24 text-[13px] text-fg-2">还没有{meta.label}模板</div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4">
          {active.map(card)}
          {showArchived && archived.map(card)}
        </ul>
      )}

      <Dialog open={!!editing} onClose={() => setEditing(null)} title={editing?.mode === "edit" ? `编辑模板 · ${editing.template.name}` : "新建模板"} width={620}>
        {editing && (
          <TemplateForm
            key={editing.mode === "edit" ? editing.template.id : `new-${editing.tool}`}
            editing={editing}
            onDone={() => {
              setEditing(null);
              router.refresh();
            }}
            onCancel={() => setEditing(null)}
          />
        )}
      </Dialog>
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
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[160px_1fr]">
      <div className="flex flex-col gap-2">
        <TemplateSwatch template={{ swatch, coverUrl: preview }} split className="aspect-[3/4] w-full rounded-xl border border-line" />
        <label className={`${btnSmall} cursor-pointer justify-center`}>
          <Icon name="upload" size={12} />
          {preview ? "换封面" : "上传封面"}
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
            className={`${btnSmall} justify-center`}
            onClick={() => {
              setCover(null);
              setPreview(null);
              setRemoveCover(true);
            }}
          >
            去掉封面
          </button>
        )}
        <div className="flex items-center gap-2 text-[11px] text-fg-3">
          占位色
          <input type="color" aria-label="占位色上" value={swatch[0]} onChange={(e) => setSwatch([e.target.value.toUpperCase(), swatch[1]])} className="h-6 w-7 cursor-pointer" />
          <input type="color" aria-label="占位色下" value={swatch[1]} onChange={(e) => setSwatch([swatch[0], e.target.value.toUpperCase()])} className="h-6 w-7 cursor-pointer" />
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3.5">
        {!t && (
          <div role="radiogroup" aria-label="用于" className="grid grid-cols-3 gap-1 rounded-[10px] border border-border bg-card p-[3px]">
            {TOOLS.map((x) => (
              <button
                key={x.value}
                type="button"
                role="radio"
                aria-checked={tool === x.value}
                onClick={() => setTool(x.value)}
                className={`h-[28px] rounded-[7px] text-xs transition-colors ${tool === x.value ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}
        <label className="text-xs font-medium text-fg-2">
          名称
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={30} placeholder="北欧暖木" className={`${inputCls} mt-1.5`} />
        </label>
        <label className="text-xs font-medium text-fg-2">
          提示词 <span className="font-normal text-fg-3">{meta.hint}</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            required
            maxLength={800}
            rows={6}
            placeholder={meta.placeholder}
            className={`${inputCls} mt-1.5 h-auto resize-y py-2 leading-relaxed`}
          />
          <span className="mt-1 block text-right font-normal text-fg-3">{prompt.length} / 800</span>
        </label>
        {error && (
          <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <div className="mt-auto flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={saving} className={btnPrimary}>
            {saving ? "保存中…" : "保存"}
          </button>
        </div>
      </div>
    </form>
  );
}
