"use client";

import * as Popover from "@radix-ui/react-popover";
import {
  MAX_LAYERS,
  MAX_SIDE,
  MIN_SIDE,
  SAMPLE_PRODUCT_DATA,
  docFonts,
  newLayerId,
  renderLayers,
  resizeDoc,
  type ImageLayer,
  type Layer,
  type LayoutDoc,
  type ProductData,
} from "@feiai/core/layout";
import { Check, ChevronDown, ChevronLeft, Copy, Keyboard, Redo2, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useRouter,useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { ProductView } from "@/lib/types";
import { Icon } from "../icon";
import { ProductThumb } from "../product-thumb";
import { Grid2, NumberField, Section, Switch } from "./controls";
import { useFontStore } from "./fonts";
import { useHistory } from "./history";
import { ElementsPanel, FillField, LayerProps, LayersPanel, MultiProps, layerIcon, patchLayer, uploadImage, uploadedImageLayer, type Update } from "./panels";
import { ELEMENT_PRESETS, SIZE_PRESETS } from "./presets";
import { Stage, type Gesture } from "./stage";

export interface LayoutEditorData {
  id: string;
  name: string;
  doc: LayoutDoc;
  sample: { productId?: string; resultId?: string };
  /** 示例主图（sample.resultId 对应的图）的地址 */
  sampleMainUrl: string | null;
  canEdit: boolean;
  author: string;
}

type SaveState = "saved" | "dirty" | "saving" | "error";

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

function cloneLayers(ls: Layer[], offset: number): Layer[] {
  return ls.map((l) => ({ ...structuredClone(l), id: newLayerId(), x: l.x + offset, y: l.y + offset, locked: undefined }));
}

export function LayoutEditor({ layout, products }: { layout: LayoutEditorData; products: ProductView[] }) {
  const router = useRouter();
  const back=useSearchParams().get("back");
  const exit=back?.startsWith("/edit?")?back:"/layouts";
  const history = useHistory<LayoutDoc>(layout.doc);
  const doc = history.value;
  const canEdit = layout.canEdit;
  const [name, setName] = useState(layout.name);
  const [sample, setSample] = useState(() => {
    if (layout.sample.productId || !canEdit) return layout.sample;
    // 第一次打开：默认用第一个有图的商品做示例
    const p = products.find((x) => x.originalUrl && !x.archived) ?? products.find((x) => !x.archived);
    return p ? { productId: p.id } : {};
  });
  const [mainUrl, setMainUrl] = useState<string | null>(layout.sampleMainUrl);
  const [selection, setSelection] = useState<string[]>([]);
  const [inspectorView, setInspectorView] = useState<"layer" | "board">("layer");
  const selectLayers = useCallback((ids: string[]) => {
    setSelection(ids);
    if (ids.length > 0) setInspectorView("layer");
  }, []);
  const [tab, setTab] = useState<"layers" | "elements">("layers");
  const [preview, setPreview] = useState<{ width: number; height: number; label: string } | null>(null);
  const [save, setSave] = useState<{ state: SaveState; error?: string }>({ state: "saved" });
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const clipboard = useRef<Layer[]>([]);

  // ---------------------------------------------------------------- 渲染

  const product = products.find((p) => p.id === sample.productId);
  const productData: ProductData = product
    ? { name: product.name, sku: product.sku, category: product.category, sellingPoints: product.sellingPoints }
    : SAMPLE_PRODUCT_DATA;
  const main = mainUrl ?? product?.originalUrl ?? null;
  const cutout = product?.imageUrl ?? null;

  const fontFiles = useMemo(() => docFonts(doc), [doc]);
  const fonts = useFontStore(fontFiles);
  const showEmpty = useMemo(() => new Set(selection), [selection]);
  const rendered = useMemo(
    () =>
      renderLayers(doc, {
        width: preview?.width,
        height: preview?.height,
        product: productData,
        fonts: fonts.store,
        idPrefix: "ed",
        placeholders: true,
        showEmpty: preview ? undefined : showEmpty,
        image: (l: ImageLayer) => {
          const href = l.source.kind === "main" ? main : l.source.kind === "cutout" ? cutout : (l.source.url ?? null);
          return href ? { href } : null;
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, preview, fonts.store, product, main, cutout, showEmpty],
  );

  // ---------------------------------------------------------------- 编辑

  const update: Update = useCallback(
    (fn, key) => {
      if (!canEdit) return;
      history.set(fn, key);
    },
    [canEdit, history.set],
  );
  const gesture: Gesture = useMemo(
    () => ({ begin: history.begin, patch: (fn) => history.set(fn), end: history.end }),
    [history.begin, history.set, history.end],
  );

  // 撤销后选中的图层可能已经不存在
  useEffect(() => {
    setSelection((s) => {
      const next = s.filter((id) => doc.layers.some((l) => l.id === id));
      return next.length === s.length ? s : next;
    });
  }, [doc.layers]);

  const addLayers = useCallback(
    (ls: Layer[], atBottom = false) => {
      if (doc.layers.length + ls.length > MAX_LAYERS) {
        setNotice(`图层最多 ${MAX_LAYERS} 个`);
        return;
      }
      update((d) => ({ ...d, layers: atBottom ? [...ls, ...d.layers] : [...d.layers, ...ls] }));
      selectLayers(ls.map((l) => l.id));
      setTab("layers");
    },
    [doc.layers.length, selectLayers, update],
  );

  const addPreset = (id: string) => {
    const p = ELEMENT_PRESETS.find((x) => x.id === id);
    if (!p) return;
    addLayers(p.make(doc, Math.min(doc.width, doc.height) / 800), id === "main");
  };

  async function onUpload(file: File, replace?: string) {
    setUploading(true);
    setNotice(null);
    try {
      const up = await uploadImage(file);
      if (replace) patchLayer(update, replace, { source: { kind: "upload", id: up.id, url: up.url } } as Partial<ImageLayer>);
      else addLayers([uploadedImageLayer(doc, up)]);
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  const removeSelected = useCallback(() => {
    const ids = new Set(selection.filter((id) => !doc.layers.find((l) => l.id === id)?.locked));
    if (ids.size === 0) return;
    update((d) => ({ ...d, layers: d.layers.filter((l) => !ids.has(l.id)) }));
    setSelection([]);
  }, [selection, doc.layers, update]);

  const duplicateSelected = useCallback(() => {
    const src = doc.layers.filter((l) => selection.includes(l.id));
    if (src.length) addLayers(cloneLayers(src, Math.round(Math.min(doc.width, doc.height) * 0.02)));
  }, [doc, selection, addLayers]);

  const reorder = useCallback(
    (dir: "up" | "down" | "top" | "bottom") => {
      if (selection.length !== 1) return;
      const id = selection[0]!;
      update((d) => {
        const i = d.layers.findIndex((l) => l.id === id);
        if (i < 0) return d;
        const layers = [...d.layers];
        const [l] = layers.splice(i, 1);
        const j = dir === "up" ? Math.min(layers.length, i + 1) : dir === "down" ? Math.max(0, i - 1) : dir === "top" ? layers.length : 0;
        layers.splice(j, 0, l!);
        return { ...d, layers };
      });
    },
    [selection, update],
  );

  // ---------------------------------------------------------------- 快捷键

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
      } else if (mod && key === "y") {
        e.preventDefault();
        history.redo();
      } else if (preview || !canEdit) {
        return;
      } else if (key === "delete" || key === "backspace") {
        if (selection.length) {
          e.preventDefault();
          removeSelected();
        }
      } else if (mod && key === "d") {
        e.preventDefault();
        duplicateSelected();
      } else if (mod && key === "a") {
        e.preventDefault();
        setSelection(doc.layers.filter((l) => !l.locked && !l.hidden).map((l) => l.id));
      } else if (mod && key === "c") {
        clipboard.current = doc.layers.filter((l) => selection.includes(l.id));
      } else if (mod && key === "v") {
        if (clipboard.current.length) {
          e.preventDefault();
          addLayers(cloneLayers(clipboard.current, Math.round(Math.min(doc.width, doc.height) * 0.02)));
        }
      } else if (mod && (e.key === "]" || e.key === "[")) {
        e.preventDefault();
        reorder(e.key === "]" ? (e.shiftKey ? "top" : "up") : e.shiftKey ? "bottom" : "down");
      } else if (key === "escape" && !e.defaultPrevented && !document.querySelector("[data-radix-popper-content-wrapper]")) {
        setSelection([]);
      } else if (key.startsWith("arrow") && selection.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -step : key === "arrowright" ? step : 0;
        const dy = key === "arrowup" ? -step : key === "arrowdown" ? step : 0;
        update(
          (d) => ({ ...d, layers: d.layers.map((l) => (selection.includes(l.id) && !l.locked ? { ...l, x: l.x + dx, y: l.y + dy } : l)) }),
          `nudge:${selection.join(",")}`,
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history, preview, canEdit, selection, doc.layers, doc.width, doc.height, removeSelected, duplicateSelected, addLayers, reorder, update]);

  // ---------------------------------------------------------------- 自动保存

  const saved = useRef({ doc: layout.doc, name: layout.name, sample: layout.sample });
  const saving = useRef(false);
  const latest = useRef({ doc, name, sample });
  latest.current = { doc, name, sample };

  const payload = () => {
    const cur = latest.current;
    const body: { name?: string; doc?: LayoutDoc; sample?: typeof sample } = {};
    if (cur.doc !== saved.current.doc) body.doc = cur.doc;
    if (cur.name.trim() && cur.name !== saved.current.name) body.name = cur.name.trim();
    if (cur.sample !== saved.current.sample) body.sample = cur.sample;
    return { cur, body, empty: Object.keys(body).length === 0 };
  };

  const flush = useCallback(async () => {
    if (!canEdit || saving.current) return;
    const { cur, body, empty } = payload();
    if (empty) return setSave({ state: "saved" });
    saving.current = true;
    setSave({ state: "saving" });
    const res = await api<{ updatedAt: string }>(`/api/layouts/${layout.id}`, { method: "PATCH", body });
    saving.current = false;
    if (!res.ok) return setSave({ state: "error", error: res.error });
    saved.current = cur;
    // 保存期间又有修改：接着保存
    if (!payload().empty) void flush();
    else setSave({ state: "saved" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, layout.id]);

  useEffect(() => {
    if (!canEdit || payload().empty) return;
    setSave((s) => (s.state === "saving" ? s : { state: "dirty" }));
    const t = setTimeout(flush, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, name, sample, canEdit, flush]);

  // 关闭页面前还有没保存的修改：用 keepalive 请求发出去
  useEffect(() => {
    const onHide = () => {
      const { body, empty } = payload();
      if (!canEdit || empty) return;
      void fetch(`/api/layouts/${layout.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        keepalive: true,
      });
    };
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!payload().empty && canEdit) e.preventDefault();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("beforeunload", beforeUnload);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, layout.id]);

  async function duplicateLayout() {
    const res = await api<{ id: string }>(`/api/layouts/${layout.id}/duplicate`, { method: "POST" });
    if (!res.ok) return setNotice(res.error);
    router.push(`/layouts/${res.data.id}`);
  }

  async function done() {
    await flush();
    router.push(exit);
  }

  // ---------------------------------------------------------------- 界面

  const selectedLayers = doc.layers.filter((l) => selection.includes(l.id));
  const single = selectedLayers.length === 1 ? selectedLayers[0]! : null;
  const issuesOf = (id: string) => rendered.issues.filter((i) => i.layer === id);
  const problemCount = new Set(rendered.issues.filter((i) => i.kind === "truncated" || i.kind === "missing-glyphs").map((i) => i.layer)).size;

  const statusText =
    !canEdit
      ? "只读模式"
      : save.state === "saving"
        ? "保存中…"
        : save.state === "dirty"
          ? "待保存"
          : save.state === "error"
            ? "保存失败，点重试"
            : "已自动保存";

  const quickPreviewSizes = useMemo(
    () => SIZE_PRESETS.filter((p) => ["1x1", "3x4", "9x16", "16x9"].includes(p.id)),
    [],
  );

  return (
    <div
      className="flex min-w-0 flex-1 flex-col bg-bg"
      style={{ height: "calc(100dvh - var(--shell-top, 48px))" }}
    >
      {/* V3 统一单行轻磨砂顶栏（返回 + 名称 + 状态点 | 居中尺寸预览胶囊 | 撤销/快捷键/复制/纯白完成） */}
      <header className="glass-sm z-20 flex h-13 shrink-0 items-center justify-between gap-2 border-x-0 border-t-0 px-3 md:px-4">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <Link
            href={exit}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-pill px-3 font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            <ChevronLeft className="size-3.5" strokeWidth={2} />
            <span>{exit===back?"返回精修":"排版"}</span>
          </Link>
          <span className="h-4 w-px shrink-0 bg-line" />
          <input
            aria-label="排版名称"
            value={name}
            readOnly={!canEdit}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            className="h-8 w-[min(210px,32vw)] min-w-0 rounded-xl border border-transparent bg-transparent px-2 text-xs font-semibold text-fg outline-none transition-colors hover:bg-hover focus:border-border-strong focus:bg-pill"
          />
          <button
            type="button"
            disabled={save.state !== "error"}
            onClick={() => void flush()}
            role="status"
            title={save.error ?? statusText}
            className={`hidden shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] sm:inline-flex ${
              save.state === "error"
                ? "cursor-pointer bg-danger-soft text-danger"
                : "bg-pill text-fg-3"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                save.state === "error"
                  ? "bg-danger"
                  : save.state === "saving" || save.state === "dirty"
                    ? "animate-pulse bg-accent"
                    : "bg-success"
              }`}
            />
            <span>{statusText}</span>
          </button>
        </div>

        {/* 居中：多平台响应式尺寸一键预览胶囊（零原生 select） */}
        <div
          role="group"
          aria-label="预览尺寸"
          className="hidden items-center gap-0.5 rounded-full border border-border bg-pill p-0.5 text-[11.5px] lg:flex"
        >
          <button
            type="button"
            onClick={() => setPreview(null)}
            className={`h-7 rounded-full px-3 font-medium transition-colors ${
              !preview ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
            }`}
          >
            编辑 {doc.width}×{doc.height}
          </button>
          {quickPreviewSizes.map((p) => {
            const active = preview?.width === p.width && preview?.height === p.height;
            const short = p.label.split(" ").pop() ?? p.label;
            return (
              <button
                key={p.id}
                type="button"
                title={`预览 ${p.label}（${p.width}×${p.height}）响应式重排`}
                onClick={() => {
                  setPreview({ width: p.width, height: p.height, label: p.label });
                  setSelection([]);
                }}
                className={`h-7 rounded-full px-2.5 font-medium transition-colors ${
                  active ? "bg-pill-active text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                }`}
              >
                {short}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 text-xs">
          <div className="flex items-center rounded-full bg-pill p-0.5">
            <button
              type="button"
              title="撤销（Ctrl+Z）"
              aria-label="撤销"
              disabled={!history.canUndo || !canEdit}
              onClick={history.undo}
              className="grid size-7 place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35"
            >
              <Undo2 className="size-3.5" strokeWidth={1.85} />
            </button>
            <button
              type="button"
              title="重做（Ctrl+Shift+Z）"
              aria-label="重做"
              disabled={!history.canRedo || !canEdit}
              onClick={history.redo}
              className="grid size-7 place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-35"
            >
              <Redo2 className="size-3.5" strokeWidth={1.85} />
            </button>
          </div>

          {/* 快捷键轻弹窗（从右侧属性栏收口至此，对齐画布体验） */}
          <Popover.Root>
            <Popover.Trigger asChild>
              <button
                type="button"
                title="查看快捷键"
                aria-label="快捷键"
                className="grid size-8 place-items-center rounded-full bg-pill text-fg-2 transition-colors hover:bg-hover hover:text-fg"
              >
                <Keyboard className="size-3.5" strokeWidth={1.8} />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                sideOffset={8}
                className="glass fade-in z-50 w-72 space-y-2.5 rounded-2xl p-3.5 text-xs outline-none"
              >
                <div className="font-semibold text-fg">排版编辑器快捷键</div>
                <dl className="space-y-1.5 text-[11.5px]">
                  {[
                    ["拖动 / 方向键", "移动图层（Shift ×10）"],
                    ["Shift + 点击", "多选图层"],
                    ["Ctrl + D", "复制选中图层"],
                    ["Ctrl + ] / [", "上移 / 下移层级"],
                    ["Delete", "删除选中图层"],
                    ["Ctrl + 滚轮", "缩放画板视图"],
                    ["双击文字", "快捷编辑文案"],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-2">
                      <dt className="text-fg-2">{v}</dt>
                      <dd className="rounded-md border border-border-strong bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-fg">{k}</dd>
                    </div>
                  ))}
                </dl>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>

          <button
            type="button"
            onClick={duplicateLayout}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-pill px-3 font-medium text-fg-2 transition-colors hover:bg-hover hover:text-fg"
          >
            <Copy className="size-3.5" strokeWidth={1.8} />
            <span className="max-sm:hidden">{canEdit ? "复制" : "复制一份再改"}</span>
          </button>

          {canEdit && (
            <button
              type="button"
              onClick={done}
              className="inline-flex h-8 items-center rounded-full bg-cta-bg px-4 font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              完成
            </button>
          )}
        </div>
      </header>
      {!canEdit && (
        <p className="border-b border-line bg-accent-soft px-4 py-2 text-xs text-fg-2">
          这是 {layout.author} 的排版，可以查看和导出时套用；要修改请先「复制一份再改」。
        </p>
      )}
      {notice && (
        <p role="alert" className="flex items-center gap-2 border-b border-danger-line bg-danger-soft px-4 py-2 text-xs text-danger">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="关闭提示" className="text-danger">
            <X className="size-3.5" />
          </button>
        </p>
      )}

      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        {canEdit && (
          <aside aria-label="图层和元素" className="flex shrink-0 flex-col border-line bg-panel lg:w-[248px] lg:border-r max-lg:order-2 max-lg:border-t">
            <div role="tablist" aria-label="左侧面板" className="flex gap-4 border-b border-line px-4 pt-3">
              {(
                [
                  ["layers", `图层 ${doc.layers.length}`],
                  ["elements", "元素"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`-mb-px border-b-2 pb-2 text-[12.5px] transition-colors ${tab === id ? "border-fg text-fg" : "border-transparent text-fg-3 hover:text-fg"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto max-lg:max-h-[50dvh]">
              {tab === "layers" ? (
                <LayersPanel
                  doc={doc}
                  selection={selection}
                  boardFocused={selection.length === 0}
                  onSelect={selectLayers}
                  update={update}
                  readOnly={!canEdit}
                />
              ) : (
                <ElementsPanel onAdd={addPreset} onUpload={(f) => onUpload(f)} uploading={uploading} />
              )}
            </div>
          </aside>
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col max-lg:h-[62dvh] max-lg:flex-none">
          <Stage
            doc={doc}
            rendered={rendered}
            selection={preview ? [] : selection}
            interactive={canEdit && !preview}
            onSelect={selectLayers}
            onCommit={(fn) => update(fn)}
            gesture={gesture}
            onEditText={(id) => {
              selectLayers([id]);
              requestAnimationFrame(() => {
                const el = document.getElementById("layer-text-input") as HTMLTextAreaElement | null;
                el?.focus();
                el?.select();
              });
            }}
            label={
              preview ? (
                <span>
                  预览 {preview.label} {preview.width}×{preview.height} · 按图层约束自动重排，只能看不能改
                  <button type="button" onClick={() => setPreview(null)} className="ml-2 text-accent-text hover:underline">
                    回到编辑
                  </button>
                </span>
              ) : (
                <span>
                  {doc.width} × {doc.height}
                  {product ? ` · 示例 ${product.sku}` : " · 示例数据"}
                  {fonts.loading && " · 字体加载中…"}
                  {fonts.error && ` · ${fonts.error}`}
                  {problemCount > 0 && <span className="text-accent-text"> · {problemCount} 个图层的文字有问题</span>}
                </span>
              )
            }
          />
        </div>

        <aside aria-label="属性" className="flex shrink-0 flex-col border-line bg-panel lg:w-[288px] lg:border-l max-lg:order-3 max-lg:border-t">
          {/* 选中图层时顶部提供「画板 | 当前图层」一键往返切换（不丢失图层选中上下文） */}
          {selectedLayers.length > 0 && canEdit && !preview && (
            <div className="shrink-0 border-b border-line px-3 py-2">
              <div role="tablist" aria-label="属性视图" className="grid grid-cols-2 gap-0.5 rounded-xl border border-border bg-pill p-0.5 text-[11.5px]">
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorView === "board"}
                  onClick={() => setInspectorView("board")}
                  className={`flex h-7 items-center justify-center gap-1.5 rounded-lg px-2 transition-colors duration-75 ${
                    inspectorView === "board" ? "bg-pill-active font-medium text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  <Icon name="artboard" size={13} />
                  <span>画板</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorView === "layer"}
                  onClick={() => setInspectorView("layer")}
                  className={`flex h-7 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 transition-colors duration-75 ${
                    inspectorView === "layer" ? "bg-pill-active font-medium text-fg shadow-xs" : "text-fg-3 hover:text-fg"
                  }`}
                >
                  <Icon name={single ? layerIcon(single) : "layers"} size={13} className="shrink-0" />
                  <span className="truncate">{single ? single.name || "图层" : `已选 ${selectedLayers.length} 项`}</span>
                </button>
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto">
            {inspectorView === "layer" && single && canEdit && !preview ? (
              <LayerProps
                key={single.id}
                layer={single}
                doc={doc}
                update={update}
                product={productData}
                issues={issuesOf(single.id)}
                onUpload={(f, id) => onUpload(f, id)}
                uploading={uploading}
                onDelete={() => {
                  update((d) => ({ ...d, layers: d.layers.filter((x) => x.id !== single.id) }));
                  setSelection([]);
                }}
              />
            ) : inspectorView === "layer" && selectedLayers.length > 1 && canEdit && !preview ? (
              <MultiProps ids={selection} doc={doc} update={update} />
            ) : (
              <DocProps
                doc={doc}
                update={update}
                canEdit={canEdit}
                products={products}
                sample={sample}
                onSample={(s, url) => {
                  setSample(s);
                  setMainUrl(url);
                }}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 没有选中时：画板设置

interface AssetHit {
  id: string;
  url: string;
  sku: string | null;
}

function DocProps({
  doc,
  update,
  canEdit,
  products,
  sample,
  onSample,
}: {
  doc: LayoutDoc;
  update: Update;
  canEdit: boolean;
  products: ProductView[];
  sample: { productId?: string; resultId?: string };
  onSample: (s: { productId?: string; resultId?: string }, mainUrl: string | null) => void;
}) {
  const [size, setSize] = useState({ w: doc.width, h: doc.height });
  const [reflow, setReflow] = useState(true);
  const [assets, setAssets] = useState<AssetHit[] | null>(null);
  useEffect(() => setSize({ w: doc.width, h: doc.height }), [doc.width, doc.height]);

  const product = products.find((p) => p.id === sample.productId);
  useEffect(() => {
    if (!product) return setAssets(null);
    let alive = true;
    setAssets(null);
    api<{ items: AssetHit[] }>(`/api/assets?scope=team&q=${encodeURIComponent(product.sku)}`).then((res) => {
      if (alive) setAssets(res.ok ? res.data.items.filter((a) => a.sku === product.sku).slice(0, 24) : []);
    });
    return () => {
      alive = false;
    };
  }, [product]);

  const applySize = (w: number, h: number) => {
    const W = Math.round(Math.min(MAX_SIDE, Math.max(MIN_SIDE, w)));
    const H = Math.round(Math.min(MAX_SIDE, Math.max(MIN_SIDE, h)));
    update((d) => (reflow ? resizeDoc(d, W, H) : { ...d, width: W, height: H }));
  };
  const addToPalette = (c: string) => update((d) => ({ ...d, palette: [...d.palette, c].slice(0, 16) }));

  return (
    <>
      {canEdit && (
        <>
          <Section title="画板">
            <Grid2>
              <NumberField label="宽" value={size.w} min={MIN_SIDE} max={MAX_SIDE} onChange={(v) => v && applySize(v, doc.height)} />
              <NumberField label="高" value={size.h} min={MIN_SIDE} max={MAX_SIDE} onChange={(v) => v && applySize(doc.width, v)} />
            </Grid2>
            <div className="flex flex-wrap gap-1.5">
              {SIZE_PRESETS.map((p) => {
                const active = p.width === doc.width && p.height === doc.height;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applySize(p.width, p.height)}
                    className={`h-6.5 rounded-full border px-2.5 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-cta-bg bg-pill-active text-fg"
                        : "border-border bg-card text-fg-3 hover:border-border-strong hover:text-fg"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-[11.5px] text-fg-2">
              <Switch checked={reflow} onChange={setReflow} label="改尺寸时按约束重排图层" />
              改尺寸时按约束重排图层
            </label>
          </Section>
          <Section title="背景">
            <FillField
              label="背景色"
              fill={doc.background}
              onChange={(f, k) => update((d) => ({ ...d, background: f }), `bg.${k}`)}
              palette={doc.palette}
              onAddToPalette={addToPalette}
            />
          </Section>
          <Section title="品牌色板">
            <div className="flex flex-wrap gap-1.5">
              {doc.palette.map((c, i) => (
                <button
                  key={`${c}-${i}`}
                  type="button"
                  title={`${c}，点击移除`}
                  aria-label={`从色板移除 ${c}`}
                  onClick={() => update((d) => ({ ...d, palette: d.palette.filter((_, j) => j !== i) }))}
                  className="group relative size-7 rounded-lg shadow-[inset_0_0_0_1px_rgb(128_128_128/0.4)]"
                  style={{ background: c }}
                >
                  <span className="absolute -right-1 -top-1 hidden size-3.5 place-items-center rounded-full bg-fg text-bg group-hover:grid">
                    <Icon name="close" size={9} strokeWidth={3} />
                  </span>
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-fg-3">选颜色时点色块旁的「+」加入色板，整个模板共用。</p>
          </Section>
        </>
      )}
      <Section title="预览商品与主图">
        <SampleProductSelect products={products} value={sample.productId} onChange={(pid) => onSample(pid ? { productId: pid } : {}, null)} />
        {product && (
          <>
            <div className="text-[11px] text-fg-3">示例主图（导出时自动替换为每张成片）</div>
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => onSample({ productId: product.id }, null)}
                aria-pressed={!sample.resultId}
                title="商品原图"
                className={`checker relative aspect-square overflow-hidden rounded-xl transition-all ${
                  !sample.resultId ? "ring-2 ring-cta-bg" : "ring-1 ring-border hover:ring-border-strong"
                }`}
              >
                {product.originalUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={product.originalUrl} alt="" className="size-full object-cover" />
                ) : (
                  <span className="text-[10px] text-fg-3">无原图</span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-black/55 py-px text-[9.5px] text-white">原图</span>
              </button>
              {(assets ?? []).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onSample({ productId: product.id, resultId: a.id }, a.url)}
                  aria-pressed={sample.resultId === a.id}
                  aria-label="用这张图做示例主图"
                  className={`checker aspect-square overflow-hidden rounded-xl transition-all ${
                    sample.resultId === a.id ? "ring-2 ring-cta-bg" : "ring-1 ring-border hover:ring-border-strong"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url} alt="" loading="lazy" className="size-full object-cover" />
                </button>
              ))}
            </div>
            {assets && assets.length === 0 && <p className="text-[11px] text-fg-3">这个商品还没有生成过图，先用原图预览。</p>}
          </>
        )}
      </Section>
    </>
  );
}

function SampleProductSelect({
  products,
  value,
  onChange,
}: {
  products: ProductView[];
  value: string | undefined;
  onChange: (productId: string | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = products.find((p) => p.id === value);
  const list = products.filter((p) => !p.archived || p.id === value);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label="示例商品"
          className="flex h-9 w-full items-center justify-between gap-2 rounded-xl border border-border-strong bg-card px-2.5 text-xs text-fg transition-colors hover:bg-hover"
        >
          <span className="flex min-w-0 items-center gap-2">
            {current && <ProductThumb product={current} className="size-5 shrink-0 rounded-md" />}
            <span className="truncate font-medium">{current ? `${current.name}` : "内置示例数据"}</span>
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-fg-3" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="fade-in thin-scroll z-50 max-h-64 w-[var(--radix-popover-trigger-width)] space-y-0.5 overflow-y-auto rounded-2xl border border-border-strong bg-panel p-1.5 shadow-float outline-none"
        >
          <button
            type="button"
            onClick={() => {
              onChange(undefined);
              setOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors hover:bg-hover ${
              !value ? "bg-pill-active font-medium text-fg" : "text-fg-2"
            }`}
          >
            <span>内置示例数据</span>
            {!value && <Check className="size-3.5 text-fg" strokeWidth={2.2} />}
          </button>
          {list.map((p) => {
            const on = p.id === value;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onChange(p.id);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-xs transition-colors hover:bg-hover ${
                  on ? "bg-pill-active text-fg" : "text-fg-2"
                }`}
              >
                <ProductThumb product={p} className="size-7 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-fg">{p.name}</div>
                  <div className="truncate font-mono text-[10.5px] text-fg-3">
                    {p.sku}
                    {p.archived ? " · 已归档" : ""}
                  </div>
                </div>
                {on && <Check className="size-3.5 shrink-0 text-fg" strokeWidth={2.2} />}
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}


