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
import Link from "next/link";
import { useMemo } from "react";
import type { TemplateView } from "@/lib/types";
import { Icon } from "../icon";
import { ErrorNote, btnPrimary, inputCls } from "../ui";
import { EDIT_META } from "@feiai/core/edit-ops";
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

const smallInput = "h-7 w-full min-w-0 rounded-md border border-border bg-card px-2 text-xs outline-none focus:border-accent disabled:opacity-50";

/**
 * 发布为工作流的侧边面板。不是弹窗：打开时还能看到画布，节点上方会标出「批量输入」「输出」「可调」。
 */
export function WorkflowPanel({
  graph,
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
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  lookups: Lookups;
  templateById: Map<string, TemplateView>;
  draft: WorkflowDraft;
  onChange: (d: WorkflowDraft) => void;
  published: PublishedWorkflow | null;
  /** 画布在上次发布之后改过 */
  dirty: boolean;
  busy: boolean;
  error: string | null;
  /** 刚刚发布成功 */
  done: boolean;
  onPublish: () => void;
  onClose: () => void;
  onLocate: (nodeId: string) => void;
}) {
  const { form } = draft;
  const plan = useMemo(() => planWorkflow(graph, form, {}, lookups), [graph, form, lookups]);
  const names = useMemo(() => generateNames(graph, form), [graph, form]);
  // 「生成 1」「生成 2」：不随输出改名变化，用作无障碍标签
  const steps = useMemo(() => generateNames(graph), [graph]);
  const generates = useMemo(() => generateOrder(graph.nodes, graph.edges), [graph]);
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const products = graph.nodes.filter((n) => n.type === "product").length;

  // 可调参数按节点分组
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
    // 按执行顺序排列，审核矩阵的列也是这个顺序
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
    if (n.type === "template") return `${NODE_META.template.label}${n.data.templateId ? ` · ${templateById.get(n.data.templateId)?.name ?? "已删除"}` : ""}`;
    if (n.type === "prompt") return `${NODE_META.prompt.label}${n.data.text.trim() ? ` · ${n.data.text.trim().slice(0, 10)}` : ""}`;
    return NODE_META[n.type].label;
  };

  const blocking = plan.problems;
  // 画布、名称、说明和表单都没变时不用再发一版
  const upToDate =
    !!published &&
    !dirty &&
    draft.name.trim() === published.name &&
    draft.description.trim() === published.description &&
    JSON.stringify(form) === JSON.stringify(published.form);
  const action = !published ? "发布" : upToDate ? `已是最新 v${published.version}` : `更新为 v${published.version + 1}`;

  return (
    <aside
      aria-label="发布为工作流"
      className="fade-in absolute top-16 right-3 bottom-3 z-20 flex w-[360px] flex-col overflow-hidden rounded-2xl border border-border bg-panel shadow-float max-sm:inset-x-3 max-sm:w-auto"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon name="columns" size={16} className="text-accent-text" />
        <h2 className="flex-1 text-[14px] font-semibold">
          {published ? `工作流 v${published.version}` : "发布为工作流"}
          {published && dirty && <span className="ml-2 align-middle text-[11px] font-normal text-accent-text">画布有未发布的修改</span>}
        </h2>
        <button type="button" onClick={onClose} aria-label="关闭发布面板" className="grid size-7 place-items-center rounded-lg text-fg-2 hover:bg-hover hover:text-fg">
          <Icon name="close" size={15} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        <p className="text-[12px] leading-relaxed text-fg-3">
          团队成员可以在「批量生产」里使用这个工作流：画布里的
          <b className="font-medium text-fg-2"> 商品节点会换成选中的每个商品</b>，整张图跑一遍，输出的图进入审核矩阵。
        </p>

        <div className="flex flex-col gap-3">
          <label className="block text-xs font-medium text-fg-2">
            名称
            <input
              value={draft.name}
              maxLength={40}
              onChange={(e) => set({ name: e.target.value })}
              className={`${inputCls} mt-1.5 h-9`}
            />
          </label>
          <label className="block text-xs font-medium text-fg-2">
            说明 <span className="font-normal text-fg-3">选填，告诉同事这个流程适合什么商品</span>
            <textarea
              value={draft.description}
              maxLength={200}
              rows={2}
              onChange={(e) => set({ description: e.target.value })}
              placeholder="例如：小家电，先出白底图再合成客厅场景"
              className={`${inputCls} mt-1.5 h-auto resize-none py-2 leading-relaxed`}
            />
          </label>
        </div>

        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
            <Icon name="package" size={13} className="text-fg-2" />
            批量输入
          </h3>
          <p className={`text-[12px] ${products ? "text-fg-2" : "text-danger"}`}>
            {products ? `${products} 个商品节点，批量时换成选中的商品` : "画布里还没有商品节点"}
          </p>
        </section>

        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
            <Icon name="columns" size={13} className="text-fg-2" />
            输出 <span className="font-normal text-fg-3">每个输出是审核矩阵的一列</span>
          </h3>
          {generates.length === 0 ? (
            <p className="text-[12px] text-fg-3">还没有生成或视频节点</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {generates.map((id) => {
                const out = form.outputs.find((o) => o.node === id);
                const n = byId.get(id);
                const meta =
                  !n || !isGen(n)
                    ? ""
                    : n.type === "video"
                      ? `${n.data.ratio} · ${n.data.count} 条 ${n.data.duration} 秒视频`
                      : n.type === "edit"
                        ? `${EDIT_META[n.data.op].label} · ${EDIT_META[n.data.op].multi ? n.data.count : 1} 张`
                        : `${n.data.ratio} · ${n.data.count} 张`;
                return (
                  <li key={id} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-hover">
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
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-2">{names.get(id)}</span>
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
          <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
            <Icon name="sliders" size={13} className="text-fg-2" />
            可调参数 <span className="font-normal text-fg-3">批量时可以修改，其余保持现在的样子</span>
          </h3>
          {groups.length === 0 ? (
            <p className="text-[12px] text-fg-3">没有可以开放的参数</p>
          ) : (
            <div className="mt-2 flex flex-col gap-2.5">
              {groups.map(([node, keys]) => (
                <div key={node} className="rounded-lg border border-line px-2.5 py-2">
                  <div className="mb-1 flex items-center gap-1.5 text-[11.5px] text-fg-3">
                    <span className="min-w-0 flex-1 truncate">{nodeTitle(node)}</span>
                    <LocateButton onClick={() => onLocate(node)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    {keys.map((key) => {
                      const f = form.fields.find((x) => x.node === node && x.key === key);
                      return (
                        <div key={key} className="flex items-center gap-2">
                          <label className="flex w-[72px] shrink-0 items-center gap-1.5 text-[12px] text-fg-2">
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
                              placeholder="批量表单里显示的名称"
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
                  className="flex w-full items-start gap-1.5 text-left text-[12px] text-danger enabled:hover:underline"
                >
                  <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
                  {p.message}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-3 text-[12px] text-fg-2">
            每个商品：{plan.run.length} 步 · {[plan.images && `${plan.images} 张图`, plan.videos && `${plan.videos} 条视频`].filter(Boolean).join(" · ")} · 约 <b className="font-semibold text-fg tabular-nums">{plan.cost}</b> 点
          </p>
        )}
        <ErrorNote>{error}</ErrorNote>
        {done && published ? (
          <div role="status" className="mb-2 rounded-lg bg-success-soft px-3 py-2 text-[12px] text-success-text">
            已发布 v{published.version}。
            <Link href={`/batch/new?workflow=${published.id}`} className="ml-1 font-medium underline-offset-2 hover:underline">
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
    <button type="button" onClick={onClick} title="在画布上定位" aria-label="在画布上定位" className="grid size-6 shrink-0 place-items-center rounded-md text-fg-3 hover:bg-hover hover:text-fg">
      <Icon name="fit" size={13} />
    </button>
  );
}
