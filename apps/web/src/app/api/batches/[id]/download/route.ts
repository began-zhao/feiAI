import { extForMime, getStorage, pickedFiles } from "@feiai/core";
import { Zip, ZipPassThrough } from "fflate";
import { z } from "zod";
import { HttpError, route } from "@/lib/http";
import { apiUser } from "@/lib/session";

type Ctx = { params: Promise<{ id: string }> };

/** 文件名里去掉路径分隔符和控制字符，避免 zip 解压时写到目录外（zip slip）。 */
function safeName(s: string): string {
  const cleaned = s
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "_")
    .replace(/^\.+/, "_")
    .trim()
    .slice(0, 80);
  return cleaned || "_";
}

/**
 * 把批次里勾选的图片按 SKU 打包：`{SKU}/{模板名}-{序号}.{扩展名}`。
 * 图片本身已经压缩过，用 store 模式边读边写，不在内存里攒整个 zip。
 */
export const GET = route(async (_req: Request, { params }: Ctx) => {
  const user = await apiUser();
  const id = z.uuid("无效的 id").parse((await params).id);
  const { batch, files } = await pickedFiles(user.id, id);
  if (files.length === 0) throw new HttpError(400, "还没有勾选任何图片");

  const storage = getStorage();
  const seen = new Map<string, number>();
  const entries = files.map((f) => {
    const base = `${safeName(f.sku)}/${safeName(f.templateName)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { path: `${base}-${n}.${f.mime ? extForMime(f.mime) : "png"}`, key: f.storageKey };
  });

  // pull 模式：下载方读一块才读下一张图，内存里最多只有一张图
  let zip: Zip;
  let next = 0;
  let ended = false;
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
        while (next < entries.length) {
          const e = entries[next++]!;
          const file = await storage.get(e.key);
          if (!file) continue;
          const entry = new ZipPassThrough(e.path);
          zip.add(entry);
          entry.push(new Uint8Array(file.data), true);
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

  const filename = `${safeName(batch.name)}.zip`;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="batch.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store",
    },
  });
});
