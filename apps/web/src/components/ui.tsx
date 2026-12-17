"use client";

import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

export const inputCls =
  "h-9 w-full rounded-xl border border-border-strong bg-card px-3 text-[13px] text-fg outline-none transition-colors placeholder:text-fg-3 focus:border-fg";
export const btnPrimary =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-cta-bg px-4 text-[13px] font-semibold text-cta-fg transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45";
export const btnSecondary =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border-strong px-4 text-[13px] font-medium text-fg-btn transition-colors duration-150 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45";
export const btnSmall =
  "inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-fg-btn transition-colors duration-150 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45";

/** 基于 Radix Dialog 的统一受控弹窗：自适应深浅色遮罩、Esc/点击外部关闭、85dvh 防裁切滚动。 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  width = 480,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  width?: number;
  children: React.ReactNode;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          className="fade-in fixed inset-0 z-50 backdrop-blur-md"
          style={{ background: "var(--backdrop)" }}
        />
        <RadixDialog.Content
          style={{ width: `min(${width}px, calc(100vw - 32px))` }}
          className="fade-in fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl border border-border-strong bg-panel text-fg shadow-float outline-none"
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <RadixDialog.Title className="text-[15px] font-semibold tracking-tight">{title}</RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="mt-0.5 text-xs text-fg-3">{description}</RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close
              aria-label="关闭"
              className="grid size-7 shrink-0 place-items-center rounded-lg text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              <X className="size-4" strokeWidth={1.75} />
            </RadixDialog.Close>
          </div>
          <div className="thin-scroll flex-1 overflow-y-auto p-5">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** 统一危险/重要操作确认弹窗，替代原生 window.confirm()。 */
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "确认",
  danger = true,
  busy = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title} width={400}>
      <div className="space-y-5">
        <p className="text-[13px] leading-relaxed text-fg-2">{description}</p>
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={btnSecondary}>
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={
              danger
                ? "inline-flex h-9 items-center justify-center rounded-xl bg-danger px-4 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                : btnPrimary
            }
          >
            {busy ? "处理中…" : confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

/** 统一右侧滑出抽屉（用于商品详情、渠道配置、成员档案等）。 */
export function SlideDrawer({
  open,
  onClose,
  title,
  subtitle,
  width = 440,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  width?: number;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          className="fade-in fixed inset-0 z-40 backdrop-blur-xs"
          style={{ background: "var(--backdrop)" }}
        />
        <RadixDialog.Content
          style={{ width: `min(${width}px, 100vw)` }}
          className="fade-in fixed inset-y-0 right-0 z-50 flex flex-col border-l border-border-strong bg-panel text-fg shadow-float outline-none"
        >
          <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-5">
            <div className="min-w-0">
              <RadixDialog.Title className="truncate text-sm font-semibold">{title}</RadixDialog.Title>
              {subtitle && (
                <RadixDialog.Description className="truncate text-[11.5px] text-fg-3">{subtitle}</RadixDialog.Description>
              )}
            </div>
            <RadixDialog.Close
              aria-label="关闭"
              className="grid size-8 shrink-0 place-items-center rounded-xl text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              <X className="size-4" strokeWidth={1.75} />
            </RadixDialog.Close>
          </div>
          <div className="thin-scroll flex-1 overflow-y-auto p-5">{children}</div>
          {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-sidebar px-5 py-3.5">{footer}</div>}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-xl border border-danger-line bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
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
