"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icon";

export function formatDuration(ms: number | null | undefined): string {
  if (!ms) return "";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * 视频缩略图：平时显示封面，鼠标移上去（或获得焦点）时静音循环播放。
 * 没有封面时预加载元数据，浏览器会显示第一帧。
 * 外层带 data-video-hover 时按外层的悬停播放（上面盖着按钮也不会停）。
 */
export function VideoTile({
  url,
  posterUrl,
  durationMs,
  label,
  className = "",
  fit = "cover",
}: {
  url: string;
  posterUrl: string | null;
  durationMs: number | null;
  label: string;
  className?: string;
  fit?: "cover" | "contain";
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const target = box.current?.closest<HTMLElement>("[data-video-hover]") ?? box.current;
    if (!target) return;
    const start = () => {
      ref.current?.play().then(
        () => setPlaying(true),
        () => setPlaying(false),
      );
    };
    const stop = () => {
      const v = ref.current;
      if (!v) return;
      v.pause();
      v.currentTime = 0;
      setPlaying(false);
    };
    target.addEventListener("mouseenter", start);
    target.addEventListener("mouseleave", stop);
    target.addEventListener("focusin", start);
    target.addEventListener("focusout", stop);
    return () => {
      target.removeEventListener("mouseenter", start);
      target.removeEventListener("mouseleave", stop);
      target.removeEventListener("focusin", start);
      target.removeEventListener("focusout", stop);
    };
  }, []);

  return (
    <div ref={box} className={`relative ${className}`}>
      <video
        ref={ref}
        src={url}
        poster={posterUrl ?? undefined}
        preload={posterUrl ? "none" : "metadata"}
        muted
        loop
        playsInline
        aria-label={label}
        className={`size-full ${fit === "cover" ? "object-cover" : "object-contain"}`}
      />
      {!playing && (
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="grid size-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm">
            <Icon name="play" size={16} />
          </span>
        </span>
      )}
      {durationMs ? (
        <span
          className={`pointer-events-none absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs tabular-nums transition-opacity duration-150 ${
            playing ? "opacity-0" : "group-hover:opacity-0"
          }`}
        >
          {formatDuration(durationMs)}
        </span>
      ) : null}
    </div>
  );
}
