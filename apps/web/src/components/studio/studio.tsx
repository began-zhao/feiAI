"use client";

import { TemplateSwatch } from "@/components/template-swatch";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ModelView, ProductView, TaskView, TemplateView } from "@/lib/types";
import { Icon } from "../icon";
import { FirstFramePicker, nearestRatio, type FirstFrame } from "./first-frame-picker";
import { ProductPicker } from "./product-picker";
import { Segmented } from "./segmented";
import { TaskFeed } from "./task-feed";

type Tool = "scene" | "white_bg" | "free" | "video";

const TOOLS: { id: Tool | "model" | "copy"; label: string; ready: boolean }[] = [
  { id: "white_bg", label: "白底图", ready: true },
  { id: "scene", label: "场景图", ready: true },
  { id: "free", label: "自由生成", ready: true },
  { id: "model", label: "模特图", ready: false },
  { id: "video", label: "商品视频", ready: true },
  { id: "copy", label: "卖点文案", ready: false },
];

const RATIOS = ["1:1", "3:4", "9:16", "16:9"] as const;
const COUNTS = [1, 2, 4] as const;
const VIDEO_COUNTS = [1, 2] as const;
const DURATIONS = [5, 10] as const;
const AUDIO = ["off", "on"] as const;

export function Studio(props: {
  products: ProductView[];
  templates: TemplateView[];
  models: ModelView[];
  initialTasks: TaskView[];
}) {
  const router = useRouter();
  const [tool, setTool] = useState<Tool>("scene");
  // 默认选第一个有商品图的（新建还没拍图的商品通常排在最前面）
  const [productId, setProductId] = useState<string | undefined>((props.products.find((p) => p.imageUrl) ?? props.products[0])?.id);
  const [templateId, setTemplateId] = useState<string | undefined>(
    () => props.templates.find((t) => t.tool === "scene")?.id,
  );
  const [userPrompt, setUserPrompt] = useState("");
  const [ratio, setRatio] = useState<(typeof RATIOS)[number]>("1:1");
  const [count, setCount] = useState<(typeof COUNTS)[number]>(4);
  const [modelKey, setModelKey] = useState<string>("");
  // 图生视频
  const [firstFrame, setFirstFrame] = useState<FirstFrame | null>(null);
  const [duration, setDuration] = useState<(typeof DURATIONS)[number]>(5);
  const [audio, setAudio] = useState<(typeof AUDIO)[number]>("off");
  const [videoCount, setVideoCount] = useState<(typeof VIDEO_COUNTS)[number]>(1);
  const [tasks, setTasks] = useState(props.initialTasks);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const toolTemplates = useMemo(() => props.templates.filter((t) => t.tool === tool), [props.templates, tool]);

  // 切换工具时，默认选中该工具的第一个模板
  function selectTool(next: Tool) {
    setTool(next);
    setTemplateId(props.templates.find((t) => t.tool === next)?.id);
  }
  const toolModels = useMemo(() => props.models.filter((m) => m.tools.includes(tool)), [props.models, tool]);
  const model = toolModels.find((m) => `${m.providerId}::${m.id}` === modelKey) ?? toolModels[0];
  const isVideo = tool === "video";
  const n = isVideo ? videoCount : count;
  // 视频按秒计费
  const cost = (model?.creditsPerImage ?? 0) * n * (isVideo ? duration : 1);
  const needsProduct = tool !== "free";
  const product = props.products.find((p) => p.id === productId);

  // 换商品时，首帧回到这个商品的原图
  useEffect(() => {
    const url = product?.originalUrl ?? product?.imageUrl;
    setFirstFrame(url ? { kind: "product", url } : null);
  }, [product]);

  function chooseFrame(f: FirstFrame | null, size?: { w: number; h: number }) {
    setFirstFrame(f);
    if (size) setRatio(nearestRatio(size.w, size.h));
  }

  // ---- 轮询：有进行中的任务时每 1.5 秒刷新；任务结束时刷新额度 ----
  const active = tasks.some((t) => t.status === "queued" || t.status === "running");
  const prevStatus = useRef(new Map(tasks.map((t) => [t.id, t.status])));

  const refresh = useCallback(async () => {
    const res = await fetch("/api/tasks", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { tasks: TaskView[] };
    const finished = data.tasks.some((t) => {
      const before = prevStatus.current.get(t.id);
      return (before === "queued" || before === "running") && (t.status === "succeeded" || t.status === "failed");
    });
    prevStatus.current = new Map(data.tasks.map((t) => [t.id, t.status]));
    setTasks(data.tasks);
    if (finished) router.refresh();
  }, [router]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, [active, refresh]);

  async function generate() {
    if (!model) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool,
          providerId: model.providerId,
          modelId: model.id,
          productId: needsProduct ? productId : undefined,
          templateId: needsProduct ? templateId : undefined,
          userPrompt: userPrompt || undefined,
          aspectRatio: ratio,
          count: n,
          ...(isVideo
            ? {
                duration,
                audio: audio === "on",
                firstFrame: firstFrame && firstFrame.kind !== "product" ? { kind: firstFrame.kind, id: firstFrame.id } : undefined,
              }
            : {}),
        }),
      });
      if (!res.ok) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "提交失败");
        return;
      }
      await refresh();
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    !!model &&
    !submitting &&
    (needsProduct ? !!productId && !!templateId : userPrompt.trim().length > 0) &&
    (!isVideo || !!firstFrame);

  return (
    <div className="flex min-w-0 flex-1 max-lg:flex-col">
      {/* ---------- 参数面板 ---------- */}
      <section
        aria-label="生成参数"
        className="flex shrink-0 flex-col border-line bg-panel max-lg:border-b lg:sticky lg:top-0 lg:h-[calc(100dvh-53px)] lg:w-[340px] lg:self-start lg:border-r"
      >
        <div className="flex flex-1 flex-col gap-5 p-4 lg:overflow-y-auto">
          <div className="grid grid-cols-3 gap-1.5">
            {TOOLS.map((t) => {
              const selected = t.id === tool;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={!t.ready}
                  onClick={() => t.ready && selectTool(t.id as Tool)}
                  aria-pressed={selected}
                  title={t.ready ? undefined : "即将推出"}
                  className={`h-14 rounded-lg text-xs transition-colors duration-150 ${
                    selected
                      ? "border-[1.5px] border-accent bg-accent-soft text-fg"
                      : "border border-border text-fg-btn hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {needsProduct && (
            <Field label="商品" action={<Link href="/products" className="text-xs text-fg-2 hover:text-fg">管理</Link>}>
              <ProductPicker products={props.products} value={productId} onChange={setProductId} />
            </Field>
          )}

          {isVideo && (
            <Field label="首帧">
              <FirstFramePicker product={product} value={firstFrame} ratio={ratio} onChange={chooseFrame} />
            </Field>
          )}

          {needsProduct && (
            <Field label={tool === "white_bg" ? "背景模板" : isVideo ? "镜头" : "场景模板"}>
              <div className="grid grid-cols-3 gap-2">
                {toolTemplates.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTemplateId(t.id)}
                    aria-pressed={t.id === templateId}
                    className="text-left"
                  >
                    <TemplateSwatch
                      template={t}
                      split
                      className={`aspect-square rounded-[10px] outline-2 transition-[outline-color] duration-150 ${
                        t.id === templateId ? "outline-offset-2 outline-accent" : "outline-transparent"
                      }`}
                    />
                    <span className={`mt-1.5 block text-[11.5px] ${t.id === templateId ? "text-fg" : "text-fg-2"}`}>{t.name}</span>
                  </button>
                ))}
              </div>
            </Field>
          )}

          <Field label={needsProduct ? "补充描述" : "描述"} hint={needsProduct ? "可选" : undefined} htmlFor="prompt">
            <textarea
              id="prompt"
              rows={3}
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              maxLength={1000}
              placeholder={isVideo ? "例如：杯口缓缓冒出热气，镜头最后停在 Logo 上" : needsProduct ? "例如：清晨侧逆光，旁边一本摊开的书" : "描述你想要的画面"}
              className="w-full resize-none rounded-[10px] border border-border bg-card px-3 py-2.5 text-[13px] leading-relaxed outline-none placeholder:text-fg-3 focus:border-accent"
            />
          </Field>

          <Field label="比例" hint={isVideo ? "首帧按比例居中裁切" : undefined}>
            <Segmented options={RATIOS} value={ratio} onChange={setRatio} label="比例" />
          </Field>

          {isVideo && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="时长">
                <Segmented options={DURATIONS} value={duration} onChange={setDuration} format={(d) => `${d} 秒`} label="时长" />
              </Field>
              <Field label="声音" hint="模型支持时">
                <Segmented options={AUDIO} value={audio} onChange={setAudio} format={(a) => (a === "on" ? "配音" : "无声")} label="声音" />
              </Field>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label="数量">
              {isVideo ? (
                <Segmented options={VIDEO_COUNTS} value={videoCount} onChange={setVideoCount} label="数量" />
              ) : (
                <Segmented options={COUNTS} value={count} onChange={setCount} label="数量" />
              )}
            </Field>
            <Field label="模型" htmlFor="model">
              <div className="relative">
                <select
                  id="model"
                  value={model ? `${model.providerId}::${model.id}` : ""}
                  onChange={(e) => setModelKey(e.target.value)}
                  className="h-[38px] w-full appearance-none rounded-[10px] border border-border bg-card pr-8 pl-3 text-[12.5px] outline-none focus:border-accent"
                >
                  {toolModels.map((m) => (
                    <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
                      {m.name} · {m.providerName}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={14} className="pointer-events-none absolute top-3 right-2.5 text-fg-2" />
              </div>
            </Field>
          </div>

          {toolModels.length === 0 && (
            <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs leading-relaxed text-fg-2">
              还没有可用于「{TOOLS.find((t) => t.id === tool)?.label}」的模型，请管理员在「管理后台 → 模型渠道」里添加并勾选这个工具。
            </p>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-line px-4 py-3.5">
          <div className="text-xs text-fg-3">
            预计消耗
            <div className="text-[15px] font-semibold text-fg">{cost} 点</div>
          </div>
          <button
            type="button"
            onClick={generate}
            disabled={!canSubmit}
            className="h-11 flex-1 rounded-[10px] bg-accent text-sm font-semibold text-accent-fg transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? "提交中…" : isVideo ? `生成 ${n} 条视频` : `生成 ${n} 张`}
          </button>
        </div>
      </section>

      {/* ---------- 结果流 ---------- */}
      <TaskFeed tasks={tasks} products={props.products} templates={props.templates} />
    </div>
  );
}

function Field({
  label,
  hint,
  action,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  action?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs font-medium text-fg-2">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
        {hint && <span className="font-normal text-fg-3">{hint}</span>}
        {action}
      </div>
      {children}
    </div>
  );
}
