"use client";

import { useEffect, useState } from "react";
import type { ExportPresetView } from "@/lib/types";
import { Icon } from "./icon";
import { Dialog, btnPrimary, btnSecondary } from "./ui";

export interface ExportChoice {
  presets: string[];
  fit: "contain" | "cover";
}

const STORE_KEY = "feiai.export";
const DEFAULT_CHOICE: ExportChoice = { presets: ["original"], fit: "contain" };

/** 记住上次的导出选择（只存在本机浏览器）。 */
function loadChoice(valid: Set<string>): ExportChoice {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as ExportChoice | null;
    const presets = raw?.presets?.filter((p) => valid.has(p)) ?? [];
    if (presets.length) return { presets, fit: raw?.fit === "cover" ? "cover" : "contain" };
  } catch {
    // 隐私模式等情况下读不到，使用默认值
  }
  return DEFAULT_CHOICE;
}

export function ExportDialog({
  open,
  onClose,
  count,
  presets,
  onExport,
}: {
  open: boolean;
  onClose: () => void;
  count: number;
  presets: ExportPresetView[];
  onExport: (choice: ExportChoice) => void;
}) {
  const [choice, setChoice] = useState<ExportChoice>(DEFAULT_CHOICE);

  useEffect(() => {
    if (open) setChoice(loadChoice(new Set(["original", ...presets.map((p) => p.id)])));
  }, [open, presets]);

  const toggle = (id: string) =>
    setChoice((c) => ({
      ...c,
      presets: c.presets.includes(id) ? c.presets.filter((p) => p !== id) : [...c.presets, id],
    }));

  const groups = new Map<string, ExportPresetView[]>();
  for (const p of presets) groups.set(p.platform, [...(groups.get(p.platform) ?? []), p]);
  const files = count * choice.presets.length;
  const resizing = choice.presets.some((p) => p !== "original");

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
        className={`flex h-9 min-w-0 items-center gap-2 rounded-lg border px-2.5 text-left text-xs transition-colors max-sm:gap-1.5 max-sm:px-2 ${
          on ? "border-accent bg-accent-soft text-fg" : "border-border text-fg-2 hover:text-fg"
        }`}
      >
        <span className={`grid size-4 shrink-0 place-items-center rounded ${on ? "bg-accent text-accent-fg" : "border border-border"}`}>
          {on && <Icon name="check" size={11} strokeWidth={3} />}
        </span>
        <span className="truncate">{label}</span>
        {sub && <span className="ml-auto shrink-0 text-[11px] text-fg-3 tabular-nums max-sm:text-[10px]">{sub}</span>}
      </button>
    );
  };

  return (
    <Dialog open={open} onClose={onClose} title={`导出 ${count} 张图`} width={560}>
      <div className="flex flex-col gap-4">
        <section>
          <div className="mb-2 text-xs font-medium text-fg-2">原始文件</div>
          <div className="grid grid-cols-2 gap-1.5">{chip("original", "原图", "不缩放")}</div>
        </section>
        <section>
          <div className="mb-2 text-xs font-medium text-fg-2">
            平台尺寸 <span className="font-normal text-fg-3">输出白底 JPEG，以平台后台的最新规则为准</span>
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
            <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-[10px] border border-border bg-card p-[3px]">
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
                  className={`h-[30px] rounded-[7px] text-xs transition-colors ${
                    choice.fit === v ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        )}
        <p className="text-[11.5px] leading-relaxed text-fg-3">
          导出的文件都带有 AI 生成内容隐式标识（文件元数据），按规定不要删除。
        </p>
        <div className="flex items-center gap-2 border-t border-line pt-4">
          <span className="flex-1 text-xs text-fg-2 tabular-nums">
            {count} 张 × {choice.presets.length} 种 = {files} 个文件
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
