"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/client";
import type { ModelView, ProductView, TemplateView, WorkflowView } from "@/lib/types";
import { Icon } from "../icon";
import { ProductThumb } from "../product-thumb";
import { Segmented } from "../studio/segmented";
import { ErrorNote, btnPrimary, inputCls } from "../ui";
import { WorkflowOptions, useWorkflowPlan } from "./workflow-options";

type Tool = "scene" | "white_bg";
const TOOLS: { id: Tool; label: string }[] = [
  { id: "white_bg", label: "白底图" },
  { id: "scene", label: "场景图" },
];
const RATIOS = ["1:1", "3:4", "9:16", "16:9"] as const;
const COUNTS = [1, 2, 4] as const;

function defaultName() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `批次 ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function toggle(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

type Mode = "matrix" | "workflow";

export function NewBatchForm(props: {
  products: ProductView[];
  templates: TemplateView[];
  models: ModelView[];
  workflows: WorkflowView[];
  /** 从工作流列表或画布跳过来时预选 */
  initialWorkflowId?: string;
  balance: number;
  maxImages: number;
}) {
  const router = useRouter();
  const preset = props.workflows.find((w) => w.id === props.initialWorkflowId);
  const [mode, setMode] = useState<Mode>(preset ? "workflow" : "matrix");
  const [name, setName] = useState(() => (preset ? `${preset.name} ${defaultName().slice(3)}` : defaultName()));
  const [tool, setTool] = useState<Tool>("white_bg");
  const [productIds, setProductIds] = useState<Set<string>>(new Set());
  const [templateIds, setTemplateIds] = useState<Set<string>>(
    () => new Set(props.templates.filter((t) => t.tool === "white_bg").map((t) => t.id)),
  );
  const [query, setQuery] = useState("");
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>("1:1");
  const [count, setCount] = useState<(typeof COUNTS)[number]>(2);
  const [modelKey, setModelKey] = useState("");
  const [userPrompt, setUserPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toolTemplates = props.templates.filter((t) => t.tool === tool && !t.archived);
  const toolModels = props.models.filter((m) => m.tools.includes(tool));
  const model = toolModels.find((m) => `${m.providerId}::${m.id}` === modelKey) ?? toolModels[0];

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () => (q ? props.products.filter((p) => `${p.sku} ${p.name} ${p.category ?? ""}`.toLowerCase().includes(q)) : props.products),
    [props.products, q],
  );
  const allVisibleSelected = visible.length > 0 && visible.every((p) => productIds.has(p.id));

  // 工作流：选哪个、填了什么参数，以及每个商品的计划
  const wf = useWorkflowPlan(props.workflows, preset?.id ?? props.workflows[0]?.id, props.templates, props.models);

  const perProduct = wf.plan.images + wf.plan.videos;
  const images = mode === "workflow" ? productIds.size * perProduct : productIds.size * templateIds.size * count;
  const unit = mode === "workflow" && wf.plan.videos > 0 ? "个" : "张";
  const cost = mode === "workflow" ? productIds.size * wf.plan.cost : images * (model?.creditsPerImage ?? 0);
  const tooMany = images > props.maxImages;
  const tooExpensive = cost > props.balance;
  const missingImages = props.products.filter((p) => productIds.has(p.id) && !p.imageUrl).length;

  function selectTool(next: Tool) {
    setTool(next);
    setTemplateIds(new Set(props.templates.filter((t) => t.tool === next).map((t) => t.id)));
  }

  function toggleAllVisible() {
    const next = new Set(productIds);
    for (const p of visible) {
      if (allVisibleSelected) next.delete(p.id);
      else next.add(p.id);
    }
    setProductIds(next);
  }

  async function submit() {
    if (mode === "matrix" && !model) return;
    setBusy(true);
    setError(null);
    const body =
      mode === "workflow"
        ? { kind: "workflow", name, workflowId: wf.workflow?.id, productIds: [...productIds], values: wf.values }
        : {
            name,
            tool,
            providerId: model!.providerId,
            modelId: model!.id,
            productIds: [...productIds],
            templateIds: [...templateIds],
            aspectRatio: ratio,
            countPerItem: count,
            userPrompt: userPrompt.trim() || undefined,
          };
    const res = await api<{ id: string }>("/api/batches", { body });
    if (!res.ok) {
      setBusy(false);
      return setError(res.error);
    }
    router.push(`/batch/${res.data.id}`);
    router.refresh();
  }

  const label = "mb-2 text-xs font-medium text-fg-2";

  return (
    <div className="flex min-w-0 flex-1 max-lg:flex-col">
      {/* 左：选商品 */}
      <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
        <Link href="/batch" className="mb-3 inline-flex items-center gap-1 text-xs text-fg-2 hover:text-fg">
          <Icon name="chevronLeft" size={14} />
          批量生产
        </Link>
        <h1 className="text-[22px] font-semibold tracking-tight">新建批次</h1>

        <div className="mt-6 mb-3 flex flex-wrap items-center gap-3">
          <h2 className="text-sm font-semibold">
            商品 <span className="font-normal text-fg-3">已选 {productIds.size}</span>
          </h2>
          <div className="flex-1" />
          <label className="relative block w-56 max-sm:w-full">
            <Icon name="search" size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-fg-3" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索 SKU、名称、类目"
              aria-label="搜索商品"
              className={`${inputCls} h-8 pl-8 text-xs`}
            />
          </label>
          <button type="button" onClick={toggleAllVisible} disabled={visible.length === 0} className="h-8 rounded-lg border border-border px-3 text-xs text-fg-btn hover:bg-hover disabled:opacity-50">
            {allVisibleSelected ? "取消全选" : q ? "全选结果" : "全选"}
          </button>
        </div>

        {props.products.length === 0 ? (
          <div className="grid place-items-center rounded-2xl border border-dashed border-border py-20 text-[13px] text-fg-2">
            <span>
              商品库是空的，先去<Link href="/products" className="text-accent-text underline-offset-2 hover:underline">商品库</Link>新建商品
            </span>
          </div>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-2.5">
            {visible.map((p) => {
              const on = productIds.has(p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => setProductIds(toggle(productIds, p.id))}
                    className={`relative w-full rounded-xl border bg-card p-1.5 text-left transition-colors duration-150 ${
                      on ? "border-accent" : "border-line hover:border-border"
                    }`}
                  >
                    <ProductThumb product={p} className="aspect-square w-full rounded-[9px]" />
                    <span
                      className={`absolute top-3 right-3 grid size-5 place-items-center rounded-md border ${
                        on ? "border-accent bg-accent text-accent-fg" : "border-border bg-panel/80 text-transparent"
                      }`}
                    >
                      <Icon name="check" size={13} strokeWidth={2.6} />
                    </span>
                    <span className="block truncate px-1 pt-2 text-[12.5px]">{p.name}</span>
                    <span className="block truncate px-1 pb-0.5 text-[11px] text-fg-3">
                      {p.sku}
                      {!p.imageUrl && <span className="text-accent-text"> · 无商品图</span>}
                    </span>
                  </button>
                </li>
              );
            })}
            {visible.length === 0 && <li className="col-span-full py-10 text-center text-[13px] text-fg-3">没有匹配的商品</li>}
          </ul>
        )}
      </main>

      {/* 右：参数与提交 */}
      <aside className="flex shrink-0 flex-col border-line lg:sticky lg:top-0 lg:h-[calc(100dvh-53px)] lg:w-[340px] lg:border-l max-lg:border-t">
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
          <div>
            <div className={label}>批次名称</div>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} className={inputCls} aria-label="批次名称" />
          </div>
          <div>
            <div className={label}>方式</div>
            <div role="radiogroup" aria-label="批量方式" className="grid grid-cols-2 gap-1 rounded-[10px] border border-border bg-card p-[3px]">
              {(
                [
                  ["matrix", "模板矩阵", "商品 × 模板，一步出图"],
                  ["workflow", "工作流", "用画布搭好的多步流程"],
                ] as const
              ).map(([id, text, hint]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={mode === id}
                  title={hint}
                  onClick={() => setMode(id)}
                  className={`h-[30px] rounded-[7px] text-xs transition-colors ${mode === id ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
          {mode === "workflow" ? (
            <WorkflowOptions state={wf} templates={props.templates} models={props.models} />
          ) : (
            <>
            <div>
              <div className={label}>类型</div>
              <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-[10px] border border-border bg-card p-[3px]">
                {TOOLS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={tool === t.id}
                    onClick={() => selectTool(t.id)}
                    className={`h-[30px] rounded-[7px] text-xs transition-colors ${tool === t.id ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className={label}>
                模板 <span className="font-normal text-fg-3">已选 {templateIds.size}，每个模板是矩阵的一列</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {toolTemplates.map((t) => {
                  const on = templateIds.has(t.id);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setTemplateIds(toggle(templateIds, t.id))}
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
            <div>
              <div className={label}>比例</div>
              <Segmented options={RATIOS} value={ratio} onChange={setRatio} />
            </div>
            <div>
              <div className={label}>每格张数</div>
              <Segmented options={COUNTS} value={count} onChange={setCount} />
            </div>
            <div>
              <div className={label}>模型</div>
              <select
                value={model ? `${model.providerId}::${model.id}` : ""}
                onChange={(e) => setModelKey(e.target.value)}
                className={inputCls}
                aria-label="模型"
              >
                {toolModels.map((m) => (
                  <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
                    {m.providerName} · {m.name}（{m.creditsPerImage} 点/张）
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className={label}>
                补充描述 <span className="font-normal text-fg-3">选填，应用到每一格</span>
              </div>
              <textarea
                value={userPrompt}
                onChange={(e) => setUserPrompt(e.target.value)}
                maxLength={1000}
                rows={3}
                placeholder="例如：画面干净，留出右侧文字区"
                className={`${inputCls} h-auto resize-none py-2 leading-relaxed`}
                aria-label="补充描述"
              />
            </div>

            </>
          )}
        </div>

        <div className="border-t border-line p-5">
          <dl className="mb-3 grid grid-cols-[1fr_auto] gap-y-1.5 text-xs">
            <dt className="text-fg-3">生成数量</dt>
            <dd className={`text-right tabular-nums ${tooMany ? "text-danger" : ""}`}>
              {mode === "workflow" ? `${productIds.size} 个商品 × ${perProduct} ${unit} = ${images} ${unit}` : `${productIds.size} × ${templateIds.size} × ${count} = ${images} 张`}
            </dd>
            <dt className="text-fg-3">预计消耗</dt>
            <dd className={`text-right tabular-nums ${tooExpensive ? "text-danger" : ""}`}>
              {cost.toLocaleString("zh-CN")} / {props.balance.toLocaleString("zh-CN")} 点
            </dd>
          </dl>
          {tooMany && (
            <p className="mb-3 text-xs text-danger">
              单个批次最多 {props.maxImages} {unit}{mode === "workflow" ? "（含中间步骤），请减少商品或张数" : "，请减少商品、模板或张数"}。
            </p>
          )}
          {!tooMany && tooExpensive && <p className="mb-3 text-xs text-danger">额度不够，请联系管理员追加。</p>}
          {missingImages > 0 && (
            <p className="mb-3 text-xs text-accent-text">{missingImages} 个商品没有商品图，生成结果可能和实物不一致。</p>
          )}
          <ErrorNote>{error}</ErrorNote>
          <button
            type="button"
            onClick={submit}
            disabled={
              busy ||
              images === 0 ||
              tooMany ||
              tooExpensive ||
              !name.trim() ||
              (mode === "matrix" ? !model : !wf.workflow || wf.plan.problems.length > 0)
            }
            className={`${btnPrimary} mt-1 h-10 w-full`}
          >
            {busy
              ? "提交中…"
              : productIds.size === 0
                ? "选择商品"
                : mode === "workflow"
                  ? wf.workflow
                    ? `开始生成 ${images} ${unit}`
                    : "选择工作流"
                  : images === 0
                    ? "选择模板"
                    : `开始生成 ${images} ${unit}`}
          </button>
          <p className="mt-2 text-center text-[11px] text-fg-3">批量任务排在单次生成之后，不影响工作台出图速度</p>
        </div>
      </aside>
    </div>
  );
}
