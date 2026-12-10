"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../icon";

const inputCls =
  "h-[38px] w-full rounded-[10px] border border-border bg-card px-3 text-[13px] outline-none placeholder:text-fg-3 focus:border-accent";

export function NewProductButton({ cutoutEnabled = false }: { cutoutEnabled?: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function close() {
    dialog.current?.close();
    setError(null);
    setPreview(null);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const form = e.currentTarget;
    try {
      const res = await fetch("/api/products", { method: "POST", body: new FormData(form) });
      if (!res.ok) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "保存失败");
        return;
      }
      form.reset();
      close();
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-fg transition-opacity duration-150 hover:opacity-90"
      >
        <Icon name="plus" size={14} strokeWidth={2.2} />
        新建商品
      </button>

      <dialog
        ref={dialog}
        onClose={close}
        aria-labelledby="new-product-title"
        className="m-auto w-[min(480px,calc(100vw-32px))] rounded-2xl border border-border bg-panel p-0 text-fg shadow-float backdrop:bg-black/50"
      >
        <form onSubmit={submit} className="flex flex-col gap-4 p-5">
          <div className="flex items-center">
            <h2 id="new-product-title" className="flex-1 text-[15px] font-semibold">
              新建商品
            </h2>
            <button type="button" onClick={close} aria-label="关闭" className="grid size-8 place-items-center rounded-lg text-fg-2 hover:bg-hover">
              <Icon name="close" />
            </button>
          </div>

          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border p-3 hover:border-fg-3">
            <span className="checker relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg text-fg-2">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- 本地预览
                <img src={preview} alt="" className="absolute inset-0 size-full object-contain" />
              ) : (
                <Icon name="upload" size={18} />
              )}
            </span>
            <span className="text-xs leading-relaxed text-fg-2">
              <span className="block text-[13px] text-fg">商品图</span>
              PNG / JPG / WebP，10MB 以内。{cutoutEnabled ? "保存后会自动抠出透明图" : "透明底图效果最好"}
            </span>
            <input
              type="file"
              name="image"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                setPreview(f ? URL.createObjectURL(f) : null);
              }}
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-fg-2">
              SKU
              <input name="sku" required maxLength={64} pattern="[A-Za-z0-9_\-]+" placeholder="SKU-1023" className={`${inputCls} mt-1.5`} />
            </label>
            <label className="text-xs font-medium text-fg-2">
              类目
              <input name="category" maxLength={50} placeholder="杯壶" className={`${inputCls} mt-1.5`} />
            </label>
          </div>
          <label className="text-xs font-medium text-fg-2">
            商品名称
            <input name="name" required maxLength={100} placeholder="真空保温杯 500ml" className={`${inputCls} mt-1.5`} />
          </label>
          <label className="text-xs font-medium text-fg-2">
            卖点 <span className="font-normal text-fg-3">用逗号分隔，会用在提示词和文案里</span>
            <input name="sellingPoints" placeholder="12 小时保温，316 不锈钢，一键开盖" className={`${inputCls} mt-1.5`} />
          </label>

          {error && (
            <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} className="h-9 rounded-lg border border-border px-4 text-[13px] text-fg-btn hover:bg-hover">
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 rounded-lg bg-accent px-4 text-[13px] font-semibold text-accent-fg hover:opacity-90 disabled:opacity-50"
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
