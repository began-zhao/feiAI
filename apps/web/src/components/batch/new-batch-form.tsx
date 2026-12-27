"use client";
import { renderPrompt } from "@/lib/library";
import type { Selection } from "../library/generator";

import { TemplateSwatch } from "@/components/template-swatch";
import { ArrowUpRight, Check, ChevronDown, ChevronLeft, GitBranch, Layers, Search, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import type { ModelView, ProductView, TemplateView, WorkflowView } from "@/lib/types";
import { ProductThumb } from "../product-thumb";
import { Segmented } from "../studio/segmented";
import { ErrorNote, inputCls } from "../ui";
import { BatchModelSelect, BatchRatioPicker, WorkflowOptions, useWorkflowPlan } from "./workflow-options";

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
  const [originCanvas,setOriginCanvas]=useState("");
  useEffect(()=>{
    const id=new URLSearchParams(location.search).get("canvas");
    if(id&&/^[\da-f-]{36}$/i.test(id))setOriginCanvas(id);
  },[]);
  const preset = props.workflows.find((w) => w.id === props.initialWorkflowId);
  const [mode, setMode] = useState<Mode>(preset ? "workflow" : "matrix");
  const [name, setName] = useState(() => (preset ? `${preset.name} ${defaultName().slice(3)}` : defaultName()));
  const [tool, setTool] = useState<Tool>("white_bg");
  const [productIds, setProductIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    try {
      const pid = new URLSearchParams(window.location.search).get("productId");
      if (pid && props.products.some((p) => p.id === pid)) {
        setProductIds(new Set([pid]));
      }
    } catch {
      // ignore
    }
  }, [props.products]);
  const [templateIds, setTemplateIds] = useState<Set<string>>(
    () =>
      new Set(
        props.templates
          .filter((t) => t.tool === "white_bg" && !t.archived)
          .slice(0, 1)
          .map((t) => t.id),
      ),
  );
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [onlySelected, setOnlySelected] = useState(false);
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>("1:1");
  const [count, setCount] = useState<(typeof COUNTS)[number]>(2);
  const [modelKey, setModelKey] = useState("");
  const [userPrompt, setUserPrompt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(location.search).get("use") !== "skill") return;
    const raw = sessionStorage.getItem("fei:batch");
    if (!raw) return;
    sessionStorage.removeItem("fei:batch");
    const { skill, productId, extra } = JSON.parse(raw) as Selection;
    if (skill.tool !== "white_bg" && skill.tool !== "scene") return;
    setName(skill.name.slice(0, 60));
    setTool(skill.tool);
    setRatio(skill.ratio);
    setCount(1);
    if (productId) setProductIds(new Set([productId]));
    const template = props.templates.find((t) => t.id === skill.templateId && t.tool === skill.tool && !t.archived);
    setTemplateIds(new Set(template ? [template.id] : []));
    setUserPrompt(renderPrompt(skill, undefined, extra));
    setModelKey(skill.model);
  }, []);
  const toolTemplates = props.templates.filter((t) => t.tool === tool && !t.archived);
  const toolModels = props.models.filter((m) => m.tools.includes(tool));
  const model = toolModels.find((m) => `${m.providerId}::${m.id}` === modelKey) ?? toolModels[0];

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of props.products) if (p.category) set.add(p.category);
    return [...set];
  }, [props.products]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      props.products.filter((p) => {
        if (onlySelected) return productIds.has(p.id);
        if (category !== "all" && p.category !== category) return false;
        if (q && !`${p.sku} ${p.name} ${p.category ?? ""}`.toLowerCase().includes(q)) return false;
        return true;
      }),
    [props.products, onlySelected, productIds, category, q],
  );
  const allVisibleSelected = visible.length > 0 && visible.every((p) => productIds.has(p.id));

  const wf = useWorkflowPlan(props.workflows, preset?.id ?? props.workflows[0]?.id, props.templates, props.models);

  const perProduct = wf.plan.images + wf.plan.videos;
  const images = mode === "workflow" ? productIds.size * perProduct : productIds.size * templateIds.size * count;
  const unit = mode === "workflow" && wf.plan.videos > 0 ? "个" : "张";
  const output =
    mode === "workflow"
      ? [wf.plan.images && `${wf.plan.images * productIds.size} 张图片`, wf.plan.videos && `${wf.plan.videos * productIds.size} 条视频`]
          .filter(Boolean)
          .join(" + ") || "—"
      : `${images} 张图片`;
  const cost = mode === "workflow" ? productIds.size * wf.plan.cost : images * (model?.creditsPerImage ?? 0);
  const tooMany = images > props.maxImages;
  const tooExpensive = cost > props.balance;
  const missingImages = props.products.filter((p) => productIds.has(p.id) && !p.imageUrl).length;

  function selectTool(next: Tool) {
    if (next === tool) return;
    setTool(next);
    setTemplateIds(
      new Set(
        props.templates
          .filter((t) => t.tool === next && !t.archived)
          .slice(0, 1)
          .map((t) => t.id),
      ),
    );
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
    router.push(`/batch/${res.data.id}`+(originCanvas&&mode==="workflow"?"?canvas="+originCanvas:""));
    router.refresh();
  }

  const labelCls = "mb-2 text-xs font-medium text-fg-2";

  return (
    <div className="flex min-w-0 flex-1 max-lg:flex-col">
      {/* 左：宽敞选商品网格（带类目胶囊筛选 + 仅看已选） */}
      <main className="min-w-0 flex-1 px-6 py-5 md:px-10">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div className="flex items-center gap-2.5">
            <Link
              href={originCanvas?"/canvas/"+originCanvas:"/batch"}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              <ChevronLeft className="size-3.5" strokeWidth={2} />
              {originCanvas?"返回画布":"批量生产"}
            </Link>
            <span className="h-3.5 w-px bg-line" />
            <h1 className="text-sm font-semibold text-fg">新建批量任务</h1>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={productIds.size === 0 && !onlySelected}
              aria-pressed={onlySelected}
              onClick={() => setOnlySelected((v) => !v)}
              className={`h-7 rounded-full px-2.5 font-medium tabular-nums transition-colors disabled:opacity-45 ${
                onlySelected ? "bg-cta-bg text-cta-fg" : "bg-pill text-fg-2 hover:bg-hover hover:text-fg"
              }`}
            >
              {onlySelected ? `仅看已选 (${productIds.size})` : `已选 ${productIds.size} 款`}
            </button>
            {productIds.size > 0 && (
              <button
                type="button"
                onClick={() => {
                  setProductIds(new Set());
                  setOnlySelected(false);
                }}
                className="text-fg-3 transition-colors hover:text-fg"
              >
                清空
              </button>
            )}
          </div>
        </div>

        {/* 搜索 + 类目快捷胶囊 + 全选 */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {!onlySelected && (
            <label className="relative block w-60 max-w-[65%]">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3" strokeWidth={1.75} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索 SKU、名称…"
                aria-label="搜索商品"
                className="surface-input h-8 w-full rounded-full border border-border-strong bg-pill pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3"
              />
            </label>
          )}
          {onlySelected && (
            <button onClick={() => setOnlySelected(false)} className="text-xs text-fg-2 hover:text-fg">
              返回全部商品
            </button>
          )}
          {!onlySelected && categories.length > 0 && (
            <div className="order-last flex w-full flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setCategory("all")}
                className={`h-7.5 rounded-full px-2.5 text-xs font-medium transition-colors ${
                  category === "all" ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
                }`}
              >
                全部类目
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`h-7.5 rounded-full px-2.5 text-xs font-medium transition-colors ${
                    category === cat ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {!onlySelected && (
            <button
              type="button"
              onClick={toggleAllVisible}
              disabled={visible.length === 0}
              className="ml-auto h-8 rounded-full border border-border-strong px-3.5 text-xs font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-45"
            >
              {allVisibleSelected ? "取消全选" : q || category !== "all" ? "全选当前" : "全选商品"}
            </button>
          )}
        </div>

        {props.products.length === 0 ? (
          <div className="grid place-items-center rounded-3xl border border-dashed border-border-strong py-20 text-xs text-fg-2">
            <span>
              商品库是空的，先去
              <Link href="/products" className="mx-1 font-medium text-fg underline-offset-2 hover:underline">
                商品库
              </Link>
              新建商品
            </span>
          </div>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(126px,100%),1fr))] gap-x-3 gap-y-5">
            {visible.map((p) => {
              const on = productIds.has(p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setProductIds(toggle(productIds, p.id));
                      if (onlySelected && productIds.size === 1) setOnlySelected(false);
                    }}
                    className="group relative w-full text-left"
                    title={p.name}
                  >
                    <div
                      className={`relative aspect-square overflow-hidden rounded-2xl bg-panel ring-1 transition-shadow ${on ? "ring-2 ring-cta-bg" : "ring-line group-hover:ring-border-strong"}`}
                    >
                      <ProductThumb
                        product={p}
                        checker={false}
                        className={p.cutoutUrl ? "studio-stage size-full [&_img]:p-3" : "size-full [&_img]:object-cover"}
                      />
                    </div>
                    <span
                      className={`absolute top-2 right-2 grid size-5 place-items-center rounded-full border transition-all ${on ? "border-cta-bg bg-cta-bg text-cta-fg" : "border-white/60 bg-black/25 text-transparent opacity-0 group-hover:opacity-100"}`}
                    >
                      <Check className="size-3" strokeWidth={2.8} />
                    </span>
                    <span className="block truncate px-0.5 pt-2 text-xs font-medium text-fg">{p.name}</span>
                    <span className="block truncate px-0.5 pt-0.5 font-mono text-[11px] text-fg-3">
                      {p.sku}
                      {!p.imageUrl && <span className="font-sans text-accent-text"> · 缺主图</span>}
                    </span>
                  </button>
                </li>
              );
            })}
            {visible.length === 0 && <li className="col-span-full py-12 text-center text-xs text-fg-3">没有匹配的商品</li>}
          </ul>
        )}
      </main>

      {/* 右：V3 统一参数配置与实时算账栏 */}
      <aside className="flex shrink-0 flex-col border-line bg-panel lg:sticky lg:top-0 lg:h-[calc(100dvh_-_var(--shell-top,48px))] lg:w-[356px] lg:border-l max-lg:border-t">
        <div className="thin-scroll flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div>
            <div className={labelCls}>批次名称</div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              className={`${inputCls} rounded-xl`}
              aria-label="批次名称"
            />
          </div>

          <div>
            <div className={labelCls}>生产方式</div>
            <div role="radiogroup" aria-label="批量方式" className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-pill p-1">
              {(
                [
                  ["matrix", "模板矩阵", Layers],
                  ["workflow", "画布工作流", GitBranch],
                ] as const
              ).map(([id, text, IconCmp]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={mode === id}
                  onClick={() => setMode(id)}
                  className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors ${
                    mode === id ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  <IconCmp className="size-3.5" strokeWidth={1.75} />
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
                <div className={labelCls}>出图类型</div>
                <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-pill p-1">
                  {TOOLS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={tool === t.id}
                      onClick={() => selectTool(t.id)}
                      className={`h-7.5 rounded-lg text-xs font-medium transition-colors ${
                        tool === t.id ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-fg-2">
                    风格模板 <span className="ml-1 font-normal text-fg-3 tabular-nums">已选 {templateIds.size} 款</span>
                  </span>
                  <Link
                    href="/templates"
                    className="inline-flex items-center gap-0.5 text-[11px] text-fg-3 transition-colors hover:text-fg"
                  >
                    管理模板
                    <ArrowUpRight className="size-3" strokeWidth={1.8} />
                  </Link>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {toolTemplates.map((t) => {
                    const on = templateIds.has(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => setTemplateIds(toggle(templateIds, t.id))}
                        title={t.name}
                        className={`relative overflow-hidden rounded-xl border text-left transition-colors ${on ? "border-fg bg-pill-active text-fg" : "border-line bg-card text-fg-2 hover:border-border-strong"}`}
                      >
                        <TemplateSwatch template={t} className="h-16 w-full" />
                        {on && (
                          <span className="absolute top-1.5 right-1.5 grid size-4.5 place-items-center rounded-full bg-cta-bg text-cta-fg shadow">
                            <Check className="size-3" />
                          </span>
                        )}
                        <span className="block truncate px-2 py-1.5 text-[11px]">{t.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className={labelCls}>画面比例</div>
                <BatchRatioPicker value={ratio} onChange={setRatio} />
              </div>

              <div>
                <div className={labelCls}>每款商品每种风格</div>
                <Segmented options={COUNTS} value={count} onChange={setCount} format={(n) => `${n} 张`} />
              </div>

              <details className="group border-t border-line pt-3">
                <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium">
                  更多设置
                  <span className="ml-auto truncate text-[11px] font-normal text-fg-3">
                    {model?.name}
                    {userPrompt.trim() && " · 已添加描述"}
                  </span>
                  <ChevronDown className="size-3.5 group-open:rotate-180" />
                </summary>
                <div className="my-4">
                  <div className={labelCls}>生成模型</div>
                  <BatchModelSelect
                    models={toolModels}
                    value={model ? `${model.providerId}::${model.id}` : ""}
                    onChange={setModelKey}
                    unit="张"
                    ariaLabel="模型"
                  />
                </div>

                <div>
                  <div className={labelCls}>
                    补充描述 <span className="font-normal text-fg-3">选填，应用到每一格</span>
                  </div>
                  <textarea
                    value={userPrompt}
                    onChange={(e) => setUserPrompt(e.target.value)}
                    maxLength={1000}
                    rows={3}
                    placeholder="例如：画面干净，顶部留白 25% 方便后期排版"
                    className={`${inputCls} h-auto resize-none rounded-xl py-2 leading-relaxed`}
                    aria-label="补充描述"
                  />
                </div>
              </details>
            </>
          )}
        </div>

        {/* 底部算账与纯白主按钮 */}
        <div className="border-t border-line p-5">
          <dl className="mb-3 grid grid-cols-[1fr_auto] gap-y-1.5 text-xs">
            <dt className="text-fg-3">预计生成</dt>
            <dd className={`text-right font-medium tabular-nums ${tooMany ? "text-danger" : "text-fg"}`}>{output}</dd>
            <dt className="text-fg-3">预计消耗</dt>
            <dd
              className={`inline-flex items-center justify-end gap-1 font-medium tabular-nums ${tooExpensive ? "text-danger" : "text-fg"}`}
            >
              <Sparkles className="size-3 text-accent" strokeWidth={2} />
              <span>{cost.toLocaleString("zh-CN")} 点</span>
              <span className="font-normal text-fg-3">/ {props.balance.toLocaleString("zh-CN")}</span>
            </dd>
          </dl>

          {tooMany && (
            <p className="mb-3 rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger">
              单个批次最多 {props.maxImages} {unit}
              {mode === "workflow" ? "（含中间步骤），请减少商品或张数" : "，请减少商品、模板或张数"}。
            </p>
          )}
          {!tooMany && tooExpensive && (
            <p className="mb-3 rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger">额度不足，请联系管理员追加。</p>
          )}
          {missingImages > 0 && (
            <p className="mb-3 rounded-xl bg-accent-soft px-3 py-2 text-xs text-accent-text">
              {missingImages} 款商品缺少参考图，生成结果可能与实物外观有偏差。
            </p>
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
            className="mt-1 inline-flex h-10 w-full items-center justify-center rounded-full bg-cta-bg px-4 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy
              ? "提交中…"
              : productIds.size === 0
                ? "请先勾选商品"
                : mode === "workflow"
                  ? wf.workflow
                    ? "启动工作流批量"
                    : "请选择工作流"
                  : images === 0
                    ? "请选择至少 1 个模板"
                    : "开始批量生成"}
          </button>
        </div>
      </aside>
    </div>
  );
}
