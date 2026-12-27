import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { surface } from "./raster";

export function frameSample(image: HTMLImageElement | HTMLVideoElement) {
  const [w, h] = image instanceof HTMLVideoElement ? [image.videoWidth, image.videoHeight] : [image.naturalWidth, image.naturalHeight];
  const k = Math.min(1, 768 / Math.max(w, h));
  const ctx = surface(Math.round(w * k), Math.round(h * k));
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.canvas.toDataURL("image/jpeg", 0.78);
}
type Channel = { model: string | null; price?: string };
export function Vision({ frames, apply }: { frames?: () => Promise<string[]>; apply?: (text: string) => void }) {
  const [channel, set] = useState<Channel>();
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  useEffect(() => {
    void api<Channel>("/api/vision").then((r) => set(r.ok ? r.data : { model: null }));
  }, []);
  if (!channel) return null;
  if (!frames)
    return (
      <details className="rounded-xl border border-line px-4 py-3 text-xs">
        <summary className="cursor-pointer">视觉理解 · {channel.model ?? "未配置"}</summary>
        <p className="mt-2 text-fg-3">
          {channel.model
            ? channel.price + " · 渠道独立结算"
            : "在服务端配置 VISION_CHAT_URL、VISION_API_KEY、VISION_MODEL 和 VISION_PRICE 后重启。演示站只使用本地分析。"}
        </p>
      </details>
    );
  if (!channel.model) return <p className="text-xs text-fg-3">本地分析 · 0 点　视觉理解未配置</p>;
  return (
    <div className="space-y-2 text-xs">
      <p>
        本地分析 · 0 点　{channel.model} · {channel.price}，渠道独立结算
      </p>
      <button
        className="lib-btn"
        disabled={busy}
        onClick={async () => {
          lock(true);
          warn("");
          try {
            const r = await api<{ text: string }>("/api/vision", { body: { ...channel, frames: await frames() } });
            if (!r.ok) throw Error(r.error);
            apply?.(r.data.text);
          } catch (e) {
            warn((e as Error).message);
          } finally {
            lock(false);
          }
        }}
      >
        {busy ? "正在分析…" : "发送画面到模型并重建提示词"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
