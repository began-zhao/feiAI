"use client";

import {ProductReferences} from "./references";
import { Archive, ArrowUpRight, Layers, Play, RefreshCw, RotateCcw, Sparkles, Star, Upload, Wand2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, apiForm, fileForm } from "@/lib/client";
import type { AssetView, ProductView } from "@/lib/types";
import { toast } from "../toast";
import { ConfirmDialog, ErrorNote, Field, SlideDrawer, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

type Result = { ok: true; data: { product: ProductView } } | { ok: false; error: string };

const CUTOUT_TEXT: Record<ProductView["cutoutStatus"], string> = {
  none: "",
  pending: "排队等待自动抠图…",
  running: "正在自动抠图…",
  done: "已自动抠图，生成与排版将优先使用透明底图",
  failed: "",
  manual: "透明图为手动上传，换原图前不会被自动覆盖",
};

/** 右侧滑出商品详情抽屉（对齐 V3 原型 SKU Inspector Drawer） */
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
    <SlideDrawer
      open={!!product}
      onClose={onClose}
      title={product ? product.name : "商品档案"}
      subtitle={product ? `${product.sku}${product.category ? ` · ${product.category}` : ""}` : undefined}
      width={460}
    >
      {product && <EditorBody key={product.id} product={product} cutoutEnabled={cutoutEnabled} onClose={onClose} onChanged={onChanged} />}
    </SlideDrawer>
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
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [linkedAssets, setLinkedAssets] = useState<AssetView[] | null>(null);

  useEffect(() => {
    let alive = true;
    setLinkedAssets(null);
    api<{ items: AssetView[] }>(`/api/assets?scope=team&media=all&q=${encodeURIComponent(p.sku)}`).then((res) => {
      if (!alive) return;
      setLinkedAssets(res.ok ? res.data.items.filter((a) => a.sku === p.sku).slice(0, 6) : []);
    });
    return () => {
      alive = false;
    };
  }, [p.sku]);

  async function run(label: string, call: () => Promise<Result>, successMsg?: string, after?: (p: ProductView) => void) {
    setBusy(label);
    setError(null);
    const res = await call();
    setBusy(null);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (successMsg) toast.success(successMsg);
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
    void run(
      "save",
      () =>
        api<{ product: ProductView }>(`/api/products/${p.id}`, {
          method: "PATCH",
          body: { sku: form.sku.trim(), name: form.name.trim(), category: form.category.trim() || null, sellingPoints: points },
        }),
      "已保存商品信息",
    );
  }

  const shown = view === "cutout" && p.cutoutUrl ? p.cutoutUrl : p.originalUrl;
  const cutoutBusy = p.cutoutStatus === "pending" || p.cutoutStatus === "running";

  return (
    <div className="flex flex-col gap-5 pb-4">
      {/* 1. 柔和聚光展台商品图预览 + 透明图/原图切换 */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-0.5 rounded-full bg-pill p-0.5 text-xs" role="radiogroup" aria-label="图片视图">
            {(
              [
                ["cutout", "透明底图"],
                ["original", "商品原图"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                disabled={v === "cutout" && !p.cutoutUrl}
                onClick={() => setView(v)}
                className={`h-7 rounded-full px-3 font-medium transition-colors disabled:opacity-40 ${
                  view === v ? "bg-pill-active text-fg" : "text-fg-3 hover:text-fg"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {p.originalUrl && (
            <Link
              href={`/edit?src=product:${p.id}:${view === "cutout" && p.cutoutUrl ? "cutout" : "original"}`}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg"
            >
              <Wand2 className="size-3.5" strokeWidth={1.75} />
              <span>精修此图</span>
            </Link>
          )}
        </div>

        <div
          className={`relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-line ${
            view === "cutout" && p.cutoutUrl ? "checker" : "studio-stage"
          }`}
        >
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
            <img src={shown} alt={view === "cutout" ? "透明底图" : "商品原图"} className="size-full object-contain p-4" />
          ) : (
            <span className="absolute inset-0 grid place-items-center text-xs text-fg-3">还没有上传商品图</span>
          )}
          {cutoutBusy && (
            <span className="absolute inset-0 grid place-items-center bg-black/35 backdrop-blur-xs">
              <span className="size-7 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            </span>
          )}
        </div>

        {p.cutoutStatus === "failed" ? (
          <p className="rounded-xl border border-danger-line bg-danger-soft px-3 py-2 text-xs leading-relaxed text-danger">
            抠图失败：{p.cutoutError ?? "未知原因"}
          </p>
        ) : (
          CUTOUT_TEXT[p.cutoutStatus] && <p className="text-[11.5px] leading-relaxed text-fg-3">{CUTOUT_TEXT[p.cutoutStatus]}</p>
        )}

        <div className="flex flex-wrap gap-1.5">
          <FileButton
            label={p.originalUrl ? "替换原图" : "上传原图"}
            accept="image/png,image/jpeg,image/webp"
            disabled={!!busy}
            onFile={(f) =>
              run(
                "image",
                () => apiForm<{ product: ProductView }>(`/api/products/${p.id}/image`, fileForm("image", f), "PUT"),
                "已更新商品原图",
                () => setView("original"),
              )
            }
          />
          <FileButton
            label="上传透明图"
            accept="image/png,image/webp"
            disabled={!!busy}
            onFile={(f) =>
              run(
                "cutout",
                () => apiForm<{ product: ProductView }>(`/api/products/${p.id}/cutout`, fileForm("image", f), "PUT"),
                "已上传透明底图",
                () => setView("cutout"),
              )
            }
          />
          {cutoutEnabled && p.originalUrl && !cutoutBusy && p.cutoutStatus !== "done" && (
            <button
              type="button"
              disabled={!!busy}
              className={btnSmall}
              onClick={() =>
                run("retry", () => api<{ product: ProductView }>(`/api/products/${p.id}/cutout`, { method: "POST" }), "已提交自动抠图")
              }
            >
              <RefreshCw className="size-3" />
              {p.cutoutStatus === "manual" ? "改为自动抠图" : "重新抠图"}
            </button>
          )}
          {p.cutoutUrl && (
            <button
              type="button"
              disabled={!!busy}
              className={btnSmall}
              onClick={() =>
                run(
                  "clear",
                  () => api<{ product: ProductView }>(`/api/products/${p.id}/cutout`, { method: "DELETE" }),
                  "已切换为使用原图",
                  () => setView("original"),
                )
              }
            >
              改用原图
            </button>
          )}
        </div>
      </div>

      {/* 2. 快捷直达创作入口（携带当前 SKU 直达批量或创作首页） */}
      {!p.archived && (
        <div className="grid grid-cols-2 gap-2">
          <Link
            href={`/batch/new?productId=${p.id}`}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border-strong bg-pill text-xs font-medium text-fg transition-colors hover:bg-hover"
          >
            <Layers className="size-3.5 text-fg-2" strokeWidth={1.8} />
            <span>加入批量矩阵</span>
          </Link>
          <Link
            href={`/studio?productId=${p.id}`}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-cta-bg text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
          >
            <Sparkles className="size-3.5" strokeWidth={2} />
            <span>去创作出图</span>
          </Link>
        </div>
      )}

      {/* 3. 商品档案表单 */}
      <form onSubmit={save} className="space-y-3.5 border-t border-line pt-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="SKU">
            <input
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              required
              maxLength={64}
              pattern="[A-Za-z0-9_\-]+"
              className={inputCls}
            />
          </Field>
          <Field label="类目">
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} maxLength={50} className={inputCls} />
          </Field>
        </div>

        <Field label="商品名称">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required maxLength={100} className={inputCls} />
        </Field>

        <Field label="核心卖点" hint="逗号或换行分隔，最多 8 条">
          <textarea
            value={form.points}
            onChange={(e) => setForm({ ...form, points: e.target.value })}
            rows={3}
            className={`${inputCls} h-auto resize-y py-2 leading-relaxed`}
          />
        </Field>

        {points.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {points.map((pt, i) => (
              <span
                key={i}
                className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                  i >= 8 || pt.length > 30 ? "bg-danger-soft text-danger" : "bg-pill text-fg-2"
                }`}
              >
                {pt}
              </span>
            ))}
          </div>
        )}

        <ErrorNote>{error}</ErrorNote>

        <div className="flex items-center gap-2 border-t border-line pt-4">
          {p.archived ? (
            <button
              type="button"
              disabled={!!busy}
              onClick={() =>
                void run(
                  "archive",
                  () => api<{ product: ProductView }>(`/api/products/${p.id}`, { method: "PATCH", body: { archived: false } }),
                  "已恢复商品",
                )
              }
              className={btnSecondary}
            >
              <RotateCcw className="size-3.5" />
              恢复商品
            </button>
          ) : (
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setConfirmArchive(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-danger-line px-3 text-xs font-medium text-danger transition-colors hover:bg-danger-soft disabled:opacity-45"
            >
              <Archive className="size-3.5" />
              归档
            </button>
          )}
          <span className="flex-1" />
          <button type="submit" disabled={!dirty || !!busy} className={btnPrimary}>
            {busy === "save" ? "保存中…" : "保存更改"}
          </button>
        </div>
      </form>

      {!p.archived&&<ProductReferences key={p.id} product={p}/>}
      {/* 4. 该商品已生成成片（打通商品库 ↔ 资产中心双向闭环） */}
      <section className="space-y-2.5 border-t border-line pt-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-fg-2">
            该商品已生成成片{linkedAssets ? ` (${linkedAssets.length}${linkedAssets.length === 6 ? "+" : ""})` : ""}
          </span>
          <Link
            href={`/assets?scope=team&q=${encodeURIComponent(p.sku)}`}
            onClick={onClose}
            className="inline-flex items-center gap-0.5 text-[11.5px] text-fg-3 transition-colors hover:text-fg"
          >
            <span>去资产中心查看</span>
            <ArrowUpRight className="size-3" />
          </Link>
        </div>
        {linkedAssets === null ? (
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton aspect-square rounded-xl" />
            ))}
          </div>
        ) : linkedAssets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border py-5 text-center text-[11.5px] text-fg-3">
            暂无关联成片，点上方「去创作出图」立即生成
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {linkedAssets.map((a) => (
              <Link
                key={a.id}
                href={`/assets?scope=team&q=${encodeURIComponent(p.sku)}`}
                onClick={onClose}
                className="group relative aspect-square overflow-hidden rounded-xl bg-surface ring-1 ring-border/75 transition-all hover:ring-border-strong"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files */}
                <img
                  src={a.posterUrl ?? a.url}
                  alt=""
                  loading="lazy"
                  className="size-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
                {a.type === "video" && (
                  <span className="absolute inset-0 grid place-items-center bg-black/20">
                    <span className="grid size-6 place-items-center rounded-full bg-black/55 text-white backdrop-blur-xs">
                      <Play className="size-3 fill-current" />
                    </span>
                  </span>
                )}
                {a.picked && (
                  <span className="absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-black/52 text-[#f4c96b] backdrop-blur-md">
                    <Star className="size-2.5 fill-current" />
                  </span>
                )}
              </Link>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmArchive}
        onClose={() => setConfirmArchive(false)}
        onConfirm={async () => {
          setConfirmArchive(false);
          await run(
            "archive",
            () => api<{ product: ProductView }>(`/api/products/${p.id}`, { method: "PATCH", body: { archived: true } }),
            "已归档该商品",
            () => onClose(),
          );
        }}
        title={`归档「${p.name}」？`}
        description="归档后不再出现在工作台、批量和画布的商品选择列表里，已有的任务和排版不受影响，可随时在「已归档」中恢复。"
        confirmLabel="确认归档"
      />
    </div>
  );
}

function FileButton({ label, accept, disabled, onFile }: { label: string; accept: string; disabled: boolean; onFile: (f: File) => void }) {
  return (
    <label className={`${btnSmall} ${disabled ? "pointer-events-none opacity-45" : "cursor-pointer"}`}>
      <Upload className="size-3" />
      {label}
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
    </label>
  );
}
