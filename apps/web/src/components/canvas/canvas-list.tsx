"use client";

import { isGenKind } from "@feiai/core/canvas-graph";
import {
  ArrowRight,
  Copy,
  GitBranch,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Workflow,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/client";
import type { WorkflowView } from "@/lib/types";
import { toast } from "../toast";
import { ConfirmDialog, ErrorNote } from "../ui";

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
  const [query, setQuery] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<
    | { kind: "canvas"; item: CanvasItem }
    | { kind: "workflow"; item: WorkflowView }
    | null
  >(null);

  const filteredCanvases = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return canvases;
    return canvases.filter((c) => c.name.toLowerCase().includes(q));
  }, [canvases, query]);

  const filteredWorkflows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return workflows;
    return workflows.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        w.description.toLowerCase().includes(q) ||
        w.form.outputs.some((o) => o.label.toLowerCase().includes(q)),
    );
  }, [workflows, query]);

  async function create() {
    setBusy("new");
    setError(null);
    const res = await api<{ id: string }>("/api/canvases", { body: {} });
    if (!res.ok) {
      setBusy(null);
      setError(res.error);
      return;
    }
    router.push(`/canvas/${res.data.id}`);
  }

  async function duplicate(c: CanvasItem) {
    setBusy(c.id);
    setError(null);
    const res = await api<{ id: string }>(`/api/canvases/${c.id}/duplicate`, { method: "POST" });
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    toast.success(`已复制画布「${c.name}」`);
    router.refresh();
  }

  async function confirmRemove() {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);
    setBusy(target.item.id);
    setError(null);
    const url = target.kind === "canvas" ? `/api/canvases/${target.item.id}` : `/api/workflows/${target.item.id}`;
    const res = await api(url, { method: "DELETE" });
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    toast.success(target.kind === "canvas" ? `已删除画布「${target.item.name}」` : `已删除工作流「${target.item.name}」`);
    router.refresh();
  }

  async function fork(w: WorkflowView) {
    setBusy(w.id);
    setError(null);
    const res = await api<{ id: string }>(`/api/workflows/${w.id}/fork`, { method: "POST" });
    if (!res.ok) {
      setBusy(null);
      setError(res.error);
      return;
    }
    router.push(`/canvas/${res.data.id}`);
  }

  const tabCls = (active: boolean) =>
    `inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors ${
      active ? "bg-pill-active text-fg shadow-xs" : "text-fg-2 hover:bg-hover hover:text-fg"
    }`;

  return (
    <main className="w-full min-w-0 flex-1 px-4 py-6 pb-20 md:px-8">
      {/* 2 行无框统一顶栏 */}
      <header className="mb-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold tracking-tight text-fg">画布与工作流</h1>
            <p className="mt-1 text-xs text-fg-3">编排工作流，让爆款可复刻 — 串联商品、模板、生成与精修节点，一键发布团队复用</p>
          </div>
          <button
            type="button"
            onClick={create}
            disabled={busy === "new"}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy === "new" ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" strokeWidth={2.2} />}
            新建画布
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
          <nav aria-label="画布分区" className="inline-flex items-center gap-1 rounded-full bg-pill p-1">
            <Link href="/canvas" className={tabCls(tab === "mine")} aria-current={tab === "mine" ? "page" : undefined}>
              <Workflow className="size-3.5" strokeWidth={1.75} />
              我的画布
              <span className="text-[11px] text-fg-3 tabular-nums">{canvases.length}</span>
            </Link>
            <Link href="/canvas?tab=workflows" className={tabCls(tab === "workflows")} aria-current={tab === "workflows" ? "page" : undefined}>
              <GitBranch className="size-3.5" strokeWidth={1.75} />
              团队工作流
              <span className="text-[11px] text-fg-3 tabular-nums">{workflows.length}</span>
            </Link>
          </nav>

          <label className="relative flex w-full max-w-[260px] items-center">
            <Search className="pointer-events-none absolute left-3 size-3.5 text-fg-3" strokeWidth={1.75} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tab === "mine" ? "搜索我的画布…" : "搜索团队工作流…"}
              className="h-8 w-full rounded-full border border-border bg-card pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 focus:border-border-strong"
            />
          </label>
        </div>
      </header>

      {error && (
        <div className="mb-4">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {tab === "workflows" ? (
        <WorkflowGrid
          workflows={filteredWorkflows}
          totalCount={workflows.length}
          busy={busy}
          isAdmin={isAdmin}
          onFork={fork}
          onRemove={(item) => setConfirmTarget({ kind: "workflow", item })}
        />
      ) : filteredCanvases.length === 0 ? (
        <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border bg-card/50 px-6 py-24 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-pill text-fg-2">
            <Workflow className="size-5" strokeWidth={1.75} />
          </span>
          <div className="text-sm font-medium text-fg">{canvases.length === 0 ? "还没有画布" : "没有匹配的画布"}</div>
          <p className="max-w-sm text-xs leading-relaxed text-fg-3">
            {canvases.length === 0 ? "新建一张画布，用节点把商品、风格、生成与精修串成可复用的爆款链路。" : "换一个关键词试试。"}
          </p>
          {canvases.length === 0 && (
            <button
              type="button"
              onClick={create}
              disabled={busy === "new"}
              className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              <Plus className="size-3.5" strokeWidth={2.2} />
              从示例新建画布
            </button>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(272px,1fr))] gap-4">
          {filteredCanvases.map((c) => (
            <li
              key={c.id}
              className="group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card transition-all duration-150 hover:-translate-y-0.5 hover:border-border-strong"
            >
              <Link href={`/canvas/${c.id}`} className="flex flex-1 flex-col p-4">
                <div className="relative mb-3.5 grid h-28 place-items-center overflow-hidden rounded-xl border border-line bg-canvas [background-image:radial-gradient(var(--border-strong)_1px,transparent_1px)] [background-size:16px_16px]">
                  <div className="flex items-center gap-2 text-[11px] text-fg-2">
                    <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-elevated px-2 shadow-xs">
                      <Package className="size-3 text-accent" strokeWidth={1.8} />
                      输入
                    </span>
                    <ArrowRight className="size-3 text-fg-3" strokeWidth={1.75} />
                    <span className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-elevated px-2 shadow-xs">
                      <Sparkles className="size-3 text-accent" strokeWidth={1.8} />
                      {c.nodes} 节点
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{c.name}</span>
                  {c.workflowVersion !== null && (
                    <span
                      title="已发布为团队工作流"
                      className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 text-[10.5px] font-medium text-accent-text"
                    >
                      <GitBranch className="size-2.5" strokeWidth={2} />
                      v{c.workflowVersion}
                    </span>
                  )}
                </div>

                <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-fg-3 tabular-nums">
                  <span>
                    {c.nodes} 节点 · {c.tasks} 次运行
                  </span>
                  <span>{new Date(c.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}</span>
                </div>
              </Link>

              <div className="absolute top-3 right-3 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => duplicate(c)}
                  aria-label={`复制画布 ${c.name}`}
                  title="复制画布"
                  className="grid size-7 place-items-center rounded-lg border border-border bg-elevated/95 text-fg-2 backdrop-blur transition-colors hover:bg-hover hover:text-fg"
                >
                  <Copy className="size-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  disabled={busy === c.id}
                  onClick={() => setConfirmTarget({ kind: "canvas", item: c })}
                  aria-label={`删除画布 ${c.name}`}
                  title="删除画布"
                  className="grid size-7 place-items-center rounded-lg border border-border bg-elevated/95 text-fg-2 backdrop-blur transition-colors hover:bg-hover hover:text-danger"
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirmTarget !== null}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() => void confirmRemove()}
        danger
        title={confirmTarget?.kind === "canvas" ? `删除画布「${confirmTarget.item.name}」？` : `删除工作流「${confirmTarget?.item.name ?? ""}」？`}
        description={
          confirmTarget?.kind === "canvas"
            ? "已经生成的图片会保留在资产中心里，不会被删除。"
            : "已运行过的批量任务不受影响，来源画布也会继续保留。"
        }
        confirmLabel="确认删除"
      />
    </main>
  );
}

function WorkflowGrid({
  workflows,
  totalCount,
  busy,
  isAdmin,
  onFork,
  onRemove,
}: {
  workflows: WorkflowView[];
  totalCount: number;
  busy: string | null;
  isAdmin: boolean;
  onFork: (w: WorkflowView) => void;
  onRemove: (w: WorkflowView) => void;
}) {
  if (workflows.length === 0) {
    return (
      <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border bg-card/50 px-6 py-24 text-center">
        <span className="grid size-11 place-items-center rounded-2xl bg-pill text-fg-2">
          <GitBranch className="size-5" strokeWidth={1.75} />
        </span>
        <div className="text-sm font-medium text-fg">{totalCount === 0 ? "还没有团队工作流" : "没有匹配的工作流"}</div>
        <p className="max-w-md text-xs leading-relaxed text-fg-3">
          {totalCount === 0
            ? "在画布里把多步流程搭好（如先出白底图再合成场景），点右上角「发布为工作流」，团队成员即可在批量生产里一次跑几十个商品。"
            : "换一个关键词试试。"}
        </p>
      </div>
    );
  }

  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
      {workflows.map((w) => {
        const steps = (w.graph.nodes as { type: string }[]).filter((n) => isGenKind(n.type)).length;
        return (
          <li
            key={w.id}
            className="flex flex-col rounded-2xl border border-border bg-card p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-border-strong"
          >
            {/* 流程示意：商品 → N 步 → 输出 */}
            <div className="mb-3.5 flex h-16 items-center justify-center gap-2 rounded-xl border border-line bg-canvas px-3 text-[11px] text-fg-2 [background-image:radial-gradient(var(--border-strong)_1px,transparent_1px)] [background-size:14px_14px]">
              <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-border bg-elevated px-2">
                <Package className="size-3 text-accent" strokeWidth={1.8} />
                商品
              </span>
              <ArrowRight className="size-3 text-fg-3" strokeWidth={1.75} />
              <span className="inline-flex h-6 items-center gap-1 rounded-lg border border-border bg-elevated px-2">
                <Sparkles className="size-3 text-accent" strokeWidth={1.8} />
                {steps} 步
              </span>
              <ArrowRight className="size-3 text-fg-3" strokeWidth={1.75} />
              <span className="inline-flex h-6 items-center gap-1 rounded-lg bg-cta-bg px-2 font-semibold text-cta-fg">
                <Layers className="size-3" strokeWidth={2} />
                {w.form.outputs.length} 输出
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg">{w.name}</span>
              <span className="rounded-full bg-pill px-2 py-0.5 text-[10.5px] font-medium text-fg-2 tabular-nums">v{w.version}</span>
            </div>

            <p className="mt-1.5 line-clamp-2 min-h-[2lh] text-xs leading-relaxed text-fg-2">{w.description || "暂无流程说明"}</p>

            <div className="mt-2.5 flex flex-wrap gap-1">
              {w.form.outputs.map((o) => (
                <span key={o.node} className="inline-flex h-5 items-center rounded-md bg-pill px-2 text-[11px] text-fg-2">
                  {o.label}
                </span>
              ))}
            </div>

            <div className="mt-2.5 text-[11px] text-fg-3">
              {w.mine ? "我" : w.author} · {new Date(w.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })} 更新
              {w.form.fields.length > 0 && ` · ${w.form.fields.length} 项可调参数`}
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <Link
                href={`/batch/new?workflow=${w.id}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
              >
                <Layers className="size-3.5" strokeWidth={2} />
                批量生产
              </Link>
              {w.canvasId ? (
                <Link
                  href={`/canvas/${w.canvasId}`}
                  className="inline-flex h-8 items-center rounded-full border border-border bg-pill px-3 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
                >
                  打开画布
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={busy === w.id}
                  onClick={() => onFork(w)}
                  title="复制成自己的画布，修改后可发布成新工作流"
                  className="inline-flex h-8 items-center rounded-full border border-border bg-pill px-3 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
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
                  className="grid size-8 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-hover hover:text-danger disabled:opacity-50"
                >
                  <Trash2 className="size-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
