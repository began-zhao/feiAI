import "server-only";
import {
  EXPORT_PRESETS,
  ORIGINAL_PRESET,
  exportForPreset,
  exportOriginal,
  exportWithLayout,
  getLayout,
  getStorage,
  layoutComposer,
  presetFolder,
  productsForLayout,
  type ComposeProduct,
  type ExportOptions,
  type LayoutComposer,
} from "@feiai/core";
import { Zip, ZipPassThrough } from "fflate";

export interface ExportItem {
  /** 结果 id，作为隐式标识里的制作编号 */
  id: string;
  storageKey: string;
  /** 一级目录，一般是 SKU */
  folder: string;
  /** 文件名主体，同目录下重名会自动加序号 */
  base: string;
  /** 关联的商品，套用排版时用来填文字 */
  productId: string | null;
}

/** 去掉路径分隔符和控制字符，避免解压时写到目录外（zip slip）。 */
export function safeName(s: string): string {
  const cleaned = s
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/^\.+/, "_")
    .trim()
    .slice(0, 80);
  return cleaned || "_";
}

/**
 * 把一组图片按所选尺寸打包成 zip，边处理边输出：
 * 只选原图时是 `目录/名称-序号.ext`；选了平台尺寸时是 `目录/尺寸/名称-序号.jpg`。
 * 套用排版时，「原图」换成排版原尺寸的 PNG，平台尺寸按排版的图层约束重排，而不是缩放裁切。
 * 视频总是原样放在 `目录/名称-序号.mp4`。
 * pull 模式：下载方读完一块才处理下一张，内存里同时只有一张图。
 */
export async function exportZipResponse(filename: string, items: ExportItem[], opts: ExportOptions): Promise<Response> {
  const storage = getStorage();
  const presets = EXPORT_PRESETS.filter((p) => opts.presets.includes(p.id));
  const original = opts.presets.includes(ORIGINAL_PRESET);
  const onlyOriginal = original && presets.length === 0;

  // 套用排版：先加载好排版、字体和商品数据，出错（比如排版被删了）直接返回错误，不开始下载
  let layout: { composer: LayoutComposer; products: Map<string, ComposeProduct>; folder: string } | null = null;
  if (opts.layoutId) {
    const row = await getLayout(opts.layoutId);
    layout = {
      composer: await layoutComposer(row.doc),
      products: await productsForLayout(items.flatMap((it) => (it.productId ? [it.productId] : []))),
      folder: `排版 ${row.doc.width}x${row.doc.height}`,
    };
  }

  const seen = new Map<string, number>();
  const named = items.map((it) => {
    const key = `${safeName(it.folder)}/${safeName(it.base)}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...it, folder: safeName(it.folder), name: `${safeName(it.base)}-${n}` };
  });

  let zip: Zip;
  let next = 0;
  let ended = false;
  const add = (path: string, data: Buffer) => {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(new Uint8Array(data), true);
  };

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        zip = new Zip((err, chunk, final) => {
          if (err) return controller.error(err);
          controller.enqueue(chunk);
          if (final) controller.close();
        });
      },
      async pull() {
        while (next < named.length) {
          const it = named[next++]!;
          const file = await storage.get(it.storageKey);
          if (!file) continue;
          // 视频按原文件放在 SKU 目录下（生成时已经写好隐式标识），不处理尺寸和排版
          if (file.mime.startsWith("video/") || file.mime.startsWith("audio/")) {
            add(`${it.folder}/${it.name}.${it.storageKey.split(".").pop()}`, file.data);
            return;
          }
          const product = (it.productId && layout?.products.get(it.productId)) || null;
          if (original) {
            const out = layout ? await exportWithLayout(layout.composer, file, product, null, it.id) : await exportOriginal(file, it.id);
            const sub = layout ? layout.folder : "原图";
            add(onlyOriginal ? `${it.folder}/${it.name}.${out.ext}` : `${it.folder}/${sub}/${it.name}.${out.ext}`, out.data);
          }
          // 同一张图的各个尺寸并行处理（sharp 在线程池里跑，能用上多核）
          const outs = await Promise.all(
            presets.map((p) => (layout ? exportWithLayout(layout.composer, file, product, p, it.id) : exportForPreset(file, p, opts.fit, it.id))),
          );
          outs.forEach((out, k) => add(`${it.folder}/${presetFolder(presets[k]!)}/${it.name}.${out.ext}`, out.data));
          return;
        }
        if (!ended) {
          ended = true;
          zip.end();
        }
      },
    },
    { highWaterMark: 0 },
  );

  const name = `${safeName(filename)}.zip`;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="export.zip"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}
