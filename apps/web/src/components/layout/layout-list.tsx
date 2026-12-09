"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import type { LayoutSummaryView } from "@/lib/types";
import { Icon } from "../icon";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, inputCls } from "../ui";
import { SIZE_PRESETS } from "./presets";

export function LayoutList({ layouts }: { layouts: LayoutSummaryView[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function duplicate(l: LayoutSummaryView) {
    setBusy(l.id);
    const res = await api<{ id: string }>(`/api/layouts/${l.id}/duplicate`, { method: "POST" });
    if (!res.ok) {
      setBusy(null);
      return setError(res.error);
    }
    router.push(`/layouts/${res.data.id}`);
  }

  async function remove(l: LayoutSummaryView) {
    if (!confirm(`删除排版「${l.name}」？已经导出的图片不受影响。`)) return;
    setBusy(l.id);
    const res = await api(`/api/layouts/${l.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">排版</h1>
          <p className="mt-1 text-[13px] text-fg-3">
            做一次主图模板：标题、卖点、价格条、角标。导出时套到每张图上，文字按 SKU 自动替换，换尺寸自动重排。
          </p>
        </div>
        <button type="button" onClick={() => setCreating(true)} className={`${btnPrimary} h-8 px-3 text-[12.5px]`}>
          <Icon name="plus" size={14} strokeWidth={2.2} />
          新建排版
        </button>
      </div>
      <div className="mb-4">
        <ErrorNote>{error}</ErrorNote>
      </div>

      {layouts.length === 0 ? (
        <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border py-24 text-center text-[13px] text-fg-2">
          <Icon name="artboard" size={22} className="text-fg-3" />
          还没有排版模板。新建一个，默认带好标题、卖点和标签。
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
          {layouts.map((l) => (
            <li key={l.id} className="group relative rounded-xl border border-line bg-card transition-colors hover:border-border">
              <Link href={`/layouts/${l.id}`} className="block p-3">
                <div className="checker mb-3 grid aspect-square place-items-center overflow-hidden rounded-lg">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={l.thumbUrl}
                    alt={`${l.name} 缩略图`}
                    loading="lazy"
                    className="max-h-full max-w-full object-contain shadow-sm"
                    style={{ aspectRatio: `${l.width} / ${l.height}` }}
                  />
                </div>
                <div className="truncate px-0.5 text-[13.5px] font-medium">{l.name}</div>
                <div className="mt-1 px-0.5 text-xs text-fg-3 tabular-nums">
                  {l.width}×{l.height} · {l.layerCount} 个图层 · {l.author}
                </div>
              </Link>
              <div className="absolute right-5 top-5 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
                <button
                  type="button"
                  aria-label={`复制 ${l.name}`}
                  title="复制"
                  disabled={busy === l.id}
                  onClick={() => duplicate(l)}
                  className="grid size-7 place-items-center rounded-md border border-border bg-panel text-fg-2 hover:text-fg"
                >
                  <Icon name="copy" size={14} />
                </button>
                {l.canEdit && (
                  <button
                    type="button"
                    aria-label={`删除 ${l.name}`}
                    title="删除"
                    disabled={busy === l.id}
                    onClick={() => remove(l)}
                    className="grid size-7 place-items-center rounded-md border border-border bg-panel text-fg-2 hover:text-danger"
                  >
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <NewLayoutDialog open={creating} onClose={() => setCreating(false)} />
    </main>
  );
}

function NewLayoutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [size, setSize] = useState(SIZE_PRESETS[0]!.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = SIZE_PRESETS.find((x) => x.id === size)!;
    setBusy(true);
    setError(null);
    const res = await api<{ id: string }>("/api/layouts", {
      body: { name: name.trim() || "未命名排版", width: p.width, height: p.height },
    });
    if (!res.ok) {
      setBusy(false);
      return setError(res.error);
    }
    router.push(`/layouts/${res.data.id}`);
  }

  return (
    <Dialog open={open} onClose={onClose} title="新建排版" width={460}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="名称">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="比如：双 12 主图" className={inputCls} autoFocus />
        </Field>
        <div>
          <div className="mb-1.5 text-xs font-medium text-fg-2">画板尺寸 <span className="font-normal text-fg-3">之后可以改，也能导出成其他尺寸</span></div>
          <div role="radiogroup" aria-label="画板尺寸" className="grid grid-cols-3 gap-1.5 max-sm:grid-cols-2">
            {SIZE_PRESETS.map((p) => {
              const on = size === p.id;
              const k = 36 / Math.max(p.width, p.height);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSize(p.id)}
                  className={`flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-xs transition-colors ${
                    on ? "border-accent bg-accent-soft text-fg" : "border-border text-fg-2 hover:text-fg"
                  }`}
                >
                  <span className="grid h-9 place-items-center">
                    <span className={`block rounded-[3px] border-[1.5px] ${on ? "border-accent" : "border-fg-3"}`} style={{ width: p.width * k, height: p.height * k }} />
                  </span>
                  {p.label}
                  <span className="text-[10.5px] text-fg-3 tabular-nums">
                    {p.width}×{p.height}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            创建并编辑
          </button>
        </div>
      </form>
    </Dialog>
  );
}
