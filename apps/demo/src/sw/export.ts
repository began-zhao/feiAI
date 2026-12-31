/**
 * 打包下载，对应 apps/web/src/lib/export-zip.ts：目录结构、命名、尺寸和排版规则一致，
 * 区别是缩放在浏览器里做（OffscreenCanvas），套用排版输出 SVG，并附一份说明。
 */
import { EXPORT_PRESETS, ORIGINAL_PRESET, presetFolder, type ExportFit, type ExportPreset } from "@feiai/core/shared";
import type { LayoutDoc } from "@feiai/core/layout";
import { Zip, ZipPassThrough } from "fflate";
import { readFile } from "./files";
import { composeProduct, layoutComposer } from "./layout";
import { getLayout, type FileItem } from "./logic";
import type { DemoState } from "./store";

export function safeName(s: string): string {
  const cleaned = s
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/^\.+/, "_")
    .trim()
    .slice(0, 80);
  return cleaned || "_";
}

const NOTE = `这是 feiAI 演示站导出的文件。

· 图片是预置的示例结果，不是这次实时生成的。
· 平台尺寸是在浏览器里缩放的；正式部署的 feiAI 在服务端处理，并会在每个文件里写入
  《人工智能生成合成内容标识办法》要求的隐式标识（XMP 元数据），这里的缩放图没有。
· 套用排版的结果在演示站里是 SVG（文字已转成路径），正式版输出 PNG / JPEG。

部署自己的 feiAI：https://github.com/began-zhao/feiAI
`;

async function resize(src: Blob, p: ExportPreset, fit: ExportFit): Promise<Blob> {
  const bmp = await createImageBitmap(src);
  const k = fit === "cover" ? Math.max(p.width / bmp.width, p.height / bmp.height) : Math.min(p.width / bmp.width, p.height / bmp.height);
  const w = bmp.width * k;
  const h = bmp.height * k;
  const canvas = new OffscreenCanvas(p.width, p.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, p.width, p.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, (p.width - w) / 2, (p.height - h) / 2, w, h);
  bmp.close();
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
}

const extOf = (key: string) => key.split(".").pop() ?? "bin";

export async function exportZip(
  s: DemoState,
  filename: string,
  items: FileItem[],
  opts: { presets: string[]; fit: ExportFit; layoutId?: string },
): Promise<Response> {
  const presets = EXPORT_PRESETS.filter((p) => opts.presets.includes(p.id));
  const original = opts.presets.includes(ORIGINAL_PRESET);
  const onlyOriginal = original && presets.length === 0;

  let layout: { composer: Awaited<ReturnType<typeof layoutComposer>>; folder: string } | null = null;
  if (opts.layoutId) {
    const row = getLayout(s, opts.layoutId);
    const doc = row.doc as LayoutDoc;
    layout = { composer: await layoutComposer(s, doc), folder: `排版 ${doc.width}x${doc.height}` };
  }
  const products = new Map(s.data.products.map((p) => [p.id, p]));

  const seen = new Map<string, number>();
  const named = items.map((it) => {
    const key = `${safeName(it.folder)}/${safeName(it.base)}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...it, folder: safeName(it.folder), name: `${safeName(it.base)}-${n}` };
  });

  const enc = new TextEncoder();
  let zip!: Zip;
  let next = 0;
  let ended = false;
  const add = async (path: string, data: Blob | Uint8Array | string) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(bytes, true);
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
        if (next === 0) await add("说明.txt", NOTE);
        while (next < named.length) {
          const it = named[next++]!;
          const file = await readFile(it.storageKey).catch(() => null);
          if (!file) continue;
          if (file.type.startsWith("video/") || /\.(mp4|webm|weba|mov|wav)$/i.test(it.storageKey)) {
            await add(`${it.folder}/${it.name}.${extOf(it.storageKey)}`, file);
            return;
          }
          const product = layout ? composeProduct(it.productId ? products.get(it.productId) : undefined) : null;
          if (original) {
            if (layout) {
              const svg = await layout.composer.compose({ main: file, product });
              await add(`${it.folder}/${layout.folder}/${it.name}.svg`, svg);
            } else {
              await add(onlyOriginal ? `${it.folder}/${it.name}.${extOf(it.storageKey)}` : `${it.folder}/原图/${it.name}.${extOf(it.storageKey)}`, file);
            }
          }
          for (const p of presets) {
            if (layout) {
              const svg = await layout.composer.compose({ main: file, product, width: p.width, height: p.height });
              await add(`${it.folder}/${presetFolder(p)}/${it.name}.svg`, svg);
            } else {
              await add(`${it.folder}/${presetFolder(p)}/${it.name}.jpg`, await resize(file, p, opts.fit));
            }
          }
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
