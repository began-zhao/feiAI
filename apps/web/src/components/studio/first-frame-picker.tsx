"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import type { AssetView, ProductView } from "@/lib/types";
import { Icon } from "../icon";

/** 首帧：商品原图，或者作品库里这个商品的图 / 自己上传的图。 */
export type FirstFrame =
  | { kind: "product"; url: string }
  | { kind: "result" | "upload"; id: string; url: string };

type Ratio = "1:1" | "3:4" | "9:16" | "16:9";
const RATIO_VALUES: Record<Ratio, number> = { "1:1": 1, "3:4": 3 / 4, "9:16": 9 / 16, "16:9": 16 / 9 };

/** 和图片宽高比最接近的视频比例。 */
export function nearestRatio(w: number, h: number): Ratio {
  const r = Math.log(w / h);
  return (Object.keys(RATIO_VALUES) as Ratio[]).reduce((best, k) =>
    Math.abs(Math.log(RATIO_VALUES[k]) - r) < Math.abs(Math.log(RATIO_VALUES[best]) - r) ? k : best,
  );
}

const MAX_RECENT = 11;
const keyOf = (f: FirstFrame) => (f.kind === "product" ? `product:${f.url}` : `${f.kind}:${f.id}`);

export function FirstFramePicker({
  product,
  value,
  ratio,
  onChange,
}: {
  product: ProductView | undefined;
  value: FirstFrame | null;
  ratio: Ratio;
  /** size：图片的原始宽高，用来自动选比例 */
  onChange: (f: FirstFrame | null, size?: { w: number; h: number }) => void;
}) {
  const [recent, setRecent] = useState<AssetView[]>([]);
  const [uploads, setUploads] = useState<FirstFrame[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const productUrl = product?.originalUrl ?? product?.imageUrl ?? null;
  const sizes = useRef(new Map<string, { w: number; h: number }>());

  // 换商品时：拉取作品库里这个商品最近的图。商品没有图片时，默认用最近的一张做首帧
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });
  useEffect(() => {
    setRecent([]);
    if (!product) return;
    let alive = true;
    api<{ items: AssetView[] }>(`/api/assets?scope=team&media=image&q=${encodeURIComponent(product.sku)}`).then((res) => {
      if (!alive || !res.ok) return;
      const items = res.data.items.filter((a) => a.sku === product.sku).slice(0, MAX_RECENT);
      for (const a of items) if (a.width && a.height) sizes.current.set(`result:${a.id}`, { w: a.width, h: a.height });
      setRecent(items);
      const first = items[0];
      if (first && !latest.current.value) {
        const f: FirstFrame = { kind: "result", id: first.id, url: first.url };
        latest.current.onChange(f, sizes.current.get(keyOf(f)));
      }
    });
    return () => {
      alive = false;
    };
  }, [product]);

  const options: FirstFrame[] = [
    ...(productUrl ? [{ kind: "product" as const, url: productUrl }] : []),
    ...uploads,
    ...recent.map((a) => ({ kind: "result" as const, id: a.id, url: a.url })),
  ];
  const pick = (f: FirstFrame) => onChange(f, sizes.current.get(keyOf(f)));

  async function upload(file: File) {
    setError(null);
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/uploads", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { id?: string; url?: string; width?: number; height?: number; error?: string };
      if (!res.ok || !data.id || !data.url) {
        setError(data.error ?? "上传失败");
        return;
      }
      const f: FirstFrame = { kind: "upload", id: data.id, url: data.url };
      if (data.width && data.height) sizes.current.set(keyOf(f), { w: data.width, h: data.height });
      setUploads((u) => [f, ...u]);
      pick(f);
    } finally {
      setUploading(false);
    }
  }

  const selected = value ? keyOf(value) : null;
  return (
    <div className="flex flex-col gap-2.5">
      {/* 按所选比例居中裁切后的样子，和实际送给模型的首帧一致 */}
      <div className="grid place-items-center rounded-[10px] border border-border bg-[repeating-conic-gradient(var(--color-hover)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-2">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
          <img
            src={value.url}
            alt="首帧预览"
            className="max-h-44 max-w-full rounded-md bg-white object-cover"
            style={{ aspectRatio: ratio.replace(":", " / "), width: RATIO_VALUES[ratio] >= 1 ? "100%" : undefined, height: RATIO_VALUES[ratio] < 1 ? "11rem" : undefined }}
          />
        ) : (
          <div className="grid h-28 place-items-center text-xs text-fg-3">{product ? "这个商品还没有图片，请上传首帧" : "先选择商品"}</div>
        )}
      </div>
      <div role="radiogroup" aria-label="首帧图片" className="grid grid-cols-6 gap-1.5">
        {options.map((f) => {
          const k = keyOf(f);
          const label = f.kind === "product" ? "商品原图" : f.kind === "upload" ? "上传的图" : "作品库的图";
          return (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={k === selected}
              title={label}
              aria-label={label}
              onClick={() => pick(f)}
              className={`relative aspect-square overflow-hidden rounded-md bg-card outline-2 outline-offset-1 transition-[outline-color] duration-150 ${
                k === selected ? "outline-accent" : "outline-transparent hover:outline-border"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files */}
              <img
                src={f.url}
                alt=""
                className="size-full object-cover"
                onLoad={(e) => sizes.current.set(k, { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              />
              {f.kind === "product" && (
                <span className="absolute inset-x-0 bottom-0 bg-black/55 py-px text-center text-[9.5px] text-white">商品图</span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          aria-label="上传首帧图片"
          title="上传图片"
          className="grid aspect-square place-items-center rounded-md border border-dashed border-border text-fg-2 hover:border-fg-3 hover:text-fg disabled:opacity-50"
        >
          {uploading ? <span className="text-[10px]">上传中</span> : <Icon name="plus" size={16} />}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </div>
      <p className="text-[11.5px] leading-relaxed text-fg-3">
        {error ? <span className="text-danger">{error}</span> : "用场景图做首帧效果最好：先在「场景图」里出图，它会出现在这里。"}
      </p>
    </div>
  );
}
