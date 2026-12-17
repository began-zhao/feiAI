"use client";

import {
  IMPORT_TEMPLATE_CSV,
  ImportError,
  buildPreview,
  imageOnlyRows,
  isImportableImage,
  matchImages,
  mimeOfImage,
  parseProductRows,
  readTable,
  skuCandidates,
  type ExistingProduct,
  type ImportRow,
  type PreviewRow,
  type RowProblem,
} from "@feiai/core/product-import";
import { unzip } from "fflate";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiForm } from "@/lib/client";
import { Icon } from "../icon";
import { Dialog, btnPrimary, btnSecondary } from "../ui";

const MAX_IMAGE = 10 * 1024 * 1024;
/** 每批最多这么多商品、这么多字节（服务端请求体上限 64MB） */
const BATCH_ITEMS = 20;
const BATCH_BYTES = 40 * 1024 * 1024;
const SHOW_ROWS = 300;

type Images = Map<string, Uint8Array>;
type Step = "pick" | "preview" | "importing" | "done";
type ImportResult = { sku: string; status: "created" | "updated" | "error"; error?: string };

/** 解压 zip 里的图片（fflate 在浏览器里用 Web Worker 解压，不卡界面）。 */
function unzipImages(data: Uint8Array): Promise<Images> {
  return new Promise((resolve, reject) => {
    unzip(data, { filter: (f) => isImportableImage(f.name) }, (err, files) => {
      if (err) reject(new ImportError("zip 文件读不出来，可能已损坏"));
      else resolve(new Map(Object.entries(files)));
    });
  });
}

const ACTION_LABEL: Record<PreviewRow["action"], string> = { create: "新建", update: "更新", unchanged: "不变", error: "有问题" };
const ACTION_TONE: Record<PreviewRow["action"], string> = {
  create: "bg-success-soft text-success-text",
  update: "bg-pill-active text-fg",
  unchanged: "bg-pill text-fg-3",
  error: "bg-danger-soft text-danger",
};
const FIELD_LABEL = { name: "名称", category: "类目", sellingPoints: "卖点", image: "图片", sku: "SKU" };

export function ImportProductsButton({ cutoutEnabled }: { cutoutEnabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRound((r) => r + 1);
          setOpen(true);
        }}
        className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg"
      >
        <Icon name="upload" size={14} />
        批量导入
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="批量导入商品" width={980}>
        <ImportFlow key={round} cutoutEnabled={cutoutEnabled} onClose={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

function ImportFlow({ cutoutEnabled, onClose }: { cutoutEnabled: boolean; onClose: () => void }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("pick");
  const [table, setTable] = useState<File | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [problems, setProblems] = useState<RowProblem[]>([]);
  const [images, setImages] = useState<Images>(new Map());
  const [unused, setUnused] = useState(0);
  const [updateExisting, setUpdateExisting] = useState(true);
  const [show, setShow] = useState<PreviewRow["action"] | "all">("all");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [results, setResults] = useState<ImportResult[]>([]);
  const cancelled = useRef(false);

  // ---- 1. 解析 ----
  async function parse() {
    setParsing(true);
    setError(null);
    try {
      const imgs: Images = new Map();
      for (const f of imageFiles) {
        if (/\.zip$/i.test(f.name)) for (const [k, v] of await unzipImages(new Uint8Array(await f.arrayBuffer()))) imgs.set(k, v);
        else if (isImportableImage(f.name)) imgs.set(f.name, new Uint8Array(await f.arrayBuffer()));
      }
      const paths = [...imgs.keys()];

      let parsed: ImportRow[];
      let rowProblems: RowProblem[] = [];
      if (table) {
        const res = parseProductRows(readTable(new Uint8Array(await table.arrayBuffer()), table.name));
        parsed = res.rows;
        rowProblems = res.problems;
        if (parsed.length === 0 && rowProblems.length === 0) throw new ImportError("表格里没有商品行");
      } else {
        if (paths.length === 0) throw new ImportError("没有找到可以导入的图片（支持 PNG、JPG、WebP）");
        parsed = [];
      }

      const skus = table ? parsed.map((r) => r.sku) : [...new Set(paths.flatMap(skuCandidates))];
      const found = skus.length ? await api<{ products: ExistingProduct[] }>("/api/products/lookup", { body: { skus } }) : null;
      if (found && !found.ok) throw new ImportError(found.error);
      const existing = new Map((found?.ok ? found.data.products : []).map((p) => [p.sku.toLowerCase(), p]));
      if (!table) {
        parsed = imageOnlyRows(paths, existing);
        if (parsed.length === 0) throw new ImportError("图片的文件名没有对应到已有的 SKU。只传图片时用来给已有商品补图，文件名或文件夹名要是 SKU");
      }

      const matched = matchImages(parsed, paths);
      const preview = buildPreview(parsed, existing, matched).map((r) => {
        const size = r.image ? (imgs.get(r.image)?.length ?? 0) : 0;
        if (size <= MAX_IMAGE) return r;
        const changes = r.changes.filter((c) => c !== "image");
        return {
          ...r,
          image: null,
          changes,
          notes: [...r.notes, "图片超过 10MB，不导入图片"],
          action: r.action === "update" && changes.length === 0 && !r.existing?.archived ? ("unchanged" as const) : r.action,
        };
      });
      const usedImages = new Set(preview.map((r) => r.image).filter(Boolean));
      setImages(imgs);
      setRows(preview);
      setProblems(rowProblems);
      setUnused(paths.filter((p) => !usedImages.has(p)).length);
      setStep("preview");
    } catch (err) {
      setError(err instanceof ImportError ? err.message : "解析失败，请检查文件格式");
      if (!(err instanceof ImportError)) console.error(err);
    } finally {
      setParsing(false);
    }
  }

  const counts = useMemo(() => {
    const c = { create: 0, update: 0, unchanged: 0, error: 0, images: 0 };
    for (const r of rows) {
      c[r.action]++;
      if (r.image && r.action !== "error") c.images++;
    }
    return c;
  }, [rows]);
  const toImport = rows.filter((r) => r.action === "create" || (updateExisting && r.action === "update"));

  // ---- 2. 导入 ----
  async function start() {
    cancelled.current = false;
    setStep("importing");
    setProgress({ done: 0, total: toImport.length });
    const out: ImportResult[] = [];
    let i = 0;
    while (i < toImport.length && !cancelled.current) {
      const form = new FormData();
      const items: Record<string, unknown>[] = [];
      let bytes = 0;
      while (i < toImport.length && items.length < BATCH_ITEMS) {
        const r = toImport[i]!;
        const img = r.image ? images.get(r.image) : undefined;
        if (items.length > 0 && img && bytes + img.length > BATCH_BYTES) break;
        const field = img ? `f${items.length}` : undefined;
        if (img && field) {
          form.append(field, new Blob([img as BlobPart], { type: mimeOfImage(r.image!) }), r.image!.split("/").pop());
          bytes += img.length;
        }
        items.push({ sku: r.sku, ...r.data, ...(field ? { image: field } : {}) });
        i++;
      }
      form.append("items", JSON.stringify(items));
      const res = await apiForm<{ results: ImportResult[] }>("/api/products/import", form);
      if (res.ok) out.push(...res.data.results);
      else out.push(...items.map((it) => ({ sku: String(it.sku), status: "error" as const, error: res.error })));
      setProgress({ done: i, total: toImport.length });
    }
    setResults(out);
    setStep("done");
    router.refresh();
  }

  if (step === "pick") {
    return (
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 md:grid-cols-2">
          <DropZone
            title="商品表格"
            hint="CSV 或 Excel（.xlsx），第一行是表头。识别 SKU、商品名称、类目、卖点、图片 这几列（也认货号、品名、分类等写法）"
            accept=".csv,.xlsx,.xlsm,.tsv,.txt,text/csv"
            files={table ? [table] : []}
            onFiles={(f) => setTable(f[0] ?? null)}
          />
          <DropZone
            title="商品图片"
            hint="zip 压缩包或直接多选图片。按 SKU 配图：文件名是 SKU（SKU-1023.jpg）、SKU 开头（SKU-1023_主图.jpg）或放在 SKU 命名的文件夹里"
            accept=".zip,image/png,image/jpeg,image/webp"
            multiple
            files={imageFiles}
            onFiles={setImageFiles}
          />
        </div>
        <p className="text-xs leading-relaxed text-fg-3">
          只传表格：新建或更新商品信息。只传图片：给已有商品补图或换图。
          已存在的 SKU 只更新表格里填了的列，空单元格保留原值。
          {cutoutEnabled ? "导入的图片会自动抠图。" : ""}
          <a
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(IMPORT_TEMPLATE_CSV)}`}
            download="商品导入模板.csv"
            className="ml-1 font-medium text-fg underline underline-offset-2 hover:opacity-80"
          >
            下载表格模板
          </a>
        </p>
        {error && (
          <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="button" disabled={(!table && imageFiles.length === 0) || parsing} onClick={parse} className={btnPrimary}>
            {parsing ? "解析中…" : "下一步：预览"}
          </button>
        </div>
      </div>
    );
  }

  if (step === "preview") {
    const visible = rows.filter((r) => show === "all" || r.action === show);
    return (
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {(
            [
              ["all", `全部 ${rows.length}`],
              ["create", `新建 ${counts.create}`],
              ["update", `更新 ${counts.update}`],
              ["unchanged", `不变 ${counts.unchanged}`],
              ["error", `有问题 ${counts.error}`],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={show === v}
              onClick={() => setShow(v)}
              className={`h-7 rounded-full px-3 font-medium transition-colors ${show === v ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover"}`}
            >
              {label}
            </button>
          ))}
          <span className="flex-1" />
          <span className="text-fg-3">
            配到图片 {counts.images} 张{unused ? `，${unused} 张没对上 SKU` : ""}
          </span>
        </div>

        {problems.length > 0 && (
          <details className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
            <summary className="cursor-pointer">{problems.length} 行不会导入（没填 SKU 或 SKU 重复）</summary>
            <ul className="mt-1.5 space-y-0.5">
              {problems.slice(0, 50).map((p, i) => (
                <li key={i}>
                  第 {p.line} 行{p.sku ? `（${p.sku}）` : ""}：{p.message}
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="max-h-[52vh] overflow-auto rounded-xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 z-10 bg-panel text-fg-3">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-medium">行</th>
                <th className="px-1 py-2 font-medium">图片</th>
                <th className="px-3 py-2 font-medium">SKU</th>
                <th className="px-3 py-2 font-medium">名称</th>
                <th className="px-3 py-2 font-medium">类目</th>
                <th className="px-3 py-2 font-medium">卖点</th>
                <th className="px-3 py-2 font-medium">结果</th>
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, SHOW_ROWS).map((r) => (
                <PreviewLine key={r.sku} row={r} image={r.image ? images.get(r.image) : undefined} />
              ))}
            </tbody>
          </table>
          {visible.length > SHOW_ROWS && <p className="px-3 py-2 text-center text-[11px] text-fg-3">只显示前 {SHOW_ROWS} 行，导入时包括全部</p>}
          {visible.length === 0 && <p className="px-3 py-6 text-center text-xs text-fg-3">没有这类商品</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {counts.update > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-fg-2">
              <input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} className="accent-[var(--cta-bg)]" />
              更新已存在的 {counts.update} 个商品（不勾选则只新建）
            </label>
          )}
          <span className="flex-1" />
          <button type="button" onClick={() => setStep("pick")} className={btnSecondary}>
            上一步
          </button>
          <button type="button" disabled={toImport.length === 0} onClick={start} className={btnPrimary}>
            导入 {toImport.length} 个商品
          </button>
        </div>
      </div>
    );
  }

  if (step === "importing") {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <div className="flex flex-col gap-4 py-4">
        <div className="text-[13px]">
          正在导入 {progress.done} / {progress.total}
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-chip" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={() => (cancelled.current = true)} className={btnSecondary}>
            停止（已导入的保留）
          </button>
        </div>
      </div>
    );
  }

  const created = results.filter((r) => r.status === "created").length;
  const updated = results.filter((r) => r.status === "updated").length;
  const failed = results.filter((r) => r.status === "error");
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px]" role="status">
        导入完成：新建 {created} 个，更新 {updated} 个{failed.length ? `，${failed.length} 个失败` : ""}。
        {cutoutEnabled && results.length > 0 && counts.images > 0 ? "带图片的商品已加入自动抠图队列。" : ""}
      </p>
      {failed.length > 0 && (
        <ul className="max-h-60 space-y-1 overflow-auto rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger">
          {failed.map((r) => (
            <li key={r.sku}>
              {r.sku}：{r.error}
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className={btnPrimary}>
          完成
        </button>
      </div>
    </div>
  );
}

function PreviewLine({ row: r, image }: { row: PreviewRow; image?: Uint8Array }) {
  const url = useObjectUrl(image, r.image);
  const old = r.existing;
  const cell = (next: string | undefined, prev: string | undefined | null) =>
    next === undefined ? <span className="text-fg-3">{prev || "—"}</span> : next !== (prev ?? "") && old ? <span className="text-accent-text">{next || "（清空）"}</span> : next || "—";
  return (
    <tr className="border-b border-line align-top last:border-0">
      <td className="px-3 py-2 text-fg-3 tabular-nums">{r.line}</td>
      <td className="px-1 py-1.5">
        <span className="checker relative block size-9 overflow-hidden rounded-md">
          {/* eslint-disable-next-line @next/next/no-img-element -- 本地预览 */}
          {url && <img src={url} alt="" className="absolute inset-0 size-full object-contain" />}
        </span>
      </td>
      <td className="px-3 py-2 font-medium whitespace-nowrap">{r.sku}</td>
      <td className="max-w-48 px-3 py-2">{cell(r.data.name, old?.name)}</td>
      <td className="px-3 py-2 whitespace-nowrap">{cell(r.data.category, old?.category)}</td>
      <td className="max-w-56 px-3 py-2">{cell(r.data.sellingPoints?.join("，"), old?.sellingPoints.join("，"))}</td>
      <td className="px-3 py-2">
        <span className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] whitespace-nowrap ${ACTION_TONE[r.action]}`}>
          {ACTION_LABEL[r.action]}
          {r.action === "update" && r.changes.length > 0 ? `：${r.changes.map((c) => FIELD_LABEL[c]).join("、")}` : ""}
        </span>
        {[...r.problems, ...r.notes].map((m, i) => (
          <div key={i} className={`mt-1 text-[11px] ${i < r.problems.length ? "text-danger" : "text-fg-3"}`}>
            {m}
          </div>
        ))}
      </td>
    </tr>
  );
}

function useObjectUrl(data: Uint8Array | undefined, name: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!data || !name) return;
    const u = URL.createObjectURL(new Blob([data as BlobPart], { type: mimeOfImage(name) }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [data, name]);
  return url;
}

function DropZone({
  title,
  hint,
  accept,
  multiple,
  files,
  onFiles,
}: {
  title: string;
  hint: string;
  accept: string;
  multiple?: boolean;
  files: File[];
  onFiles: (f: File[]) => void;
}) {
  const [over, setOver] = useState(false);
  const total = files.reduce((n, f) => n + f.size, 0);
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const list = [...e.dataTransfer.files];
        if (list.length) onFiles(multiple ? list : list.slice(0, 1));
      }}
      className={`flex cursor-pointer flex-col gap-2 rounded-xl border border-dashed p-4 transition-colors ${over ? "border-accent bg-accent-soft" : "border-border hover:border-fg-3"}`}
    >
      <span className="flex items-center gap-2 text-[13px] font-medium">
        <Icon name="upload" size={15} />
        {title}
      </span>
      <span className="text-xs leading-relaxed text-fg-3">{hint}</span>
      <span className="mt-1 text-xs text-fg-2">
        {files.length === 0
          ? "点击选择或拖到这里"
          : files.length === 1
            ? `${files[0]!.name}（${(total / 1024 / 1024).toFixed(1)}MB）`
            : `${files.length} 个文件（${(total / 1024 / 1024).toFixed(1)}MB）`}
      </span>
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        aria-label={title}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </label>
  );
}
