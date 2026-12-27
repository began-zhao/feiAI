"use client";

import {
  FIELD_META,
  exposableFields,
  fieldId,
  generateNames,
  planWorkflow,
  suggestFieldLabel,
  suggestOutputLabel,
  type FieldKey,
  type WorkflowForm,
} from "@feiai/core/canvas-workflow";
import { EDIT_META } from "@feiai/core/edit-ops";
import { AlertCircle, Crosshair, GitBranch, Layers, Package, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import type { TemplateView } from "@/lib/types";
import { ErrorNote, btnPrimary, inputCls } from "../ui";
import { NODE_META, generateOrder, isGen, type GraphEdge, type GraphNode, type Lookups } from "./graph";

export interface WorkflowDraft {
  name: string;
  description: string;
  form: WorkflowForm;
}

export interface PublishedWorkflow {
  id: string;
  name: string;
  description: string;
  version: number;
  form: WorkflowForm;
  /** 发布时的内容指纹（graphKey），用来提示「有未发布的修改」 */
  key: string;
}

const smallInput =
  "h-7 w-full min-w-0 rounded-lg border border-border bg-card px-2 text-xs text-fg outline-none focus:border-border-strong disabled:opacity-50";

/**
 * 发布为工作流的侧边浮层面板：打开时仍可直观看到画布节点上的「批量输入 / 输出 / 可调」角标。
 */
export function WorkflowPanel({
  graph,
  canvasId,
  dependencies,
  previews,
  lookups,
  templateById,
  draft,
  onChange,
  published,
  dirty,
  busy,
  error,
  done,
  onPublish,
  onClose,
  onLocate,
}: {
  canvasId: string;
  dependencies: string[];
  previews: import("./results").Work[];
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  lookups: Lookups;
  templateById: Map<string, TemplateView>;
  draft: WorkflowDraft;
  onChange: (d: WorkflowDraft) => void;
  published: PublishedWorkflow | null;
  dirty: boolean;
  busy: boolean;
  error: string | null;
  done: boolean;
  onPublish: () => void;
  onClose: () => void;
  onLocate: (nodeId: string) => void;
}) {
  const { form } = draft;
  const plan = useMemo(() => planWorkflow(graph, form, {}, lookups), [graph, form, lookups]);
  const names = useMemo(() => generateNames(graph, form), [graph, form]);
  const steps = useMemo(() => generateNames(graph), [graph]);
  const generates = useMemo(() => generateOrder(graph.nodes, graph.edges), [graph]);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const products = graph.nodes.filter((n) => n.type === "product").length;

  const groups = useMemo(() => {
    const map = new Map<string, FieldKey[]>();
    for (const f of exposableFields(graph)) map.set(f.node, [...(map.get(f.node) ?? []), f.key]);
    return [...map.entries()];
  }, [graph]);

  const set = (patch: Partial<WorkflowDraft>) => onChange({ ...draft, ...patch });
  const setForm = (patch: Partial<WorkflowForm>) => set({ form: { ...form, ...patch } });

  function toggleOutput(node: string, on: boolean) {
    if (!on) return setForm({ outputs: form.outputs.filter((o) => o.node !== node) });
    let label = suggestOutputLabel(graph, node, (id) => templateById.get(id)?.name);
    for (let i = 2; form.outputs.some((o) => o.label === label); i++) label = `${label.slice(0, 17)} ${i}`;
    const outputs = [...form.outputs, { node, label }].sort((a, b) => generates.indexOf(a.node) - generates.indexOf(b.node));
    setForm({ outputs });
  }

  function toggleField(node: string, key: FieldKey, on: boolean) {
    if (!on) return setForm({ fields: form.fields.filter((f) => fieldId(f) !== `${node}.${key}`) });
    setForm({ fields: [...form.fields, { node, key, label: suggestFieldLabel(graph, form, { node, key }) }] });
  }

  const nodeTitle = (id: string) => {
    const n = byId.get(id);
    if (!n) return "";
    if (isGen(n)) return names.get(id) ?? NODE_META[n.type].label;
    if (n.type === "template")
      return `${NODE_META.template.label}${n.data.templateId ? ` · ${templateById.get(n.data.templateId)?.name ?? "已删除"}` : ""}`;
    if (n.type === "prompt") return `${NODE_META.prompt.label}${n.data.text.trim() ? ` · ${n.data.text.trim().slice(0, 10)}` : ""}`;
    return NODE_META[n.type].label;
  };

  const blocking = plan.problems;
  const upToDate =
    !!published &&
    !dirty &&
    draft.name.trim() === published.name &&
    draft.description.trim() === published.description &&
    JSON.stringify(form) === JSON.stringify(published.form);
  const action = !published ? "发布为团队工作流" : upToDate ? `已是最新 v${published.version}` : `更新为 v${published.version + 1}`;

  return (
    <aside
      aria-label="发布为工作流"
      className="fade-in z-20 flex h-full w-[348px] shrink-0 flex-col overflow-hidden border-l border-line bg-panel max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:w-[min(360px,92vw)] max-md:shadow-float"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <GitBranch className="size-4 text-accent" strokeWidth={1.85} />
        <h2 className="flex-1 text-sm font-semibold text-fg">
          {published ? `工作流 v${published.version}` : "发布为工作流"}
          {published && dirty && <span className="ml-2 align-middle text-[11px] font-normal text-accent-text">有未发布修改</span>}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭发布面板"
          className="grid size-7 place-items-center rounded-lg text-fg-2 hover:bg-hover hover:text-fg"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        {dependencies.length > 0 && (
          <div className="rounded-xl bg-pill p-3 text-xs leading-5">
            自动带入上游 · {dependencies.length}
            <p className="text-fg-2">{dependencies.join("、")}</p>
          </div>
        )}
        {previews.length > 0 && (
          <div className="flex gap-2">
            {previews.map((r) => (
              <img key={r.id} className="size-12 rounded-xl object-cover" alt={r.label} src={r.posterUrl ?? r.url} />
            ))}
          </div>
        )}
        <p className="text-xs leading-relaxed text-fg-3">
          团队成员可在「批量生产」中复用此链路：画布中的
          <b className="font-medium text-fg-2"> 商品节点会自动替换为批量勾选的每个 SKU</b>，输出结果直接进入选图页。
        </p>

        <div className="flex flex-col gap-3">
          <label className="block text-xs font-medium text-fg-2">
            名称
            <input value={draft.name} maxLength={40} onChange={(e) => set({ name: e.target.value })} className={`${inputCls} mt-1.5 h-9`} />
          </label>
          <label className="block text-xs font-medium text-fg-2">
            说明 <span className="font-normal text-fg-3">选填，告知同事适用类目</span>
            <textarea
              value={draft.description}
              maxLength={200}
              rows={2}
              onChange={(e) => set({ description: e.target.value })}
              placeholder="例如：小家电主图，先出白底图再合成客厅场景"
              className={`${inputCls} mt-1.5 h-auto resize-none py-2 leading-relaxed`}
            />
          </label>
        </div>

        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-fg">
            <Package className="size-3.5 text-fg-2" strokeWidth={1.75} />
            批量输入
          </h3>
          <p className={`text-xs ${products ? "text-fg-2" : "text-danger"}`}>
            {products ? `${products} 个商品节点，批量时自动替换为选中的商品` : "画布中尚无商品节点"}
          </p>
        </section>

        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-fg">
            <Layers className="size-3.5 text-fg-2" strokeWidth={1.75} />
            输出内容 <span className="font-normal text-fg-3">对应选图页的列</span>
          </h3>
          {generates.length === 0 ? (
            <p className="text-xs text-fg-3">还没有生成或视频节点</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {generates.map((id) => {
                const out = form.outputs.find((o) => o.node === id);
                const n = byId.get(id);
                const meta =
                  !n || !isGen(n)
                    ? ""
                    : n.type === "video"
                      ? `${n.data.ratio} · ${n.data.count} 条 ${n.data.duration}s`
                      : n.type === "edit"
                        ? `${EDIT_META[n.data.op].label} · ${EDIT_META[n.data.op].multi ? n.data.count : 1} 张`
                        : `${n.data.ratio} · ${n.data.count} 张`;
                return (
                  <li key={id} className="flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-hover">
                    <input
                      type="checkbox"
                      checked={!!out}
                      onChange={(e) => toggleOutput(id, e.target.checked)}
                      aria-label={`作为输出：${steps.get(id)}`}
                      className="size-4 shrink-0 accent-[var(--accent)]"
                    />
                    {out ? (
                      <input
                        value={out.label}
                        maxLength={20}
                        aria-label={`输出名称：${steps.get(id)}`}
                        onChange={(e) => setForm({ outputs: form.outputs.map((o) => (o.node === id ? { ...o, label: e.target.value } : o)) })}
                        className={smallInput}
                      />
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-xs text-fg-2">{names.get(id)}</span>
                    )}
                    <span className="shrink-0 text-[11px] text-fg-3 tabular-nums">{meta}</span>
                    <LocateButton onClick={() => onLocate(id)} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-fg">
            <SlidersHorizontal className="size-3.5 text-fg-2" strokeWidth={1.75} />
            可调参数 <span className="font-normal text-fg-3">批量运行时开放修改</span>
          </h3>
          {groups.length === 0 ? (
            <p className="text-xs text-fg-3">暂无可开放参数</p>
          ) : (
            <div className="mt-2 flex flex-col gap-2">
              {groups.map(([node, keys]) => (
                <div key={node} className="rounded-xl border border-line bg-card/60 px-2.5 py-2">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-fg-3">
                    <span className="min-w-0 flex-1 truncate font-medium text-fg-2">{nodeTitle(node)}</span>
                    <LocateButton onClick={() => onLocate(node)} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {keys.map((key) => {
                      const f = form.fields.find((x) => x.node === node && x.key === key);
                      return (
                        <div key={key} className="flex items-center gap-2">
                          <label className="flex w-[72px] shrink-0 items-center gap-1.5 text-xs text-fg-2">
                            <input
                              type="checkbox"
                              checked={!!f}
                              onChange={(e) => toggleField(node, key, e.target.checked)}
                              aria-label={`开放参数：${nodeTitle(node)} ${FIELD_META[key].label}`}
                              className="size-3.5 accent-[var(--accent)]"
                            />
                            {FIELD_META[key].label}
                          </label>
                          {f && (
                            <input
                              value={f.label}
                              maxLength={20}
                              aria-label={`参数名称：${nodeTitle(node)} ${FIELD_META[key].label}`}
                              placeholder="批量表单显示名称"
                              onChange={(e) => setForm({ fields: form.fields.map((x) => (x === f ? { ...x, label: e.target.value } : x)) })}
                              className={smallInput}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="border-t border-line px-4 py-3">
        {blocking.length > 0 ? (
          <ul className="mb-3 flex max-h-28 flex-col gap-1 overflow-y-auto">
            {blocking.map((p, i) => (
              <li key={i}>
                <button
                  type="button"
                  disabled={!p.node}
                  onClick={() => p.node && onLocate(p.node)}
                  className="flex w-full items-start gap-1.5 text-left text-xs text-danger enabled:hover:underline"
                >
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} />
                  {p.message}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-xs text-fg-2">
            单 SKU 预估：{plan.run.length} 步 ·{" "}
            {[plan.images && `${plan.images} 张图`, plan.videos && `${plan.videos} 条视频`].filter(Boolean).join(" · ")} · 约{" "}
            <b className="font-semibold text-fg tabular-nums">{plan.cost}</b> 点
          </p>
        )}
        <ErrorNote>{error}</ErrorNote>
        {(done || upToDate) && published ? (
          <div role="status" className="mb-2.5 rounded-xl bg-success-soft px-3 py-2 text-xs text-success-text">
            已发布 v{published.version}。
            <Link href={`/batch/new?workflow=${published.id}&canvas=${canvasId}`} className="ml-1 font-semibold underline-offset-2 hover:underline">
              去批量生产 →
            </Link>
          </div>
        ) : null}
        <button
          type="button"
          onClick={onPublish}
          disabled={busy || upToDate || blocking.length > 0 || !draft.name.trim()}
          className={`${btnPrimary} w-full ${error ? "mt-2" : ""}`}
        >
          {busy ? "发布中…" : action}
        </button>
      </div>
    </aside>
  );
}

function LocateButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="在画布上定位"
      aria-label="在画布上定位"
      className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 transition-colors hover:bg-hover hover:text-fg"
    >
      <Crosshair className="size-3.5" strokeWidth={1.75} />
    </button>
  );
}
