"use client";

import { useState } from "react";
import { Icon } from "../icon";

export function useCopy(): [string | null, (key: string, text: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  function copy(key: string, text: string) {
    navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopied(key);
        setTimeout(() => setCopied((k) => (k === key ? null : k)), 1500);
      })
      .catch(() => setCopied(null));
  }
  return [copied, copy];
}

export function CopyButton({ text, label = "复制", className = "" }: { text: string; label?: string; className?: string }) {
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      onClick={() => copy("x", text)}
      aria-label={copied ? "已复制" : label}
      title={copied ? "已复制" : label}
      className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg ${className}`}
    >
      <Icon name={copied ? "check" : "copy"} size={13} />
      {copied ? "已复制" : label}
    </button>
  );
}

/** 代码块：等宽、可横向滚动，右上角复制。 */
export function CodeBlock({ code, label, className = "" }: { code: string; label?: string; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-xl border border-line bg-canvas ${className}`}>
      <div className="flex h-8 items-center border-b border-line pr-1 pl-3">
        <span className="flex-1 truncate text-[11.5px] text-fg-3">{label}</span>
        <CopyButton text={code} />
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-[1.65] text-fg">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** 行内代码 */
export function C({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-chip px-1 py-px font-mono text-[0.92em]">{children}</code>;
}
