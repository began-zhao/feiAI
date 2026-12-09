"use client";

import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../icon";

export const fieldCls =
  "h-8 w-full min-w-0 rounded-lg border border-border bg-card px-2 text-xs text-fg outline-none transition-colors placeholder:text-fg-3 focus:border-accent disabled:opacity-50";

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
      className={`flex h-8 min-w-0 items-center rounded-lg border bg-card text-xs transition-colors ${
        focused ? "border-accent" : "border-border"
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
    <div role="radiogroup" aria-label={label} className="flex h-8 min-w-0 gap-0.5 rounded-lg border border-border bg-card p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.icon ? o.label : undefined}
          title={o.icon ? o.label : undefined}
          onClick={() => onChange(o.value)}
          className={`flex min-w-0 flex-1 items-center justify-center rounded-md px-1.5 text-xs transition-colors ${
            value === o.value ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"
          }`}
        >
          {o.icon ? <Icon name={o.icon} size={14} /> : <span className="truncate">{o.label}</span>}
        </button>
      ))}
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
      className={`relative h-[18px] w-[30px] shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-chip"}`}
    >
      <span
        className={`absolute top-0.5 size-3.5 rounded-full bg-white shadow transition-[left] duration-150 ${checked ? "left-[14px]" : "left-0.5"}`}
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

/** 颜色：色块 + 十六进制输入，点开有取色器和品牌色板。 */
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
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => setText(value.toUpperCase()), [value]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  const commit = (t: string) => {
    if (HEX.test(t)) onChange(`#${t.replace("#", "").toUpperCase()}`);
    else setText(value.toUpperCase());
  };

  return (
    <div ref={box} className="relative min-w-0">
      <div className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg border border-border bg-card pl-1 pr-2 text-xs focus-within:border-accent">
        <button
          type="button"
          aria-label={`${label}：${value}，打开色板`}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="size-6 shrink-0 rounded-md shadow-[inset_0_0_0_1px_rgb(128_128_128/0.4)]"
          style={{ background: value }}
        />
        <input
          aria-label={label}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget.value)}
          className="w-full min-w-0 bg-transparent font-mono text-[11.5px] uppercase text-fg outline-none"
        />
      </div>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-[224px] rounded-xl border border-border bg-panel p-3 shadow-float">
          <div className="mb-2 text-[11px] text-fg-3">品牌色板</div>
          <div className="grid grid-cols-8 gap-1.5">
            {palette.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`使用 ${c}`}
                title={c}
                onClick={() => onChange(c)}
                className={`size-[22px] rounded-md shadow-[inset_0_0_0_1px_rgb(128_128_128/0.4)] ${c.toUpperCase() === value.toUpperCase() ? "ring-2 ring-accent ring-offset-1 ring-offset-panel" : ""}`}
                style={{ background: c }}
              />
            ))}
            {onAddToPalette && !palette.some((c) => c.toUpperCase() === value.toUpperCase()) && palette.length < 16 && (
              <button
                type="button"
                aria-label="把当前颜色加入色板"
                title="加入色板"
                onClick={() => onAddToPalette(value.toUpperCase())}
                className="grid size-[22px] place-items-center rounded-md border border-dashed border-border text-fg-3 hover:text-fg"
              >
                <Icon name="plus" size={12} />
              </button>
            )}
          </div>
          <label className="mt-3 flex h-8 items-center gap-2 rounded-lg border border-border px-2 text-xs text-fg-2">
            <input
              type="color"
              value={value}
              onChange={(e) => onChange(e.target.value.toUpperCase())}
              className="size-5 cursor-pointer border-0 bg-transparent p-0"
            />
            自定义颜色
          </label>
        </div>
      )}
    </div>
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
      className={`grid shrink-0 place-items-center rounded-md transition-colors disabled:opacity-35 ${
        active ? "bg-selected text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
      }`}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}
