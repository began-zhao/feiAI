"use client";

import Link from "next/link";
import { useState } from "react";
import { api, apiForm, fileForm } from "@/lib/client";
import type { ProductView } from "@/lib/types";
import { Icon } from "../icon";
import { Dialog, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

type Result = { ok: true; data: { product: ProductView } } | { ok: false; error: string };

const CUTOUT_TEXT: Record<ProductView["cutoutStatus"], string> = {
  none: "",
  pending: "排队等待自动抠图…",
  running: "正在自动抠图…",
  done: "已自动抠图，生成和排版优先用透明图",
  failed: "",
  manual: "透明图是手动上传的，换原图前不会被自动抠图覆盖",
};

/** 编辑商品：信息、原图、透明图、归档。product 为 null 时关闭。 */
export function ProductEditor({
  product,
  cutoutEnabled,
  onClose,
  onChanged,
}: {
  product: ProductView | null;
  cutoutEnabled: boolean;
  onClose: () => void;
  onChanged: (p: ProductView) => void;
}) {
  return (
    <Dialog open={!!product} onClose={onClose} title={product ? `编辑商品 · ${product.sku}` : "编辑商品"} width={780}>
      {product && <EditorBody key={product.id} product={product} cutoutEnabled={cutoutEnabled} onClose={onClose} onChanged={onChanged} />}
    </Dialog>
  );
}

function EditorBody({
  product: p,
  cutoutEnabled,
  onClose,
  onChanged,
}: {
  product: ProductView;
  cutoutEnabled: boolean;
  onClose: () => void;
  onChanged: (p: ProductView) => void;
}) {
  const initial = { sku: p.sku, name: p.name, category: p.category ?? "", points: p.sellingPoints.join("，") };
  const [form, setForm] = useState(initial);
  const [view, setView] = useState<"cutout" | "original">(p.cutoutUrl ? "cutout" : "original");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, call: () => Promise<Result>, after?: (p: ProductView) => void) {
    setBusy(label);
    setError(null);
    const res = await call();
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChanged(res.data.product);
    after?.(res.data.product);
  }

  const points = form.points
    .split(/[,，、;；\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const dirty =
    form.sku.trim() !== initial.sku ||
    form.name.trim() !== initial.name ||
    form.category.trim() !== initial.category ||
    points.join("\u0000") !== p.sellingPoints.join("\u0000");

  function save(e: React.FormEvent) {
    e.preventDefault();
    void run("save", () =>
      api<{ product: ProductView }>(`/api/products/${p.id}`, {
        method: "PATCH",
        body: { sku: form.sku.trim(), name: form.name.trim(), category: form.category.trim() || null, sellingPoints: points },
      }),
    );
  }

  const shown = view === "cutout" && p.cutoutUrl ? p.cutoutUrl : p.originalUrl;
  const cutoutBusy = p.cutoutStatus === "pending" || p.cutoutStatus === "running";

  return (
    <div className="grid gap-5 md:grid-cols-[300px_1fr]">
      {/* 图片 */}
      <div className="flex flex-col gap-2.5">
        <div className="grid grid-cols-2 gap-1 rounded-[10px] border border-border bg-card p-[3px]" role="radiogroup" aria-label="预览">
          {(
            [
              ["cutout", "透明图"],
              ["original", "原图"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={view === v}
              disabled={v === "cutout" && !p.cutoutUrl}
              onClick={() => setView(v)}
              className={`h-[28px] rounded-[7px] text-xs transition-colors disabled:opacity-40 ${view === v ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="checker relative aspect-square overflow-hidden rounded-xl border border-line">
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
            <img src={shown} alt={view === "cutout" ? "透明图" : "原图"} className="absolute inset-0 size-full object-contain" />
          ) : (
            <span className="absolute inset-0 grid place-items-center text-xs text-fg-3">还没有商品图</span>
          )}
          {cutoutBusy && (
            <span className="absolute inset-0 grid place-items-center bg-black/25">
              <span className="size-7 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            </span>
          )}
        </div>
        {p.cutoutStatus === "failed" ? (
          <p className="rounded-lg border border-danger-line bg-danger-soft px-2.5 py-2 text-[11.5px] leading-relaxed text-danger">
            抠图失败：{p.cutoutError ?? "未知原因"}
          </p>
        ) : (
          CUTOUT_TEXT[p.cutoutStatus] && <p className="text-[11.5px] leading-relaxed text-fg-3">{CUTOUT_TEXT[p.cutoutStatus]}</p>
        )}
        <div className="flex flex-wrap gap-1.5">
          <FileButton
            label={p.originalUrl ? "换原图" : "上传原图"}
            accept="image/png,image/jpeg,image/webp"
            disabled={!!busy}
            onFile={(f) =>
              run("image", () => apiForm<{ product: ProductView }>(`/api/products/${p.id}/image`, fileForm("image", f), "PUT"), () => setView("original"))
            }
          />
          <FileButton
            label="上传透明图"
            accept="image/png,image/webp"
            disabled={!!busy}
            onFile={(f) =>
              run("cutout", () => apiForm<{ product: ProductView }>(`/api/products/${p.id}/cutout`, fileForm("image", f), "PUT"), () => setView("cutout"))
            }
          />
          {cutoutEnabled && p.originalUrl && !cutoutBusy && p.cutoutStatus !== "done" && (
            <button
              type="button"
              disabled={!!busy}
              className={btnSmall}
              onClick={() => run("retry", () => api<{ product: ProductView }>(`/api/products/${p.id}/cutout`, { method: "POST" }))}
            >
              <Icon name="refresh" size={12} />
              {p.cutoutStatus === "manual" ? "改为自动抠图" : "重新抠图"}
            </button>
          )}
          {p.originalUrl && (
            <Link href={`/edit?src=product:${p.id}:${view === "cutout" && p.cutoutUrl ? "cutout" : "original"}`} className={btnSmall}>
              <Icon name="wand" size={12} />
              编辑图片
            </Link>
          )}
          {p.cutoutUrl && (
            <button
              type="button"
              disabled={!!busy}
              className={btnSmall}
              onClick={() => run("clear", () => api<{ product: ProductView }>(`/api/products/${p.id}/cutout`, { method: "DELETE" }), () => setView("original"))}
            >
              改用原图
            </button>
          )}
        </div>
        {!cutoutEnabled && <p className="text-[11px] text-fg-3">自动抠图未开启，可以手动上传透明图</p>}
      </div>

      {/* 信息 */}
      <form onSubmit={save} className="flex min-w-0 flex-col gap-3.5">
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-medium text-fg-2">
            SKU
            <input
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              required
              maxLength={64}
              pattern="[A-Za-z0-9_\-]+"
              className={`${inputCls} mt-1.5`}
            />
          </label>
          <label className="text-xs font-medium text-fg-2">
            类目
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} maxLength={50} className={`${inputCls} mt-1.5`} />
          </label>
        </div>
        <label className="text-xs font-medium text-fg-2">
          商品名称
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={100} className={`${inputCls} mt-1.5`} />
        </label>
        <label className="text-xs font-medium text-fg-2">
          卖点 <span className="font-normal text-fg-3">逗号、顿号或换行分隔，最多 8 条，每条 30 字以内</span>
          <textarea
            value={form.points}
            onChange={(e) => setForm({ ...form, points: e.target.value })}
            rows={4}
            className={`${inputCls} mt-1.5 h-auto resize-y py-2 leading-relaxed`}
          />
        </label>
        {points.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {points.map((pt, i) => (
              <span key={i} className={`rounded-md px-2 py-0.5 text-[11.5px] ${i >= 8 || pt.length > 30 ? "bg-danger-soft text-danger" : "bg-chip text-fg-2"}`}>
                {pt}
              </span>
            ))}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
          <button
            type="button"
            disabled={!!busy}
            onClick={() =>
              run("archive", () => api<{ product: ProductView }>(`/api/products/${p.id}`, { method: "PATCH", body: { archived: !p.archived } }), (np) => {
                if (np.archived) onClose();
              })
            }
            className={`${btnSecondary} ${p.archived ? "" : "text-danger"}`}
            title={p.archived ? undefined : "归档后不再出现在工作台、批量和画布的商品列表里，已有的任务和排版不受影响，可以随时恢复"}
          >
            {p.archived ? "恢复商品" : "归档"}
          </button>
          <span className="flex-1" />
          <button type="button" onClick={onClose} className={btnSecondary}>
            关闭
          </button>
          <button type="submit" disabled={!dirty || !!busy} className={btnPrimary}>
            {busy === "save" ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </div>
  );
}

function FileButton({ label, accept, disabled, onFile }: { label: string; accept: string; disabled: boolean; onFile: (f: File) => void }) {
  return (
    <label className={`${btnSmall} cursor-pointer ${disabled ? "pointer-events-none opacity-50" : ""}`}>
      <Icon name="upload" size={12} />
      {label}
      <input
        type="file"
        accept={accept}
        className="sr-only"
        disabled={disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
    </label>
  );
}
