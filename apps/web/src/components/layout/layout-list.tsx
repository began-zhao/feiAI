"use client";

import { Copy, Frame, Plus, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/client";
import type { LayoutSummaryView } from "@/lib/types";
import { toast } from "../toast";
import { ConfirmDialog, Dialog, ErrorNote, Field, btnPrimary, btnSecondary, inputCls } from "../ui";
import { SIZE_PRESETS, STARTER_LAYOUTS, type StarterLayoutPreset } from "./presets";

type RatioFilter = "all" | "1:1" | "3:4" | "9:16" | "16:9";

const RATIO_FILTERS: { id: RatioFilter; label: string }[] = [
  { id: "all", label: "全部比例" },
  { id: "1:1", label: "1:1 方图" },
  { id: "3:4", label: "3:4 竖图" },
  { id: "9:16", label: "9:16 全屏" },
  { id: "16:9", label: "16:9 横图" },
];

function layoutRatioBucket(w: number, h: number): RatioFilter {
  const r = w / h;
  if (Math.abs(r - 1) < 0.08) return "1:1";
  if (r > 1.2) return "16:9";
  if (r < 0.65) return "9:16";
  return "3:4";
}

/** 模板排版 · 主图排版列表（与「风格模板」共享统一双行无边框顶栏） */
export function LayoutList({ layouts }: { layouts: LayoutSummaryView[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [ratioFilter, setRatioFilter] = useState<RatioFilter>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<LayoutSummaryView | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return layouts.filter((l) => {
      if (ratioFilter !== "all" && layoutRatioBucket(l.width, l.height) !== ratioFilter) return false;
      if (q && !`${l.name} ${l.author}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [layouts, ratioFilter, query]);

  async function duplicate(l: LayoutSummaryView) {
    setBusy(l.id);
    const res = await api<{ id: string }>(`/api/layouts/${l.id}/duplicate`, { method: "POST" });
    if (!res.ok) {
      setBusy(null);
      return setError(res.error);
    }
    toast.success(`已复制排版「${l.name}」`);
    router.push(`/layouts/${res.data.id}`);
  }

  async function confirmRemove() {
    if (!deleting) return;
    const target = deleting;
    setBusy(target.id);
    const res = await api(`/api/layouts/${target.id}`, { method: "DELETE" });
    setBusy(null);
    setDeleting(null);
    if (!res.ok) return setError(res.error);
    toast.success(`已删除排版「${target.name}」`);
    router.refresh();
  }

  return (
    <main className="flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      <header className="sticky top-0 z-20 bg-bg/92 px-6 pt-5 pb-3 backdrop-blur-md md:px-10">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-3">
          <div className="no-scrollbar flex items-center gap-6 overflow-x-auto whitespace-nowrap">
            <Link href="/layouts" className="relative pb-1 text-sm font-semibold text-fg">
              主图排版
              <span className="ml-1.5 text-xs font-normal text-fg-3 tabular-nums">{layouts.length}</span>
              <span className="absolute inset-x-0 -bottom-[13px] h-[2px] rounded-full bg-fg" />
            </Link>
            <Link href="/templates" className="pb-1 text-sm font-medium text-fg-3 transition-colors hover:text-fg-2">
              风格模板
            </Link>
          </div>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
          >
            <Plus className="size-3.5" strokeWidth={2.2} />
            新建排版
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1">
            {layouts.length > 0 ? (
              RATIO_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRatioFilter(f.id)}
                  className={`h-7 rounded-full px-3 font-medium transition-colors ${
                    ratioFilter === f.id ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg"
                  }`}
                >
                  {f.label}
                </button>
              ))
            ) : (
              <span className="text-fg-3">导出与批量打包时叠加在成片上的响应式版式，自动填充 SKU 标题与卖点。</span>
            )}
          </div>

          {layouts.length > 0 && (
            <div className="flex items-center gap-3">
              <span className="hidden text-fg-3 xl:inline">导出与批量打包时自动绑定 SKU 文案并自适应重排</span>
              <label className="relative block w-52 max-sm:w-full">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3" strokeWidth={1.75} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  type="search"
                  placeholder="搜索排版名称…"
                  aria-label="搜索排版"
                  className="h-7.5 w-full rounded-full border border-border bg-pill pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 focus:border-border-strong"
                />
              </label>
            </div>
          )}
        </div>
      </header>

      <div className="flex-1 px-6 pt-3 md:px-10">
        {error && (
          <div className="mb-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}

        {layouts.length === 0 ? (
          <div className="grid place-items-center gap-3 rounded-3xl border border-dashed border-border-strong py-24 text-center">
            <div className="grid size-12 place-items-center rounded-2xl bg-pill text-fg-3">
              <Frame className="size-5" strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-medium text-fg">还没有主图排版模板</div>
              <p className="text-xs text-fg-3">内置极简卖点、大促价签、种草封面等起手版式，新建后自动绑定商品变量。</p>
            </div>
            <button type="button" onClick={() => setCreating(true)} className={`${btnPrimary} mt-2`}>
              <Plus className="size-3.5" strokeWidth={2.2} />
              新建排版
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="grid place-items-center gap-2 rounded-3xl border border-dashed border-border py-20 text-center text-xs text-fg-3">
            <span>当前筛选下没有匹配的排版</span>
            <button
              type="button"
              onClick={() => {
                setRatioFilter("all");
                setQuery("");
              }}
              className="font-medium text-fg underline-offset-2 hover:underline"
            >
              查看全部排版
            </button>
          </div>
        ) : (
          <ul className="grid grid-cols-2 items-start gap-x-4 gap-y-7 sm:flex sm:flex-wrap">
            {visible.map((l) => (
              <li
                key={l.id}
                className="group relative min-w-0 sm:min-w-36"
                style={{
                  flexGrow: l.width / l.height,
                  flexBasis: 212 * l.width / l.height,
                  maxWidth: `min(100%, max(144px, ${300 * l.width / l.height}px))`,
                }}
              >
                <Link href={`/layouts/${l.id}`} className="block rounded-2xl focus-visible:outline-offset-4">
                  <div className="relative overflow-hidden rounded-2xl bg-surface after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-line after:ring-inset">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={l.thumbUrl}
                      alt={`${l.name} 缩略图`}
                      loading="lazy"
                      width={l.width}
                      height={l.height}
                      className="block h-auto max-h-[300px] w-full object-contain"
                    />
                  </div>
                  <div className="mt-3 truncate px-0.5 text-[13px] font-semibold text-fg" title={l.name}>{l.name}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-[11.5px] text-fg-3">
                    <span className="tabular-nums">{l.width} × {l.height}</span>
                    <span>{l.layerCount} 图层</span>
                    <span className="truncate sm:ml-auto" title={l.author}>{l.author}</span>
                  </div>
                </Link>

                <div className="absolute top-2.5 right-2.5 flex gap-1 rounded-full bg-black/60 p-1 text-white opacity-0 backdrop-blur-md transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                  <button
                    type="button"
                    aria-label={`复制 ${l.name}`}
                    title="复制排版"
                    disabled={busy === l.id}
                    onClick={() => void duplicate(l)}
                    className="grid size-7 place-items-center rounded-full transition-colors hover:bg-white/20"
                  >
                    <Copy className="size-3.5" />
                  </button>
                  {l.canEdit && (
                    <button
                      type="button"
                      aria-label={`删除 ${l.name}`}
                      title="删除排版"
                      disabled={busy === l.id}
                      onClick={() => setDeleting(l)}
                      className="grid size-7 place-items-center rounded-full transition-colors hover:bg-white/20 hover:text-red-300"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <NewLayoutDialog open={creating} onClose={() => setCreating(false)} />

      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={confirmRemove}
        busy={!!busy}
        title={`删除排版「${deleting?.name ?? ""}」？`}
        description="删除后无法恢复，但之前已经导出的成品图片不受影响。"
        confirmLabel="确认删除"
      />
    </main>
  );
}

function NewLayoutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [starter, setStarter] = useState<StarterLayoutPreset["id"]>("minimal");
  const [size, setSize] = useState(SIZE_PRESETS[0]!.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const p = SIZE_PRESETS.find((x) => x.id === size)!;
    const st = STARTER_LAYOUTS.find((x) => x.id === starter)!;
    setBusy(true);
    setError(null);
    const res = await api<{ id: string }>("/api/layouts", {
      body: { name: name.trim() || `${st.name} ${p.label.split(" ").pop() ?? ""}`.trim(), width: p.width, height: p.height },
    });
    if (!res.ok) {
      setBusy(false);
      return setError(res.error);
    }
    const patch = await api(`/api/layouts/${res.data.id}`, {
      method: "PATCH",
      body: { doc: st.build(p.width, p.height) },
    });
    if (!patch.ok) {
      setBusy(false);
      return setError(patch.error);
    }
    router.push(`/layouts/${res.data.id}`);
  }

  return (
    <Dialog open={open} onClose={onClose} title="新建主图排版" description="选择电商起手版式与初始尺寸，进入后支持自由拖拽与多平台重排" width={520}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="排版名称">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="留空则按起手版式自动命名，如：618 卖点主图"
            className={`${inputCls} rounded-xl`}
            autoFocus
          />
        </Field>

        <div>
          <div className="mb-2 text-xs font-medium text-fg-2">起手版式</div>
          <div role="radiogroup" aria-label="起手版式" className="grid grid-cols-2 gap-2">
            {STARTER_LAYOUTS.map((st) => {
              const on = starter === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setStarter(st.id)}
                  className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    on ? "border-cta-bg bg-pill-active" : "border-border bg-card hover:border-border-strong hover:bg-hover"
                  }`}
                >
                  <span className="mt-0.5 size-3 shrink-0 rounded-full ring-1 ring-white/20" style={{ background: st.accent }} />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-fg">{st.name}</div>
                    <div className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-fg-3">{st.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="mb-2 text-xs font-medium text-fg-2">初始画板尺寸</div>
          <div role="radiogroup" aria-label="画板尺寸" className="grid grid-cols-3 gap-2 max-sm:grid-cols-2">
            {SIZE_PRESETS.map((p) => {
              const on = size === p.id;
              const k = 30 / Math.max(p.width, p.height);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setSize(p.id)}
                  className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2 text-xs transition-colors ${
                    on ? "border-cta-bg bg-pill-active font-medium text-fg" : "border-border bg-card text-fg-2 hover:bg-hover hover:text-fg"
                  }`}
                >
                  <span className="grid h-8 place-items-center">
                    <span
                      className={`block rounded-[3px] border-[1.5px] ${on ? "border-fg" : "border-fg-3"}`}
                      style={{ width: p.width * k, height: p.height * k }}
                    />
                  </span>
                  <span>{p.label}</span>
                  <span className="text-[10px] text-fg-3 tabular-nums">
                    {p.width}×{p.height}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "创建中…" : "创建并进入编辑"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
