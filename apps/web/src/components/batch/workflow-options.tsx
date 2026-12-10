"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import { MAX_COUNT, RATIOS, VIDEO_DURATIONS, resolveInputs, type GraphEdge, type GraphNode, type Lookups, type Ratio } from "@feiai/core/canvas-graph";
import { fieldDefault, fieldId, planWorkflow, type FieldValues, type WorkflowForm, type WorkflowPlan } from "@feiai/core/canvas-workflow";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { ModelView, TemplateView, WorkflowView } from "@/lib/types";
import { Icon } from "../icon";
import { Segmented } from "../studio/segmented";
import { inputCls } from "../ui";

type Graph = { nodes: GraphNode[]; edges: GraphEdge[] };
const COUNTS = Array.from({ length: MAX_COUNT }, (_, i) => i + 1);
const EMPTY_PLAN: WorkflowPlan = { nodes: [], edges: [], run: [], cost: 0, images: 0, videos: 0, outputs: new Map(), problems: [] };

export interface WorkflowState {
  workflows: WorkflowView[];
  workflow: WorkflowView | undefined;
  select: (id: string) => void;
  /** 当前参数值（没改过的取工作流里的默认值） */
  values: FieldValues;
  setValue: (id: string, v: string | number) => void;
  /** 每个商品的运行计划（步骤数、图片数、消耗、问题） */
  plan: WorkflowPlan;
  lookups: Lookups;
}

/** 选中的工作流、填的参数，以及据此算出的每个商品的计划。和服务端用的是同一套计算。 */
export function useWorkflowPlan(workflows: WorkflowView[], initialId: string | undefined, templates: TemplateView[], models: ModelView[]): WorkflowState {
  const [id, setId] = useState(initialId);
  // 每个工作流各自记住改过的参数，来回切换不会丢
  const [edits, setEdits] = useState<Record<string, FieldValues>>({});
  const workflow = workflows.find((w) => w.id === id);

  const lookups: Lookups = useMemo(
    () => ({ templates: new Map(templates.map((t) => [t.id, { tool: t.tool }])), models, tasks: new Map() }),
    [templates, models],
  );
  const values = useMemo(() => {
    if (!workflow) return {};
    const graph = workflow.graph as Graph;
    const out: FieldValues = {};
    for (const f of workflow.form.fields) {
      const v = fieldDefault(graph, f);
      if (v !== undefined) out[fieldId(f)] = v;
    }
    return { ...out, ...edits[workflow.id] };
  }, [workflow, edits]);
  const plan = useMemo(
    () => (workflow ? planWorkflow(workflow.graph as Graph, workflow.form as WorkflowForm, values, lookups) : EMPTY_PLAN),
    [workflow, values, lookups],
  );

  return {
    workflows,
    workflow,
    select: setId,
    values,
    setValue: (fid, v) => workflow && setEdits((e) => ({ ...e, [workflow.id]: { ...e[workflow.id], [fid]: v } })),
    plan,
    lookups,
  };
}

const label = "mb-2 text-xs font-medium text-fg-2";

export function WorkflowOptions({ state, templates, models }: { state: WorkflowState; templates: TemplateView[]; models: ModelView[] }) {
  const { workflows, workflow, plan, values } = state;

  if (workflows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[12.5px] leading-relaxed text-fg-2">
        <Icon name="columns" size={20} className="mx-auto mb-2 text-fg-3" />
        团队里还没有工作流。在
        <Link href="/canvas" className="text-accent-text underline-offset-2 hover:underline">
          画布
        </Link>
        里把流程搭好，点右上角「发布为工作流」。
      </div>
    );
  }

  return (
    <>
      <div>
        <div className={label}>工作流</div>
        <div role="radiogroup" aria-label="工作流" className="flex max-h-[232px] flex-col gap-1.5 overflow-y-auto">
          {workflows.map((w) => {
            const on = w.id === workflow?.id;
            return (
              <button
                key={w.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => state.select(w.id)}
                className={`rounded-lg border px-3 py-2 text-left transition-colors ${on ? "border-accent bg-accent-soft" : "border-line hover:border-border"}`}
              >
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{w.name}</span>
                  <span className="text-[11px] text-fg-3">v{w.version}</span>
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-fg-3">
                  {w.author} · {w.form.outputs.length} 个输出{w.form.fields.length ? ` · ${w.form.fields.length} 个可调参数` : ""}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {workflow && (
        <>
          {workflow.description && <p className="-mt-2 text-[12px] leading-relaxed text-fg-2">{workflow.description}</p>}
          <div>
            <div className={label}>
              输出 <span className="font-normal text-fg-3">审核矩阵的列</span>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {workflow.form.outputs.map((o, i) => {
                const meta = plan.outputs.get(o.node);
                return (
                  <li key={o.node} className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border pr-2.5 pl-1.5 text-xs">
                    <span className="grid size-[18px] place-items-center rounded bg-accent-soft text-[10px] font-semibold text-accent-text">{i + 1}</span>
                    {o.label}
                    {meta && (
                      <span className="text-fg-3">
                        {meta.ratio} · {meta.duration ? `${meta.count} 条 ${meta.duration} 秒` : `${meta.count} 张`}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
          {workflow.form.fields.map((f) => (
            <FieldControl key={fieldId(f)} field={f} state={state} templates={templates} models={models} value={values[fieldId(f)]} />
          ))}
          <p className="text-[11.5px] text-fg-3">
            每个商品 {plan.run.length} 步 · {[plan.images && `${plan.images} 张图（含中间步骤）`, plan.videos && `${plan.videos} 条视频`].filter(Boolean).join(" · ")} · 约 {plan.cost} 点
          </p>
          {plan.problems.length > 0 && (
            <ul role="alert" className="flex flex-col gap-1 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
              {plan.problems.map((p, i) => (
                <li key={i}>{p.message}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

function FieldControl({
  field,
  state,
  templates,
  models,
  value,
}: {
  field: WorkflowForm["fields"][number];
  state: WorkflowState;
  templates: TemplateView[];
  models: ModelView[];
  value: string | number | undefined;
}) {
  const id = fieldId(field);
  const set = (v: string | number) => state.setValue(id, v);
  const graph = state.workflow!.graph as Graph;

  switch (field.key) {
    case "text":
    case "prompt":
      return (
        <div>
          <div className={label}>{field.label}</div>
          <textarea
            value={String(value ?? "")}
            onChange={(e) => set(e.target.value)}
            maxLength={2000}
            rows={3}
            aria-label={field.label}
            className={`${inputCls} h-auto resize-none py-2 leading-relaxed`}
          />
        </div>
      );
    case "ratio":
      return (
        <div>
          <div className={label}>{field.label}</div>
          <Segmented options={RATIOS} value={(value as Ratio) ?? "1:1"} onChange={set} label={field.label} />
        </div>
      );
    case "count":
      return (
        <div>
          <div className={label}>{field.label}</div>
          <Segmented options={COUNTS} value={Number(value ?? 1)} onChange={set} label={field.label} />
        </div>
      );
    case "duration":
      return (
        <div>
          <div className={label}>{field.label}</div>
          <Segmented options={VIDEO_DURATIONS} value={Number(value ?? 5)} format={(v) => `${v} 秒`} onChange={set} label={field.label} />
        </div>
      );
    case "templateId": {
      // 只能换成同类型的模板（白底换白底、场景换场景），流程的含义不变
      const original = fieldDefault(graph, field);
      const tool = templates.find((t) => t.id === original)?.tool;
      const options = templates.filter((t) => (!tool || t.tool === tool) && (!t.archived || t.id === value || t.id === original));
      return (
        <div>
          <div className={label}>{field.label}</div>
          <div role="radiogroup" aria-label={field.label} className="flex flex-wrap gap-1.5">
            {options.map((t) => {
              const on = t.id === value;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set(t.id)}
                  className={`inline-flex h-8 items-center gap-2 rounded-lg border pr-3 pl-1.5 text-xs transition-colors ${
                    on ? "border-accent bg-accent-soft text-fg" : "border-border text-fg-2 hover:text-fg"
                  }`}
                >
                  <TemplateSwatch template={t} className="size-5 rounded-[5px]" />
                  {t.name}
                </button>
              );
            })}
          </div>
        </div>
      );
    }
    case "modelKey": {
      // 这个节点用的是哪个工具（由连着的模板决定），只列支持它的模型
      const p = state.plan;
      const tool = p.nodes.length ? resolveInputs(field.node, p.nodes, p.edges, state.lookups).tool : undefined;
      const options = models.filter((m) => !tool || m.tools.includes(tool));
      const current = options.find((m) => `${m.providerId}::${m.id}` === value) ?? options[0];
      return (
        <div>
          <div className={label}>{field.label}</div>
          <select
            value={current ? `${current.providerId}::${current.id}` : ""}
            onChange={(e) => set(e.target.value)}
            aria-label={field.label}
            className={inputCls}
          >
            {options.map((m) => (
              <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
                {m.providerName} · {m.name}（{m.creditsPerImage} 点/{m.tools.includes("video") ? "秒" : "张"}）
              </option>
            ))}
          </select>
        </div>
      );
    }
  }
}
