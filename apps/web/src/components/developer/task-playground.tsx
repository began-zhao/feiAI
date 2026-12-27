"use client";

import { taskCost } from "@feiai/core/shared";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Play } from "lucide-react";
import { useState } from "react";
import type { ModelView, ProductView, TemplateView } from "@/lib/types";
import { useConsole } from "../admin/console-state";
import { CodeBlock, CopyButton } from "./code";

export interface PlaygroundData {
  products: Pick<ProductView, "id" | "sku" | "name" | "imageUrl">[];
  templates: Pick<TemplateView, "id" | "name" | "tool">[];
  models: ModelView[];
}

function Choice({ label, options, value, change }: {
  label: string;
  options: { id: string; name: string }[];
  value?: string;
  change: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = options.find((o) => o.id === value)?.name;
  const matches = options.filter((o) => o.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Popover.Root open={open} onOpenChange={(v) => { setOpen(v); setSearch(""); }}>
      <Popover.Trigger aria-label={label} title={selected} disabled={!options.length}
        className="flex h-9 w-full items-center gap-3 rounded-xl border border-border bg-card px-3 text-xs hover:border-border-strong disabled:text-fg-3">
        <span className="shrink-0 text-fg-3">{label}</span>
        <span className="ml-auto truncate">{selected ?? "暂无可选项"}</span>
        <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={5} collisionPadding={12} className="thin-scroll z-50 max-h-[min(280px,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] overflow-auto rounded-xl border border-border-strong bg-panel p-1.5 text-xs text-fg shadow-float">
          {options.length > 6 && <input className="sticky top-0 mb-1 h-8 w-full rounded-lg bg-card px-2 outline-none" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={"搜索" + label} />}
          {!matches.length && <p className="p-3 text-fg-3">没有匹配项</p>}
          {matches.map((o) => (
            <button key={o.id} aria-pressed={o.id === value} onClick={() => { change(o.id); setOpen(false); setSearch(""); }}
              className="flex w-full items-center justify-between gap-2 rounded-lg p-2 text-left hover:bg-hover aria-pressed:bg-pill">
              {o.name}{o.id === value && <Check className="size-3.5 shrink-0" />}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const tools = { scene: "场景图", white_bg: "白底图", video: "商品视频" };
const pill = "rounded-lg px-2 py-1.5 text-xs text-fg-3 hover:text-fg aria-pressed:bg-pill-active aria-pressed:text-fg";

export function TaskPlayground({ base, data }: { base: string; data: PlaygroundData }) {
  const { params, setParams } = useConsole();
  const [preview, setPreview] = useState("");
  const { tool, count, aspectRatio, duration, lang } = params;
  const video = tool === "video";
  const products = data.products.filter((p) => !video || p.imageUrl);
  const templates = data.templates.filter((t) => t.tool === tool);
  const models = data.models.filter((m) => m.tools.includes(tool));
  const product = products.find((p) => p.id === params.product) ?? products[0];
  const template = templates.find((t) => t.id === params.template) ?? templates[0];
  const model = models.find((m) => m.providerId + "/" + m.id === params.model) ?? models[0];
  const body = JSON.stringify({
    tool, providerId: model?.providerId, modelId: model?.id, productId: product?.id, templateId: template?.id,
    aspectRatio, count, duration: video ? duration : undefined,
  }, null, 2);
  const ready = product && template && model;
  const curl = [
    'curl -X POST "' + base + '/tasks"',
    '  -H "Authorization: Bearer $FEIAI_TOKEN"',
    '  -H "Content-Type: application/json"',
    "  -d '" + body.replaceAll("'", "'\\''") + "'",
  ].join(" \\" + "\n");
  const ts = [
    "const response = await fetch(" + JSON.stringify(base + "/tasks") + ", {",
    '  method: "POST",',
    '  headers: {',
    '    Authorization: "Bearer " + process.env.FEIAI_TOKEN,',
    '    "Content-Type": "application/json",',
    '  },',
    "  body: JSON.stringify(" + body.replaceAll("\n", "\n  ") + "),",
    "});",
    "console.log(await response.json());",
  ].join("\n");
  const code = lang === "cURL" ? curl : ts;
  return (
    <section id="playground" aria-label="生成请求预览" className="mb-8 scroll-mt-44">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold">生成请求预览</h2>
        <code className="text-xs text-fg-3">POST /tasks</code>
      </div>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(270px,0.85fr)_minmax(0,1.4fr)]">
        <div className="min-w-0 space-y-3 rounded-2xl border border-line bg-panel p-4">
          <div className="grid grid-cols-3 rounded-xl bg-pill p-1">
            {(Object.keys(tools) as (keyof typeof tools)[]).map((key) => (
              <button key={key} className={pill} aria-pressed={tool === key}
                onClick={() => setParams({ ...params, tool: key, count: key === "video" ? Math.min(2, count) : count })}>{tools[key]}</button>
            ))}
          </div>
          <Choice label="商品 SKU" options={products.map((p) => ({ id: p.id, name: p.sku + " · " + p.name }))} value={product?.id} change={(product) => setParams({ ...params, product })} />
          <Choice label="风格模板" options={templates} value={template?.id} change={(template) => setParams({ ...params, template })} />
          <Choice label="生成模型" options={models.map((m) => ({ id: m.providerId + "/" + m.id, name: m.providerName + " · " + m.name }))} value={model && model.providerId + "/" + model.id} change={(model) => setParams({ ...params, model })} />
          <div className="flex items-center justify-between text-xs text-fg-3">
            画面比例
            <div>{["1:1", "3:4", "9:16", "16:9"].map((v) => <button className={pill} key={v} aria-pressed={aspectRatio === v} onClick={() => setParams({ ...params, aspectRatio: v })}>{v}</button>)}</div>
          </div>
          <div className="flex items-center justify-between text-xs text-fg-3">
            {video ? "视频数量" : "生成张数"}
            <div>{(video ? [1, 2] : [1, 2, 3, 4]).map((n) => <button className={pill + " min-w-8"} key={n} aria-pressed={count === n} onClick={() => setParams({ ...params, count: n })}>{n}</button>)}</div>
          </div>
          {video && <div className="flex items-center justify-between text-xs text-fg-3">视频时长<div>{[5, 10].map((n) => <button key={n} className={pill} aria-pressed={duration === n} onClick={() => setParams({ ...params, duration: n })}>{n} 秒</button>)}</div></div>}
          <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
            <span className="text-[11px] text-fg-3">本地模拟，不提交或扣费</span>
            <button className="lib-btn primary shrink-0 disabled:opacity-40" disabled={!ready} onClick={() => setPreview(body)}><Play />模拟请求</button>
          </div>
        </div>
        {ready ? (
          <div className="min-w-0 overflow-hidden rounded-2xl border border-line bg-canvas">
            <div className="flex items-center gap-1 border-b border-line p-2">
              {["cURL", "TypeScript"].map((v) => <button key={v} className={pill} aria-pressed={v === lang} onClick={() => setParams({ ...params, lang: v })}>{v}</button>)}
              <CopyButton text={code} className="ml-auto" label="复制代码" />
            </div>
            <pre className="thin-scroll overflow-x-auto p-4 text-xs leading-relaxed"><code>{code}</code></pre>
          </div>
        ) : <p className="p-4 text-xs text-fg-3">请先配置可用的模型、对应模板和商品{video && "（视频需要商品图）"}。</p>}
      </div>
      <p className="mt-2 text-xs text-fg-3">在已部署站点执行复制的代码会创建真实任务并消耗额度。请先设置环境变量 FEIAI_TOKEN。</p>
      {preview === body && ready && (
        <div role="status" className="mt-3">
          <CodeBlock label="模拟响应 · 201 · 节选" code={JSON.stringify({ task: {
            id: "mock-task", status: "queued", tool, provider: model.providerId, model: model.id,
            productId: product.id, templateId: template.id, aspectRatio, count, duration: video ? duration : null,
            cost: taskCost(model, tool, count, duration), results: [],
          } }, null, 2)} />
        </div>
      )}
    </section>
  );
}
