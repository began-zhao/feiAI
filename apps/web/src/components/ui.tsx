"use client";

import { useEffect, useRef } from "react";
import { Icon } from "./icon";

export const inputCls =
  "h-[38px] w-full rounded-[10px] border border-border bg-card px-3 text-[13px] outline-none placeholder:text-fg-3 focus:border-accent";
export const btnPrimary =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-[13px] font-semibold text-accent-fg transition-opacity duration-150 hover:opacity-90 disabled:opacity-50";
export const btnSecondary =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border px-4 text-[13px] text-fg-btn transition-colors duration-150 hover:bg-hover disabled:opacity-50";
export const btnSmall =
  "inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-fg-btn transition-colors duration-150 hover:bg-hover disabled:opacity-50";

/** 受控的原生 <dialog>：自带焦点管理、Esc 关闭和背景遮罩。 */
export function Dialog({
  open,
  onClose,
  title,
  width = 480,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  width?: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // 原生 <dialog> 在代码关闭时也会触发 close 事件；只有用户主动关闭（Esc）时才通知父组件，
  // 否则父组件切换到下一个弹窗时会被这里的 onClose 覆盖掉
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={() => openRef.current && onClose()}
      aria-label={title}
      style={{ width: `min(${width}px, calc(100vw - 32px))` }}
      className="m-auto rounded-2xl border border-border bg-panel p-0 text-fg shadow-float backdrop:bg-black/50"
    >
      {open && (
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-center">
            <h2 className="flex-1 text-[15px] font-semibold">{title}</h2>
            <button type="button" onClick={onClose} aria-label="关闭" className="grid size-8 place-items-center rounded-lg text-fg-2 hover:bg-hover">
              <Icon name="close" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
      {children}
    </p>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block text-xs font-medium text-fg-2">
      {label}
      {hint && <span className="font-normal text-fg-3"> {hint}</span>}
      <div className="mt-1.5">{children}</div>
    </label>
  );
}
