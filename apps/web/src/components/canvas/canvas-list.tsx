"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { Icon } from "../icon";
import { ErrorNote } from "../ui";

interface CanvasItem {
  id: string;
  name: string;
  nodes: number;
  tasks: number;
  updatedAt: string;
}

export function CanvasList({ canvases }: { canvases: CanvasItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy("new");
    const res = await api<{ id: string }>("/api/canvases", { body: {} });
    if (!res.ok) {
      setBusy(null);
      return setError(res.error);
    }
    router.push(`/canvas/${res.data.id}`);
  }

  async function duplicate(id: string) {
    setBusy(id);
    const res = await api<{ id: string }>(`/api/canvases/${id}/duplicate`, { method: "POST" });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  async function remove(c: CanvasItem) {
    if (!confirm(`删除画布「${c.name}」？已经生成的图片会保留在作品库里。`)) return;
    setBusy(c.id);
    const res = await api(`/api/canvases/${c.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">画布</h1>
          <p className="mt-1 text-[13px] text-fg-3">用节点把商品、模板、提示词和参考图连起来，一步步改图，最后导出。</p>
        </div>
        <button
          type="button"
          onClick={create}
          disabled={busy === "new"}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Icon name="plus" size={14} strokeWidth={2.2} />
          新建画布
        </button>
      </div>
      <ErrorNote>{error}</ErrorNote>

      {canvases.length === 0 ? (
        <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border py-24 text-center text-[13px] text-fg-2">
          <Icon name="nodes" size={22} className="text-fg-3" />
          还没有画布。新建一个，可以从示例开始。
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
          {canvases.map((c) => (
            <li key={c.id} className="group relative rounded-xl border border-line bg-card transition-colors hover:border-border">
              <Link href={`/canvas/${c.id}`} className="block p-4">
                <div className="mb-3 grid h-24 place-items-center rounded-lg bg-canvas text-fg-3 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:14px_14px]">
                  <Icon name="nodes" size={22} />
                </div>
                <div className="truncate text-[13.5px] font-medium">{c.name}</div>
                <div className="mt-1 text-xs text-fg-3">
                  {c.nodes} 个节点 · 生成 {c.tasks} 次 · {new Date(c.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                </div>
              </Link>
              <div className="absolute top-3 right-3 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => duplicate(c.id)}
                  aria-label={`复制画布 ${c.name}`}
                  title="复制"
                  className="grid size-7 place-items-center rounded-md border border-border bg-panel text-fg-2 hover:text-fg"
                >
                  <Icon name="copy" size={13} />
                </button>
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => remove(c)}
                  aria-label={`删除画布 ${c.name}`}
                  title="删除"
                  className="grid size-7 place-items-center rounded-md border border-border bg-panel text-fg-2 hover:text-danger"
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
