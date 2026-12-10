"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { isGenKind } from "@feiai/core/canvas-graph";
import { api } from "@/lib/client";
import type { WorkflowView } from "@/lib/types";
import { Icon } from "../icon";
import { ErrorNote } from "../ui";

interface CanvasItem {
  id: string;
  name: string;
  nodes: number;
  tasks: number;
  workflowVersion: number | null;
  updatedAt: string;
}

export function CanvasList({
  canvases,
  workflows,
  tab,
  isAdmin,
}: {
  canvases: CanvasItem[];
  workflows: WorkflowView[];
  tab: "mine" | "workflows";
  isAdmin: boolean;
}) {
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

  async function fork(w: WorkflowView) {
    setBusy(w.id);
    const res = await api<{ id: string }>(`/api/workflows/${w.id}/fork`, { method: "POST" });
    if (!res.ok) {
      setBusy(null);
      return setError(res.error);
    }
    router.push(`/canvas/${res.data.id}`);
  }

  async function removeWorkflow(w: WorkflowView) {
    if (!confirm(`删除工作流「${w.name}」？用它跑过的批次不受影响，来源画布也会保留。`)) return;
    setBusy(w.id);
    const res = await api(`/api/workflows/${w.id}`, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }

  const tabCls = (active: boolean) =>
    `inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] transition-colors duration-150 ${
      active ? "bg-selected text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
    }`;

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
      <nav aria-label="画布分区" className="mb-5 flex gap-1 border-b border-line pb-3">
        <Link href="/canvas" className={tabCls(tab === "mine")} aria-current={tab === "mine" ? "page" : undefined}>
          我的画布 <span className="text-fg-3 tabular-nums">{canvases.length}</span>
        </Link>
        <Link href="/canvas?tab=workflows" className={tabCls(tab === "workflows")} aria-current={tab === "workflows" ? "page" : undefined}>
          团队工作流 <span className="text-fg-3 tabular-nums">{workflows.length}</span>
        </Link>
      </nav>
      <div className="mb-4">
        <ErrorNote>{error}</ErrorNote>
      </div>

      {tab === "workflows" ? (
        <WorkflowGrid workflows={workflows} busy={busy} isAdmin={isAdmin} onFork={fork} onRemove={removeWorkflow} />
      ) : canvases.length === 0 ? (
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
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{c.name}</span>
                  {c.workflowVersion !== null && (
                    <span title="已发布为工作流" className="inline-flex h-5 shrink-0 items-center gap-1 rounded bg-accent-soft px-1.5 text-[11px] text-accent-text">
                      <Icon name="columns" size={11} />
                      工作流 v{c.workflowVersion}
                    </span>
                  )}
                </div>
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

function WorkflowGrid({
  workflows,
  busy,
  isAdmin,
  onFork,
  onRemove,
}: {
  workflows: WorkflowView[];
  busy: string | null;
  isAdmin: boolean;
  onFork: (w: WorkflowView) => void;
  onRemove: (w: WorkflowView) => void;
}) {
  if (workflows.length === 0) {
    return (
      <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-20 text-center text-[13px] leading-relaxed text-fg-2">
        <Icon name="columns" size={22} className="text-fg-3" />
        <div>
          还没有工作流。在画布里把多步流程搭好（比如先出白底图、再合成场景），
          <br className="max-sm:hidden" />
          点右上角「发布为工作流」，团队成员就能在批量生产里一次跑几十个商品。
        </div>
      </div>
    );
  }
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
      {workflows.map((w) => {
        const steps = (w.graph.nodes as { type: string }[]).filter((n) => isGenKind(n.type)).length;
        return (
          <li key={w.id} className="flex flex-col rounded-xl border border-line bg-card p-4 transition-colors hover:border-border">
            {/* 流程示意：商品 → N 步 → 输出 */}
            <div className="mb-3 flex h-16 items-center justify-center gap-2 rounded-lg bg-canvas px-3 text-[11px] text-fg-2 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:14px_14px]">
              <span className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-panel px-1.5">
                <Icon name="package" size={11} />
                商品
              </span>
              <span className="h-px w-4 bg-border" />
              <span className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-panel px-1.5">
                <Icon name="sparkle" size={11} />
                {steps} 步
              </span>
              <span className="h-px w-4 bg-border" />
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-accent px-1.5 font-medium text-accent-fg">
                <Icon name="columns" size={11} />
                {w.form.outputs.length} 个输出
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{w.name}</span>
              <span className="text-[11px] text-fg-3">v{w.version}</span>
            </div>
            <p className="mt-1 line-clamp-2 min-h-[2lh] text-xs leading-relaxed text-fg-2">{w.description || "（没有说明）"}</p>
            <div className="mt-2 flex flex-wrap gap-1">
              {w.form.outputs.map((o) => (
                <span key={o.node} className="inline-flex h-5 items-center rounded bg-control px-1.5 text-[11px] text-fg-2">
                  {o.label}
                </span>
              ))}
            </div>
            <div className="mt-2 text-[11.5px] text-fg-3">
              {w.mine ? "我" : w.author} · {new Date(w.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })} 更新
              {w.form.fields.length > 0 && ` · ${w.form.fields.length} 个可调参数`}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
              <Link
                href={`/batch/new?workflow=${w.id}`}
                className="inline-flex h-7 items-center gap-1 rounded-md bg-accent px-2.5 text-xs font-semibold text-accent-fg hover:opacity-90"
              >
                <Icon name="layers" size={12} />
                批量生产
              </Link>
              {w.canvasId ? (
                <Link href={`/canvas/${w.canvasId}`} className="inline-flex h-7 items-center rounded-md border border-border px-2.5 text-xs text-fg-btn hover:bg-hover">
                  打开画布
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={busy === w.id}
                  onClick={() => onFork(w)}
                  title="复制成自己的画布，可以在上面修改后发布成新的工作流"
                  className="inline-flex h-7 items-center rounded-md border border-border px-2.5 text-xs text-fg-btn hover:bg-hover disabled:opacity-50"
                >
                  复制到我的画布
                </button>
              )}
              <span className="flex-1" />
              {(w.mine || isAdmin) && (
                <button
                  type="button"
                  disabled={busy === w.id}
                  onClick={() => onRemove(w)}
                  aria-label={`删除工作流 ${w.name}`}
                  title="删除工作流"
                  className="grid size-7 place-items-center rounded-md text-fg-3 hover:bg-hover hover:text-danger disabled:opacity-50"
                >
                  <Icon name="trash" size={13} />
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
