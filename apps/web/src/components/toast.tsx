"use client";

import { AlertCircle, Check } from "lucide-react";
import { useEffect, useState } from "react";

type ToastTone = "default" | "success" | "error";
interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

type Listener = (item: ToastItem) => void;
const listeners = new Set<Listener>();
let seq = 0;

function emit(message: string, tone: ToastTone = "default") {
  const item: ToastItem = { id: ++seq, message, tone };
  listeners.forEach((fn) => fn(item));
}

export const toast = Object.assign((message: string) => emit(message, "default"), {
  success: (message: string) => emit(message, "success"),
  error: (message: string) => emit(message, "error"),
});

export function Toaster() {
  const [item, setItem] = useState<ToastItem | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onToast: Listener = (next) => {
      setItem(next);
      clearTimeout(timer);
      timer = setTimeout(() => setItem((cur) => (cur?.id === next.id ? null : cur)), 2800);
    };
    listeners.add(onToast);
    return () => {
      listeners.delete(onToast);
      clearTimeout(timer);
    };
  }, []);

  if (!item) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fade-in fixed right-5 bottom-5 z-[70] flex items-center gap-2 rounded-full border border-border-strong bg-elevated/95 px-4 py-2 text-xs font-medium text-fg shadow-float backdrop-blur-xl"
    >
      {item.tone === "success" && <Check className="size-3.5 shrink-0 text-success" strokeWidth={2.2} />}
      {item.tone === "error" && <AlertCircle className="size-3.5 shrink-0 text-danger" strokeWidth={2} />}
      <span>{item.message}</span>
    </div>
  );
}
