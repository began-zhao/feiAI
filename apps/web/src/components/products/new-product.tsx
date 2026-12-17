"use client";

import { Plus, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "../toast";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, inputCls } from "../ui";

export function NewProductButton({ cutoutEnabled = false }: { cutoutEnabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  function close() {
    setOpen(false);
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
      toast.success("已新建商品档案");
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity duration-150 hover:opacity-90"
      >
        <Plus className="size-3.5" strokeWidth={2.2} />
        新建商品
      </button>

      <Dialog open={open} onClose={close} title="新建商品档案" description="创建后可在创作首页、画布与批量生产中直接选用" width={480}>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <label className="flex cursor-pointer items-center gap-3.5 rounded-2xl border border-dashed border-border-strong p-3 transition-colors hover:border-fg-3">
            <span className="studio-stage relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-line text-fg-2">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- 本地预览
                <img src={preview} alt="" className="absolute inset-0 size-full object-contain p-1.5" />
              ) : (
                <Upload className="size-4" strokeWidth={1.75} />
              )}
            </span>
            <span className="text-xs leading-relaxed text-fg-2">
              <span className="block text-[13px] font-medium text-fg">上传商品主图</span>
              PNG / JPG / WebP，10MB 以内。{cutoutEnabled ? "保存后后台自动抠出透明底图" : "透明底图效果最佳"}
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
            <Field label="SKU 编号">
              <input name="sku" required maxLength={64} pattern="[A-Za-z0-9_\-]+" placeholder="SKU-1023" className={inputCls} />
            </Field>
            <Field label="所属类目">
              <input name="category" maxLength={50} placeholder="杯壶 / 护肤" className={inputCls} />
            </Field>
          </div>

          <Field label="商品名称">
            <input name="name" required maxLength={100} placeholder="极光保温随行杯 480ml" className={inputCls} />
          </Field>

          <Field label="核心卖点" hint="逗号分隔，自动注入 AI 提示词与排版文案">
            <input name="sellingPoints" placeholder="12 小时保温，316 不锈钢，一键开盖" className={inputCls} />
          </Field>

          <ErrorNote>{error}</ErrorNote>

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} className={btnSecondary}>
              取消
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? "保存中…" : "创建商品"}
            </button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
