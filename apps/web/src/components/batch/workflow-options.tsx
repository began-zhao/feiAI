"use client";

import * as Popover from "@radix-ui/react-popover";
import { TemplateSwatch } from "@/components/template-swatch";
import { MAX_COUNT, VIDEO_DURATIONS, resolveInputs, type GraphEdge, type GraphNode, type Lookups, type Ratio } from "@feiai/core/canvas-graph";
import { fieldDefault, fieldId, planWorkflow, type FieldValues, type WorkflowForm, type WorkflowPlan } from "@feiai/core/canvas-workflow";
import { Check, ChevronDown, GitBranch, Sparkles } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { ModelView, TemplateView, WorkflowView } from "@/lib/types";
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

const labelCls = "mb-2 text-xs font-medium text-fg-2";

const RATIO_VISUALS: { id: Ratio; label: string; platform: string; bw: number; bh: number }[] = [
  { id: "1:1", label: "1:1", platform: "淘宝", bw: 14, bh: 14 },
  { id: "3:4", label: "3:4", platform: "小红书", bw: 11, bh: 15 },
  { id: "9:16", label: "9:16", platform: "抖店", bw: 9, bh: 16 },
  { id: "16:9", label: "16:9", platform: "横版", bw: 18, bh: 10 },
];

export function BatchRatioPicker({
  value,
  onChange,
  label = "画面比例",
}: {
  value: Ratio;
  onChange: (r: Ratio) => void;
  label?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-4 gap-1.5">
      {RATIO_VISUALS.map((r) => {
        const active = value === r.id;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(r.id)}
            className={`flex flex-col items-center gap-1 rounded-xl border px-1 py-2 transition-colors ${
              active ? "border-cta-bg bg-pill-active text-fg" : "border-border bg-card text-fg-2 hover:bg-hover hover:text-fg"
            }`}
          >
            <span className="grid h-5 place-items-center">
              <span
                className={`block rounded-[3px] border-[1.5px] ${active ? "border-fg" : "border-fg-3"}`}
                style={{ width: r.bw, height: r.bh }}
              />
            </span>
            <span className="text-[11px] font-semibold leading-none tabular-nums">{r.label}</span>
            <span className="text-[9.5px] leading-none text-fg-3">{r.platform}</span>
          </button>
        );
      })}
    </div>
  );
}

export function BatchModelSelect({
  models,
  value,
  onChange,
  unit = "张",
  ariaLabel = "选择模型",
}: {
  models: ModelView[];
  value: string;
  onChange: (key: string) => void;
  unit?: "张" | "秒";
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const active = models.find((m) => `${m.providerId}::${m.id}` === value) ?? models[0];

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={ariaLabel}
          className="flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-border-strong bg-card px-3 text-xs text-fg transition-colors hover:bg-hover"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Sparkles className="size-3.5 shrink-0 text-accent" strokeWidth={1.75} />
            <span className="truncate font-medium">{active?.name ?? "暂无可用模型"}</span>
            {active && <span className="shrink-0 text-[11px] text-fg-3">· {active.providerName}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-fg-3 tabular-nums">
            {active && `${active.creditsPerImage}点/${unit}`}
            <ChevronDown className="size-3.5" />
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="fade-in thin-scroll z-50 max-h-60 w-[var(--radix-popover-trigger-width)] space-y-0.5 overflow-y-auto rounded-2xl border border-border-strong bg-panel p-1.5 shadow-float outline-none"
        >
          {models.map((m) => {
            const key = `${m.providerId}::${m.id}`;
            const on = active && `${active.providerId}::${active.id}` === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  onChange(key);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition-colors hover:bg-hover ${
                  on ? "bg-pill-active text-fg" : "text-fg-2"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-fg">{m.name}</div>
                  <div className="truncate text-[11px] text-fg-3">{m.providerName}</div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] text-fg-2 tabular-nums">
                    {m.creditsPerImage}点/{m.tools.includes("video") ? "秒" : "张"}
                  </span>
                  {on && <Check className="size-3.5 text-fg" strokeWidth={2.2} />}
                </div>
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function WorkflowOptions({ state, templates, models }: { state: WorkflowState; templates: TemplateView[]; models: ModelView[] }) {
  const { workflows, workflow, plan, values } = state;

  if (workflows.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border-strong bg-card/50 px-4 py-7 text-center text-xs leading-relaxed text-fg-2">
        <GitBranch className="mx-auto mb-2 size-5 text-fg-3" strokeWidth={1.75} />
        <div>团队还没有已发布的工作流</div>
        <div className="mt-1 text-fg-3">
          前往{" "}
          <Link href="/studio?mode=canvas" className="font-medium text-fg underline-offset-2 hover:underline">
            创作首页 → 无限画布
          </Link>{" "}
          编排多步图文/视频链路并点击「发布为工作流」
        </div>
      </div>
    );
  }

  return (
    <>
      <div>
        <div className={labelCls}>团队工作流</div>
        <div role="radiogroup" aria-label="工作流" className="thin-scroll flex max-h-[220px] flex-col gap-1.5 overflow-y-auto">
          {workflows.map((w) => {
            const on = w.id === workflow?.id;
            return (
              <button
                key={w.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => state.select(w.id)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  on ? "border-cta-bg bg-pill-active" : "border-border bg-card hover:border-border-strong hover:bg-hover"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate text-xs font-semibold text-fg">{w.name}</span>
                  <span className="rounded-full bg-pill px-1.5 py-0.5 text-[10px] text-fg-3">v{w.version}</span>
                </div>
                <div className="mt-1 truncate text-[11px] text-fg-3">
                  {w.author} · {w.form.outputs.length} 个输出列{w.form.fields.length ? ` · ${w.form.fields.length} 个可调参数` : ""}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {workflow && (
        <>
          {workflow.description && <p className="-mt-2 text-xs leading-relaxed text-fg-3">{workflow.description}</p>}
          <div>
            <div className={labelCls}>
              输出列 <span className="font-normal text-fg-3">对应审核矩阵的列</span>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {workflow.form.outputs.map((o, i) => {
                const meta = plan.outputs.get(o.node);
                return (
                  <li key={o.node} className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card pr-2.5 pl-1.5 text-xs">
                    <span className="grid size-4.5 place-items-center rounded-full bg-pill-active text-[10px] font-semibold text-fg">{i + 1}</span>
                    <span className="font-medium text-fg">{o.label}</span>
                    {meta && (
                      <span className="text-[11px] text-fg-3">
                        {meta.ratio} · {meta.duration ? `${meta.count}条 ${meta.duration}s` : `${meta.count}张`}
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
          <div className="rounded-xl bg-pill px-3 py-2 text-[11.5px] text-fg-2 tabular-nums">
            单 SKU 链路：{plan.run.length} 步 ·{" "}
            {[plan.images && `${plan.images} 张图`, plan.videos && `${plan.videos} 条视频`].filter(Boolean).join(" + ")} · 约 {plan.cost} 点
          </div>
          {plan.problems.length > 0 && (
            <ul role="alert" className="flex flex-col gap-1 rounded-xl border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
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
          <div className={labelCls}>{field.label}</div>
          <textarea
            value={String(value ?? "")}
            onChange={(e) => set(e.target.value)}
            maxLength={2000}
            rows={3}
            aria-label={field.label}
            className={`${inputCls} h-auto resize-none rounded-xl py-2 leading-relaxed`}
          />
        </div>
      );
    case "ratio":
      return (
        <div>
          <div className={labelCls}>{field.label}</div>
          <BatchRatioPicker value={(value as Ratio) ?? "1:1"} onChange={set} label={field.label} />
        </div>
      );
    case "count":
      return (
        <div>
          <div className={labelCls}>{field.label}</div>
          <Segmented options={COUNTS} value={Number(value ?? 1)} onChange={set} label={field.label} />
        </div>
      );
    case "duration":
      return (
        <div>
          <div className={labelCls}>{field.label}</div>
          <Segmented options={VIDEO_DURATIONS} value={Number(value ?? 5)} format={(v) => `${v} 秒`} onChange={set} label={field.label} />
        </div>
      );
    case "templateId": {
      const original = fieldDefault(graph, field);
      const tool = templates.find((t) => t.id === original)?.tool;
      const options = templates.filter((t) => (!tool || t.tool === tool) && (!t.archived || t.id === value || t.id === original));
      return (
        <div>
          <div className={labelCls}>{field.label}</div>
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
                  className={`inline-flex h-8 items-center gap-2 rounded-full border pr-3 pl-1.5 text-xs transition-colors ${
                    on ? "border-cta-bg bg-pill-active font-medium text-fg" : "border-border bg-card text-fg-2 hover:text-fg"
                  }`}
                >
                  <TemplateSwatch template={t} className="size-5 rounded-full" />
                  {t.name}
                </button>
              );
            })}
          </div>
        </div>
      );
    }
    case "modelKey": {
      const p = state.plan;
      const tool = p.nodes.length ? resolveInputs(field.node, p.nodes, p.edges, state.lookups).tool : undefined;
      const options = models.filter((m) => !tool || m.tools.includes(tool));
      const current = options.find((m) => `${m.providerId}::${m.id}` === value) ?? options[0];
      return (
        <div>
          <div className={labelCls}>{field.label}</div>
          <BatchModelSelect
            models={options}
            value={current ? `${current.providerId}::${current.id}` : ""}
            onChange={set}
            unit={tool === "video" ? "秒" : "张"}
            ariaLabel={field.label}
          />
        </div>
      );
    }
  }
}
