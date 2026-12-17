"use client";

import type { FontFamily } from "@feiai/core/layout";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "../icon";

export const fieldCls =
  "h-8 w-full min-w-0 rounded-xl border border-border bg-card px-2.5 text-xs text-fg outline-none transition-colors placeholder:text-fg-3 focus:border-border-strong disabled:opacity-50";

export function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3.5 last:border-b-0">
      <div className="mb-2.5 flex min-h-5 items-center gap-2">
        <h3 className="flex-1 text-xs font-medium text-fg-2">{title}</h3>
        {action}
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  );
}

export function Grid2({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2">{children}</div>;
}

/**
 * 数字输入：回车或失焦时提交；上下方向键 ±1（Shift ±10）；按住左边的标签左右拖动可以快速调整。
 */
export function NumberField({
  label,
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  step = 1,
  digits = 0,
  suffix,
  placeholder,
  disabled,
  title,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  digits?: number;
  suffix?: string;
  placeholder?: string;
  disabled?: boolean;
  title?: string;
}) {
  const fmt = (v: number | undefined) => (v === undefined ? "" : String(Number(v.toFixed(digits))));
  const [text, setText] = useState(fmt(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(fmt(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const commit = (raw: string) => {
    const t = raw.trim();
    if (t === "" && placeholder !== undefined) return onChange(undefined);
    const v = Number(t);
    if (Number.isFinite(v)) onChange(clamp(v));
    else setText(fmt(value));
  };

  const scrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const start = e.clientX;
    const base = value ?? 0;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const k = ev.shiftKey ? 10 : 1;
      onChange(clamp(Number((base + Math.round((ev.clientX - start) / 2) * step * k).toFixed(digits))));
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <label
      title={title}
      className={`flex h-8 min-w-0 items-center rounded-xl border bg-card text-xs transition-colors ${
        focused ? "border-border-strong" : "border-border"
      } ${disabled ? "opacity-50" : ""}`}
    >
      <span onPointerDown={scrub} className="shrink-0 cursor-ew-resize select-none pl-2 pr-1 text-[11px] text-fg-3">
        {label}
      </span>
      <input
        value={text}
        disabled={disabled}
        inputMode="decimal"
        placeholder={placeholder}
        onFocus={(e) => {
          setFocused(true);
          e.currentTarget.select();
        }}
        onBlur={(e) => {
          setFocused(false);
          commit(e.currentTarget.value);
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget.value);
          else if (e.key === "Escape") {
            setText(fmt(value));
            e.currentTarget.blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const k = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1) * step;
            const v = clamp(Number(((value ?? 0) + k).toFixed(digits)));
            setText(fmt(v));
            onChange(v);
          }
        }}
        className="h-full w-full min-w-0 bg-transparent pr-2 text-right tabular-nums text-fg outline-none placeholder:text-fg-3"
      />
      {suffix && <span className="shrink-0 pr-2 text-[11px] text-fg-3">{suffix}</span>}
    </label>
  );
}

/** 一组互斥按钮，可以只显示图标。 */
export function Seg<V extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: V;
  options: { value: V; label: string; icon?: IconName }[];
  onChange: (v: V) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex h-8 min-w-0 gap-0.5 rounded-xl border border-border bg-pill p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.icon ? o.label : undefined}
          title={o.icon ? o.label : undefined}
          onClick={() => onChange(o.value)}
          className={`flex min-w-0 flex-1 items-center justify-center rounded-lg px-1.5 text-xs font-medium transition-colors ${
            value === o.value ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
          }`}
        >
          {o.icon ? <Icon name={o.icon} size={14} /> : <span className="truncate">{o.label}</span>}
        </button>
      ))}
    </div>
  );
}

export function CollapsibleSection({
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-line last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-hover/50"
      >
        <span className="shrink-0 text-xs font-medium text-fg-2">{title}</span>
        {summary && !open && <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] tabular-nums text-fg-3">{summary}</span>}
        {(!summary || open) && <span className="flex-1" />}
        <ChevronDown className={`size-3.5 shrink-0 text-fg-3 transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="flex flex-col gap-2.5 px-4 pb-3.5">{children}</div>}
    </section>
  );
}

/** Figma UI3 风格按需效果行：未开启时只占极简一行 + 按钮，开启后原地展开参数。 */
export function EffectRow({
  title,
  on,
  onToggle,
  children,
}: {
  title: string;
  on: boolean;
  onToggle: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div className={`rounded-xl transition-colors ${on ? "border border-border bg-card/60 p-2.5" : "hover:bg-hover/60"}`}>
      <div className={`flex items-center justify-between gap-2 ${on ? "mb-2" : "h-8 px-2"}`}>
        <span className={`text-xs ${on ? "font-medium text-fg" : "text-fg-2"}`}>{title}</span>
        <button
          type="button"
          aria-label={on ? `移除${title}` : `添加${title}`}
          title={on ? `移除${title}` : `添加${title}`}
          onClick={() => onToggle(!on)}
          className="grid size-6 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-hover hover:text-fg"
        >
          {on ? <Minus className="size-3.5" /> : <Plus className="size-3.5" />}
        </button>
      </div>
      {on && <div className="flex flex-col gap-2">{children}</div>}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors ${
        checked ? "bg-cta-bg" : "border border-border bg-pill"
      }`}
    >
      <span
        className={`absolute top-1/2 size-3 -translate-y-1/2 rounded-full shadow-xs transition-[left] duration-150 ${
          checked ? "left-[15px] bg-cta-fg" : "left-[2px] bg-fg-3"
        }`}
      />
    </button>
  );
}

/** 带开关的分组（描边、阴影、底色这类可选效果）。 */
export function Optional({
  title,
  on,
  onToggle,
  children,
}: {
  title: string;
  on: boolean;
  onToggle: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Section title={title} action={<Switch checked={on} onChange={onToggle} label={title} />}>
      {on ? children : null}
    </Section>
  );
}

const HEX = /^#?[0-9a-fA-F]{6}$/;

const QUICK_SWATCHES = ["#FFFFFF", "#F4F3EE", "#14161A", "#E5484D", "#FF782E", "#F4C96B", "#2F6FED", "#1F9D6A"];

/** 颜色：色块 + 十六进制输入，点开是碰撞避让的 Radix 浮层色板。 */
export function ColorField({
  label,
  value,
  onChange,
  palette,
  onAddToPalette,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  palette: string[];
  onAddToPalette?: (c: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(value.toUpperCase());
  useEffect(() => setText(value.toUpperCase()), [value]);

  const commit = (t: string) => {
    if (HEX.test(t)) onChange(`#${t.replace("#", "").toUpperCase()}`);
    else setText(value.toUpperCase());
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div className="flex h-8 min-w-0 items-center gap-1.5 rounded-xl border border-border bg-card pl-1 pr-2 text-xs transition-colors focus-within:border-border-strong">
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`${label}：${value}，打开色板`}
            className="size-6 shrink-0 rounded-lg shadow-[inset_0_0_0_1px_rgb(128_128_128/0.4)] transition-transform hover:scale-105"
            style={{ background: value }}
          />
        </Popover.Trigger>
        <input
          aria-label={label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget.value)}
          className="w-full min-w-0 bg-transparent font-mono text-[11.5px] uppercase text-fg outline-none"
        />
      </div>
      <Popover.Portal>
        <Popover.Content
          side="left"
          align="start"
          sideOffset={10}
          collisionPadding={12}
          className="glass fade-in z-50 w-[236px] rounded-2xl p-3 text-xs outline-none"
        >
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-fg-3">
            <span>品牌色板</span>
            {onAddToPalette && !palette.some((c) => c.toUpperCase() === value.toUpperCase()) && palette.length < 16 && (
              <button
                type="button"
                onClick={() => onAddToPalette(value.toUpperCase())}
                className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10.5px] text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
                <Plus className="size-2.5" />
                收藏当前色
              </button>
            )}
          </div>
          <div className="grid grid-cols-8 gap-1.5">
            {palette.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`使用 ${c}`}
                title={c}
                onClick={() => onChange(c)}
                className={`size-[22px] rounded-md shadow-[inset_0_0_0_1px_rgb(128_128_128/0.4)] transition-transform hover:scale-110 ${
                  c.toUpperCase() === value.toUpperCase() ? "ring-2 ring-cta-bg ring-offset-1 ring-offset-panel" : ""
                }`}
                style={{ background: c }}
              />
            ))}
          </div>

          <div className="mb-1.5 mt-3 text-[11px] text-fg-3">电商常用色</div>
          <div className="grid grid-cols-8 gap-1.5">
            {QUICK_SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`使用 ${c}`}
                title={c}
                onClick={() => onChange(c)}
                className={`size-[22px] rounded-md shadow-[inset_0_0_0_1px_rgb(128_128_128/0.4)] transition-transform hover:scale-110 ${
                  c.toUpperCase() === value.toUpperCase() ? "ring-2 ring-cta-bg ring-offset-1 ring-offset-panel" : ""
                }`}
                style={{ background: c }}
              />
            ))}
          </div>

          <label className="mt-3 flex h-8 cursor-pointer items-center justify-between rounded-xl border border-border bg-card px-2.5 text-xs text-fg-2 transition-colors hover:border-border-strong hover:text-fg">
            <span className="flex items-center gap-2">
              <input
                type="color"
                value={value}
                onChange={(e) => onChange(e.target.value.toUpperCase())}
                className="size-4 cursor-pointer border-0 bg-transparent p-0"
              />
              自定义取色
            </span>
            <span className="font-mono text-[10.5px] text-fg-3">{value.toUpperCase()}</span>
          </label>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const FONT_META: Record<string, { tag: string; sample: string }> = {
  "noto-sans-sc": { tag: "现代无衬线 · 清晰耐看", sample: "主图卖点 Aa" },
  "noto-serif-sc": { tag: "轻奢衬线 · 杂志质感", sample: "轻奢风尚 Aa" },
  "smiley-sans": { tag: "大促斜体 · 动感吸睛", sample: "限时立减 99" },
  "zcool-qingke-huangyou": { tag: "海报粗圆 · 醒目强视觉", sample: "爆款热卖 618" },
};

/** 字体选择器：替代原生 select，展示字体风格标签与字重数。 */
export function FontSelect({
  fonts,
  value,
  onChange,
}: {
  fonts: FontFamily[];
  value: string;
  onChange: (fontId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = fonts.find((f) => f.id === value) ?? fonts[0]!;
  const currentMeta = FONT_META[current.id];

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label="字体"
          className="flex h-8.5 w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-2.5 text-left text-xs text-fg transition-colors hover:border-border-strong"
        >
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="truncate font-medium">{current.name}</span>
            {currentMeta && <span className="truncate text-[10.5px] text-fg-3">{currentMeta.tag.split(" · ")[0]}</span>}
          </span>
          <ChevronDown className={`size-3.5 shrink-0 text-fg-3 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="glass fade-in z-50 w-[var(--radix-popover-trigger-width)] min-w-[236px] rounded-2xl p-1.5 text-xs outline-none"
        >
          {fonts.map((f) => {
            const active = f.id === current.id;
            const meta = FONT_META[f.id];
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  onChange(f.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  active ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-fg">{f.name}</span>
                    <span className="rounded bg-pill px-1 py-px text-[9.5px] text-fg-3">{f.weights.length} 字重</span>
                  </div>
                  {meta && <div className="mt-0.5 truncate text-[10.5px] text-fg-3">{meta.tag}</div>}
                </div>
                {active && <Check className="size-3.5 shrink-0 text-fg" />}
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  active,
  size = 28,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      style={{ width: size, height: size }}
      className={`grid shrink-0 place-items-center rounded-lg transition-colors disabled:opacity-35 ${
        active ? "bg-pill-active text-fg shadow-xs" : "text-fg-2 hover:bg-hover hover:text-fg"
      }`}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}
