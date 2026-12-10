"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/icon";
import { ErrorNote } from "@/components/ui";
import { apiForm, fileForm } from "@/lib/client";

export interface RecentImage {
  id: string;
  url: string;
  width: number;
  height: number;
}

/** 编辑页没有指定图片时：上传一张，或者从最近生成的图里选。 */
export function SourcePicker({ missing, recent }: { missing: boolean; recent: RecentImage[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(missing ? "图片不存在，或者没有权限编辑" : null);

  async function upload(file: File) {
    if (file.size > 10 * 1024 * 1024) return setError("图片不能超过 10MB");
    setBusy(true);
    setError(null);
    const res = await apiForm<{ id: string }>("/api/uploads", fileForm("file", file));
    setBusy(false);
    if (!res.ok) return setError(res.error);
    router.push(`/edit?src=upload:${res.data.id}`);
  }

  return (
    <main className="min-w-0 flex-1 px-7 py-6 pb-24 max-sm:px-4">
      <h1 className="text-[22px] font-semibold tracking-tight">图片编辑</h1>
      <p className="mt-1 text-[13px] text-fg-3">消除杂物、局部重绘、扩图、高清放大、一句话改图、去文字和抠图。也可以在作品库、商品库里直接打开一张图编辑。</p>

      <div className="mt-6 max-w-[880px]">
        <ErrorNote>{error}</ErrorNote>
        <label
          className={`mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-card px-6 py-12 text-center transition-colors hover:border-accent ${busy ? "pointer-events-none opacity-60" : ""}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) void upload(f);
          }}
        >
          <Icon name="upload" size={22} className="text-fg-2" />
          <span className="text-sm font-medium">{busy ? "上传中…" : "上传一张图片"}</span>
          <span className="text-xs text-fg-3">点击选择或拖到这里，PNG / JPG / WebP，10MB 以内</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            aria-label="上传要编辑的图片"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload(f);
              e.target.value = "";
            }}
          />
        </label>

        {recent.length > 0 && (
          <section className="mt-8">
            <div className="mb-3 flex items-center">
              <h2 className="flex-1 text-[13px] font-semibold">最近生成的图</h2>
              <Link href="/assets" className="text-xs text-fg-3 hover:text-fg">
                去作品库找更多
              </Link>
            </div>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">
              {recent.map((r) => (
                <li key={r.id}>
                  <Link href={`/edit?src=result:${r.id}`} className="checker block aspect-square overflow-hidden rounded-xl border border-line hover:border-accent" aria-label="编辑这张图">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={r.url} alt="" loading="lazy" className="size-full object-contain" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
