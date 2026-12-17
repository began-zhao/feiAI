"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { ExportPresetView, LayoutSummaryView } from "@/lib/types";
import { Icon } from "./icon";
import { Dialog, btnPrimary, btnSecondary } from "./ui";

export interface ExportChoice {
  presets: string[];
  fit: "contain" | "cover";
  /** 套用的排版 */
  layoutId?: string;
}

const STORE_KEY = "feiai.export";
const DEFAULT_CHOICE: ExportChoice = { presets: ["original"], fit: "contain" };

/** 记住上次的导出选择（只存在本机浏览器）。 */
function loadChoice(valid: Set<string>): ExportChoice {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as ExportChoice | null;
    const presets = raw?.presets?.filter((p) => valid.has(p)) ?? [];
    if (presets.length) return { presets, fit: raw?.fit === "cover" ? "cover" : "contain", layoutId: raw?.layoutId };
  } catch {
    // 隐私模式等情况下读不到，使用默认值
  }
  return DEFAULT_CHOICE;
}

export function ExportDialog({
  open,
  onClose,
  count,
  videoCount = 0,
  presets,
  onExport,
}: {
  open: boolean;
  onClose: () => void;
  count: number;
  /** 其中的视频条数：视频按原文件导出，不处理尺寸和排版 */
  videoCount?: number;
  presets: ExportPresetView[];
  onExport: (choice: ExportChoice) => void;
}) {
  const [choice, setChoice] = useState<ExportChoice>(DEFAULT_CHOICE);
  const [layouts, setLayouts] = useState<LayoutSummaryView[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setChoice(loadChoice(new Set(["original", ...presets.map((p) => p.id)])));
    let alive = true;
    api<{ layouts: LayoutSummaryView[] }>("/api/layouts").then((res) => {
      if (!alive) return;
      const list = res.ok ? res.data.layouts : [];
      setLayouts(list);
      // 上次选的排版已经被删掉了：回到不套用
      setChoice((c) => (c.layoutId && !list.some((l) => l.id === c.layoutId) ? { ...c, layoutId: undefined } : c));
    });
    return () => {
      alive = false;
    };
  }, [open, presets]);

  const toggle = (id: string) =>
    setChoice((c) => ({
      ...c,
      presets: c.presets.includes(id) ? c.presets.filter((p) => p !== id) : [...c.presets, id],
    }));

  const groups = new Map<string, ExportPresetView[]>();
  for (const p of presets) groups.set(p.platform, [...(groups.get(p.platform) ?? []), p]);
  const images = count - videoCount;
  const files = images * choice.presets.length + videoCount;
  const layout = layouts?.find((l) => l.id === choice.layoutId);
  const resizing = !layout && choice.presets.some((p) => p !== "original");

  function submit() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(choice));
    } catch {
      // 忽略
    }
    onExport(choice);
  }

  const chip = (id: string, label: string, sub?: string) => {
    const on = choice.presets.includes(id);
    return (
      <button
        key={id}
        type="button"
        aria-pressed={on}
        onClick={() => toggle(id)}
        className={`flex h-9 min-w-0 items-center gap-2 rounded-xl border px-2.5 text-left text-xs transition-colors max-sm:gap-1.5 max-sm:px-2 ${
          on
            ? "border-cta-bg bg-pill-active text-fg"
            : "border-border bg-card text-fg-2 hover:border-border-strong hover:text-fg"
        }`}
      >
        <span
          className={`grid size-4 shrink-0 place-items-center rounded-md transition-colors ${
            on ? "bg-cta-bg text-cta-fg" : "border border-border-strong bg-transparent"
          }`}
        >
          {on && <Icon name="check" size={11} strokeWidth={3} />}
        </span>
        <span className="truncate font-medium">{label}</span>
        {sub && <span className="ml-auto shrink-0 text-[11px] text-fg-3 tabular-nums max-sm:text-[10px]">{sub}</span>}
      </button>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} title={videoCount ? `导出 ${count} 个作品` : `导出 ${count} 张图`} width={560}>
      <div className="flex flex-col gap-4">
        <section>
          <div className="mb-2 flex items-center text-xs font-medium text-fg-2">
            <span className="flex-1">
              套用排版 <span className="font-normal text-fg-3">图作为主图，文字按 SKU 替换</span>
            </span>
            <Link href="/layouts" className="font-normal text-fg-3 hover:text-fg">
              管理排版
            </Link>
          </div>
          <div role="radiogroup" aria-label="套用排版" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {[null, ...(layouts ?? [])].map((l) => {
              const on = (l?.id ?? undefined) === choice.layoutId;
              return (
                <button
                  key={l?.id ?? "none"}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setChoice((c) => ({ ...c, layoutId: l?.id }))}
                  className={`flex w-[94px] shrink-0 flex-col items-center gap-1.5 rounded-xl border p-1.5 text-[11.5px] transition-colors ${
                    on
                      ? "border-cta-bg bg-pill-active font-medium text-fg"
                      : "border-border bg-card text-fg-2 hover:border-border-strong hover:text-fg"
                  }`}
                >
                  <span className="checker grid size-[64px] place-items-center overflow-hidden rounded-lg">
                    {l ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 缩略图走 /api/layouts
                      <img src={l.thumbUrl.replace("size=480", "size=160")} alt="" className="max-h-full max-w-full object-contain" />
                    ) : (
                      <Icon name="image" size={18} className="text-fg-3" />
                    )}
                  </span>
                  <span className="w-full truncate text-center">{l ? l.name : "不套用"}</span>
                </button>
              );
            })}
            {layouts === null && <span className="self-center px-2 text-xs text-fg-3">加载中…</span>}
          </div>
        </section>
        <section>
          <div className="mb-2 text-xs font-medium text-fg-2">{layout ? "排版原尺寸" : "原始文件"}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {layout ? chip("original", "PNG", `${layout.width}×${layout.height}`) : chip("original", "原图", "不缩放")}
          </div>
        </section>
        <section>
          <div className="mb-2 text-xs font-medium text-fg-2">
            平台尺寸{" "}
            <span className="font-normal text-fg-3">
              {layout ? "按排版的图层约束重排，输出白底 JPEG" : "输出白底 JPEG，以平台后台的最新规则为准"}
            </span>
          </div>
          <div className="flex flex-col gap-2.5">
            {[...groups].map(([platform, list]) => (
              <div key={platform} className="grid grid-cols-[72px_1fr] items-start gap-2 max-sm:grid-cols-1 max-sm:gap-1">
                <span className="pt-2.5 text-xs text-fg-3 max-sm:pt-0">{platform}</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {list.map((p) => chip(p.id, p.name, `${p.width}×${p.height}`))}
                </div>
              </div>
            ))}
          </div>
        </section>
        {resizing && (
          <section>
            <div className="mb-2 text-xs font-medium text-fg-2">比例不一致时</div>
            <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-pill p-0.5">
              {(
                [
                  ["contain", "完整保留，补白边"],
                  ["cover", "铺满画面，居中裁切"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={choice.fit === v}
                  onClick={() => setChoice((c) => ({ ...c, fit: v }))}
                  className={`h-[30px] rounded-lg text-xs font-medium transition-colors ${
                    choice.fit === v ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        )}
        {videoCount > 0 && (
          <p className="rounded-lg border border-border bg-card px-3 py-2 text-xs text-fg-2">
            {images > 0 ? `其中 ${videoCount} 条视频` : "视频"}按原文件导出，放在 SKU 目录下，不处理尺寸，也不套用排版。
          </p>
        )}
        <p className="text-[11.5px] leading-relaxed text-fg-3">
          导出的文件都带有 AI 生成内容隐式标识（文件元数据），按规定不要删除。
        </p>
        <div className="flex items-center gap-2 border-t border-line pt-4">
          <span className="flex-1 text-xs text-fg-2 tabular-nums">
            {videoCount ? `${images} 张 × ${choice.presets.length} 种 + ${videoCount} 条视频 = ${files} 个文件` : `${count} 张 × ${choice.presets.length} 种 = ${files} 个文件`}
          </span>
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="button" onClick={submit} disabled={files === 0} className={btnPrimary}>
            <Icon name="download" size={14} />
            下载 zip
          </button>
        </div>
      </div>
    </Dialog>
  );
}
