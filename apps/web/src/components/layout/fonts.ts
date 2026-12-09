"use client";

import { woffToSfnt, type FontLike, type FontStore } from "@feiai/core/layout";
import { unzlibSync } from "fflate";
import * as fontkit from "fontkit";
import { useEffect, useMemo, useState } from "react";

/**
 * 浏览器里加载排版字体：下载 WOFF → 解压成 OTF → fontkit 解析。
 * 和服务端用同一份字体文件，所以编辑器里的效果就是导出的效果。整个页面共享一份缓存。
 * 解压用 fflate（同步，一个字体约 20ms）；DecompressionStream 逐表异步解压反而要一秒多。
 */
const cache = new Map<string, Promise<FontLike>>();

function load(file: string): Promise<FontLike> {
  let p = cache.get(file);
  if (!p) {
    p = (async () => {
      const res = await fetch(`/api/fonts/${encodeURIComponent(file)}`);
      if (!res.ok) throw new Error(`字体加载失败（${res.status}）`);
      const sfnt = await woffToSfnt(new Uint8Array(await res.arrayBuffer()), (d) => unzlibSync(d));
      return fontkit.create(sfnt as unknown as Buffer) as unknown as FontLike;
    })();
    cache.set(file, p);
    p.catch(() => cache.delete(file));
  }
  return p;
}

/** 加载一组字体。已经加载好的立即可用，其余加载完成后触发重新渲染。 */
export function useFontStore(files: string[]): { store: FontStore; loading: boolean; error: string | null } {
  const key = [...new Set(files)].sort().join("|");
  const [loaded, setLoaded] = useState<Map<string, FontLike>>(() => new Map());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    for (const f of key ? key.split("|") : []) {
      if (loaded.has(f)) continue;
      load(f).then(
        (font) => alive && setLoaded((m) => (m.has(f) ? m : new Map(m).set(f, font))),
        (err: Error) => alive && setError(err.message),
      );
    }
    return () => {
      alive = false;
    };
  }, [key, loaded]);

  const store = useMemo<FontStore>(() => ({ get: (f) => loaded.get(f) }), [loaded]);
  const loading = key ? key.split("|").some((f) => !loaded.has(f)) : false;
  return { store, loading, error };
}
