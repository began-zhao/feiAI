"use client";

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
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { ProductView } from "@/lib/types";
import { Icon } from "../icon";
import { ColorField, Grid2, IconButton, NumberField, Section, Switch } from "./controls";
import { useFontStore } from "./fonts";
import { useHistory } from "./history";
import { ElementsPanel, LayerProps, LayersPanel, MultiProps, patchLayer, uploadImage, uploadedImageLayer, type Update } from "./panels";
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
      setSelection(ls.map((l) => l.id));
      setTab("layers");
    },
    [doc.layers.length, update],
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
      } else if (key === "escape") {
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
    router.push("/layouts");
  }

  // ---------------------------------------------------------------- 界面

  const selectedLayers = doc.layers.filter((l) => selection.includes(l.id));
  const single = selectedLayers.length === 1 ? selectedLayers[0]! : null;
  const issuesOf = (id: string) => rendered.issues.filter((i) => i.layer === id);
  const problemCount = new Set(rendered.issues.filter((i) => i.kind === "truncated" || i.kind === "missing-glyphs").map((i) => i.layer)).size;

  const statusText =
    !canEdit
      ? "只读"
      : save.state === "saving"
        ? "保存中…"
        : save.state === "dirty"
          ? "有修改"
          : save.state === "error"
            ? `保存失败：${save.error}`
            : "已保存";

  const previewOptions = [
    { value: "base", label: `${doc.width}×${doc.height}` },
    ...SIZE_PRESETS.filter((p) => p.width !== doc.width || p.height !== doc.height).map((p) => ({ value: p.id, label: p.label })),
  ];

  return (
    <div className="flex min-w-0 flex-1 flex-col lg:h-[calc(100dvh-53px)]">
      <header className="flex min-h-[52px] flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <Link href="/layouts" className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg">
          <Icon name="chevronLeft" size={15} />
          排版
        </Link>
        <span className="h-4 w-px bg-border" />
        <input
          aria-label="排版名称"
          value={name}
          readOnly={!canEdit}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
          className="h-8 w-[min(240px,40vw)] min-w-0 rounded-lg border border-transparent bg-transparent px-2 text-[13.5px] font-medium outline-none hover:border-border focus:border-accent"
        />
        <span
          role="status"
          className={`text-[11.5px] ${save.state === "error" ? "text-danger" : "text-fg-3"} max-w-[260px] truncate`}
          title={save.error}
        >
          {statusText}
        </span>
        <div className="flex-1" />
        <label className="flex items-center gap-2 text-xs text-fg-2">
          <span className="max-sm:hidden">预览尺寸</span>
          <select
            aria-label="预览尺寸"
            value={preview ? (SIZE_PRESETS.find((p) => p.width === preview.width && p.height === preview.height)?.id ?? "base") : "base"}
            onChange={(e) => {
              const p = SIZE_PRESETS.find((x) => x.id === e.target.value);
              setPreview(p ? { width: p.width, height: p.height, label: p.label } : null);
              if (p) setSelection([]);
            }}
            className="h-8 rounded-lg border border-border bg-card px-2 text-xs text-fg outline-none focus:border-accent"
          >
            {previewOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.value === "base" ? `编辑 ${o.label}` : `预览 ${o.label}`}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center">
          <IconButton icon="undo" label="撤销（⌘Z）" disabled={!history.canUndo || !canEdit} onClick={history.undo} size={32} />
          <IconButton icon="redo" label="重做（⇧⌘Z）" disabled={!history.canRedo || !canEdit} onClick={history.redo} size={32} />
        </div>
        <button
          type="button"
          onClick={duplicateLayout}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-3 text-[12.5px] text-fg-btn hover:bg-hover"
        >
          <Icon name="copy" size={14} />
          {canEdit ? "复制" : "复制一份再改"}
        </button>
        {canEdit && (
          <button
            type="button"
            onClick={done}
            className="inline-flex h-8 items-center rounded-lg bg-accent px-3.5 text-[12.5px] font-semibold text-accent-fg hover:opacity-90"
          >
            完成
          </button>
        )}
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
            <Icon name="close" size={14} />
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
                <LayersPanel doc={doc} selection={selection} onSelect={setSelection} update={update} readOnly={!canEdit} />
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
            onSelect={setSelection}
            onCommit={(fn) => update(fn)}
            gesture={gesture}
            onEditText={(id) => {
              setSelection([id]);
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

        <aside aria-label="属性" className="flex shrink-0 flex-col overflow-y-auto border-line bg-panel lg:w-[288px] lg:border-l max-lg:order-3 max-lg:border-t">
          {single && canEdit && !preview ? (
            <LayerProps
              key={single.id}
              layer={single}
              doc={doc}
              update={update}
              product={productData}
              issues={issuesOf(single.id)}
              onUpload={(f, id) => onUpload(f, id)}
              uploading={uploading}
            />
          ) : selectedLayers.length > 1 && canEdit && !preview ? (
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
            <div className="flex flex-wrap gap-1">
              {SIZE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applySize(p.width, p.height)}
                  className={`h-6 rounded-md px-2 text-[11.5px] transition-colors ${
                    p.width === doc.width && p.height === doc.height ? "bg-accent-soft text-accent-text" : "bg-chip text-fg-2 hover:text-fg"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[11.5px] text-fg-2">
              <Switch checked={reflow} onChange={setReflow} label="改尺寸时按约束重排图层" />
              改尺寸时按约束重排图层
            </label>
          </Section>
          <Section title="背景">
            <ColorField
              label="背景色"
              value={doc.background.color}
              onChange={(c) => update((d) => ({ ...d, background: { ...d.background, color: c } }), "bg")}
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
      <Section title="预览数据">
        <select
          aria-label="示例商品"
          value={sample.productId ?? ""}
          onChange={(e) => onSample(e.target.value ? { productId: e.target.value } : {}, null)}
          className="h-8 w-full rounded-lg border border-border bg-card px-2 text-xs text-fg outline-none focus:border-accent"
        >
          <option value="">内置示例数据</option>
          {products
            .filter((p) => !p.archived || p.id === sample.productId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} · {p.name}
                {p.archived ? "（已归档）" : ""}
              </option>
            ))}
        </select>
        {product && (
          <>
            <div className="text-[11px] text-fg-3">示例主图（导出时换成每张要套排版的图）</div>
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                onClick={() => onSample({ productId: product.id }, null)}
                aria-pressed={!sample.resultId}
                title="商品原图"
                className={`checker relative aspect-square overflow-hidden rounded-md border-2 ${!sample.resultId ? "border-accent" : "border-transparent"}`}
              >
                {product.originalUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={product.originalUrl} alt="" className="size-full object-cover" />
                ) : (
                  <span className="text-[10px] text-fg-3">无原图</span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-black/55 text-[10px] text-white">原图</span>
              </button>
              {(assets ?? []).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onSample({ productId: product.id, resultId: a.id }, a.url)}
                  aria-pressed={sample.resultId === a.id}
                  aria-label="用这张图做示例主图"
                  className={`checker aspect-square overflow-hidden rounded-md border-2 ${sample.resultId === a.id ? "border-accent" : "border-transparent"}`}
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
      <Section title="快捷键">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11.5px] text-fg-2">
          {[
            ["拖动 / 方向键", "移动（Shift 加大步长）"],
            ["Shift + 点击", "多选"],
            ["⌘/Ctrl + D", "复制图层"],
            ["⌘/Ctrl + ] / [", "上移 / 下移一层"],
            ["Delete", "删除"],
            ["⌘/Ctrl + 滚轮", "缩放画板"],
            ["双击文字", "编辑文字"],
          ].map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-fg-3">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
    </>
  );
}


