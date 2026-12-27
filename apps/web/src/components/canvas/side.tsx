"use client";
import { useState, type ReactNode } from "react";
import { X } from "lucide-react";

export function Side({ name, children, expanded, close }: { name: string; children: ReactNode; expanded: boolean; close: () => void }) {
  const left = name === "目录";
  const initial = left ? 286 : 338;
  const key = "feiai.panel." + name;
  const [width, setWidth] = useState(() => {
    try {
      return Number(localStorage.getItem(key)) || initial;
    } catch {
      return initial;
    }
  });
  function resize(value: number) {
    const next = Math.round(Math.max(260, Math.min(720, window.innerWidth - 380, value)));
    setWidth(next);
    localStorage.setItem(key, String(next));
  }
  return (
    <aside
      className={"cv-side fade-in " + (left ? "cv-left" : "cv-right") + (expanded ? " cv-wide" : "")}
      aria-label={left ? "节点目录" : name}
      style={{ width: expanded ? "100%" : width }}
    >
      {!expanded && (
        <div
          className="cv-resize"
          role="separator"
          aria-label={"调整" + name + "宽度"}
          aria-valuenow={width}
          aria-orientation="vertical"
          tabIndex={0}
          onDoubleClick={() => resize(initial)}
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const rect = e.currentTarget.parentElement!.getBoundingClientRect();
            resize(left ? e.clientX - rect.left : rect.right - e.clientX);
          }}
          onKeyDown={(e) => {
            if (e.key === "Home") resize(initial);
            if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              resize(width + ((e.key === "ArrowRight") === left ? 16 : -16));
            }
          }}
        />
      )}
      {name !== "画布作品" && (
        <div className="mb-3 flex items-center justify-between text-sm font-semibold">
          {left ? "节点目录" : name}
          <button className="lib-icon" aria-label="关闭侧栏" onClick={close}>
            <X />
          </button>
        </div>
      )}
      {children}
    </aside>
  );
}
