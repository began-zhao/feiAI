"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ProductView } from "@/lib/types";
import { Icon } from "../icon";
import { ProductThumb } from "../product-thumb";

export function ProductPicker({
  products,
  value,
  onChange,
}: {
  products: ProductView[];
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const selected = products.find((p) => p.id === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (products.length === 0) {
    return (
      <Link
        href="/products"
        className="flex h-16 items-center justify-center rounded-[10px] border border-dashed border-border text-xs text-fg-2 hover:text-fg"
      >
        还没有商品，去商品库添加
      </Link>
    );
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2.5 rounded-[10px] border border-border bg-card p-2 text-left transition-colors duration-150 hover:border-fg-3"
      >
        {selected && <ProductThumb product={selected} className="size-12 rounded-lg" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{selected?.name ?? "选择商品"}</span>
          <span className="block text-[11.5px] text-fg-3">
            {selected ? `${selected.sku} · ${selected.imageUrl ? "已上传商品图" : "无商品图"}` : ""}
          </span>
        </span>
        <Icon name="chevronDown" size={14} className="mr-1 text-fg-2" />
      </button>
      {open && (
        <ul
          role="listbox"
          className="absolute inset-x-0 top-[calc(100%+6px)] z-20 max-h-72 overflow-auto rounded-xl border border-border bg-card p-1 shadow-float"
        >
          {products.map((p) => (
            <li key={p.id} role="option" aria-selected={p.id === value}>
              <button
                type="button"
                onClick={() => {
                  onChange(p.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-hover ${
                  p.id === value ? "bg-selected" : ""
                }`}
              >
                <ProductThumb product={p} className="size-9 rounded-md" />
                <span className="min-w-0">
                  <span className="block truncate text-[12.5px]">{p.name}</span>
                  <span className="block text-[11px] text-fg-3">{p.sku}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
