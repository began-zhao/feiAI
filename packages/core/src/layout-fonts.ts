/**
 * 排版字体（服务端）：字体文件放在 FONT_DIR（默认 data/fonts），第一次用到时自动下载，
 * 也可以提前执行 pnpm fonts:download。下载源依次是 FONT_BASE_URL（自建镜像，可选）、jsDelivr、npmmirror。
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fromRoot, loadRootEnv } from "@feiai/db";
import { allFontFiles, familyOfFile, woffToSfnt, type FontLike, type FontStore } from "./layout";

export function fontDir(): string {
  loadRootEnv();
  return fromRoot(process.env.FONT_DIR?.trim() || "./data/fonts");
}

export function isFontFile(file: string): boolean {
  return allFontFiles().includes(file);
}

function sources(file: string): string[] {
  const fam = familyOfFile(file)!;
  const own = process.env.FONT_BASE_URL?.trim().replace(/\/+$/, "");
  return [
    ...(own ? [`${own}/${file}`] : []),
    `https://cdn.jsdelivr.net/npm/@fontsource/${fam.pkg}@${fam.version}/files/${file}`,
    `https://registry.npmmirror.com/@fontsource/${fam.pkg}/${fam.version}/files/files/${file}`,
  ];
}

async function download(file: string): Promise<Buffer> {
  const errors: string[] = [];
  for (const url of sources(file)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = Buffer.from(await res.arrayBuffer());
      if (data.subarray(0, 4).toString("latin1") !== "wOFF") throw new Error("不是 WOFF 文件");
      return data;
    } catch (err) {
      errors.push(`${new URL(url).host}: ${(err as Error).message}`);
    }
  }
  throw new Error(`字体 ${file} 下载失败（${errors.join("；")}）。可以手动下载后放到 ${fontDir()}`);
}

const inflight = new Map<string, Promise<Buffer>>();

/** 读取字体文件，本地没有就下载。同一个文件同时只下载一次。 */
export function fontData(file: string): Promise<Buffer> {
  if (!isFontFile(file)) return Promise.reject(new Error(`未知字体：${file}`));
  let p = inflight.get(file);
  if (!p) {
    p = (async () => {
      const path = join(fontDir(), file);
      try {
        return await readFile(path);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      }
      const data = await download(file);
      await mkdir(fontDir(), { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, data);
      await rename(tmp, path);
      return data;
    })().finally(() => inflight.delete(file));
    inflight.set(file, p);
  }
  return p;
}

const parsed = new Map<string, Promise<FontLike>>();

async function parse(file: string): Promise<FontLike> {
  const fontkit = await import("fontkit");
  const { inflateSync } = await import("node:zlib");
  const sfnt = await woffToSfnt(await fontData(file), (d) => inflateSync(d));
  const font = fontkit.create(Buffer.from(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength));
  if ("fonts" in font) throw new Error(`${file} 是字体集合，不支持`);
  return font as unknown as FontLike;
}

/** 加载一组字体，返回排版用的字体表。解压后的字体常驻内存（每个约 2.5MB，字形按需解析）。 */
export async function serverFontStore(files: string[]): Promise<FontStore> {
  const map = new Map<string, FontLike>();
  await Promise.all(
    files.map(async (f) => {
      let p = parsed.get(f);
      if (!p) {
        p = parse(f);
        parsed.set(f, p);
        p.catch(() => parsed.delete(f));
      }
      map.set(f, await p);
    }),
  );
  return { get: (f) => map.get(f) };
}
