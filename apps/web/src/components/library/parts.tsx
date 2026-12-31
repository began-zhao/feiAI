"use client";

import * as R from "@radix-ui/react-dialog";
import { Heart, Play, Search, X, ZoomIn, ZoomOut, Maximize2, Minimize2 } from "lucide-react";
import { useRef, useState, type KeyboardEventHandler, type ReactNode, type Ref } from "react";
import { useLibrary } from "./context";

export type DetailMotion = { motion?: "case" | "switch" | "skill"; origin?: string };

export function Modal({
  motion,
  origin,
  title,
  children,
  close,
  wide = false,
  width = 920,
  onKeyDown,
  onEscape,
}: DetailMotion & {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  width?: number;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  onEscape?: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  function dismiss() {
    if (!motion || !panel.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return close();
    if (closing) return;
    setClosing(true);
    const options = { duration: 170, easing: "ease-in", fill: "forwards" as const };
    backdrop.current?.animate({ opacity: [1, 0] }, options);
    panel.current.animate({ opacity: [1, 0], scale: [1, 0.96] }, options).onfinish = close;
  }
  return (
    <R.Root open onOpenChange={(v) => !v && dismiss()}>
      <R.Portal>
        <R.Overlay ref={backdrop} className={(motion === "switch" ? "" : "fade-in ") + "fixed inset-0 z-[60] bg-black/65 backdrop-blur-md"} />
        <R.Content
          ref={panel}
          data-motion={motion}
          inert={closing}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).focus({ preventScroll: true });
          }}
          onKeyDown={onKeyDown}
          onEscapeKeyDown={(e) => {
            if (!onEscape) return;
            e.preventDefault();
            onEscape();
          }}
          className={(motion ? "studio-detail " : "fade-in ") + "fixed top-1/2 left-1/2 z-[60] flex max-h-[94dvh] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[22px] border border-border-strong bg-panel text-fg shadow-float outline-none"}
          style={{ transformOrigin: origin, width: wide ? "min(94vw,1520px)" : "min(calc(100vw - 24px)," + width + "px)" }}
        >
          <header className={wide ? "sr-only" : "flex shrink-0 items-center justify-between border-b border-line px-5 py-3"}>
            <R.Title className="text-sm font-semibold">{title}</R.Title>
            {!wide && (
              <R.Close className="lib-icon" aria-label="关闭">
                <X />
              </R.Close>
            )}
          </header>
          <div className="thin-scroll min-h-0 overflow-auto">{children}</div>
        </R.Content>
      </R.Portal>
    </R.Root>
  );
}
export function SearchBox({ value, set, placeholder }: { value: string; set: (q: string) => void; placeholder: string }) {
  return (
    <label className="relative block min-w-0">
      <Search className="absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-fg-3" />
      <input
        className="lib-input !py-2 !pl-9"
        type="search"
        placeholder={placeholder}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </label>
  );
}
export function Favorite({ id }: { id: string }) {
  const { data, save } = useLibrary();
  const on = !!data?.hearts.includes(id);
  return (
    <button
      className="lib-icon"
      aria-label={on ? "取消收藏" : "收藏"}
      aria-pressed={on}
      onClick={() => void save({ type: "mark", kind: "hearts", id, on: !on })}
    >
      <Heart />
    </button>
  );
}
export function Cover({
  image,
  video,
  title,
  ratio = "4/3",
  children,
  open,
}: {
  image?: string;
  video?: string;
  title: string;
  ratio?: string;
  children?: ReactNode;
  open: (button: HTMLButtonElement) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  return (
    <div
      className="lib-card"
      style={{ aspectRatio: ratio }}
      onMouseEnter={() => {
        const v = ref.current;
        if (v) void v.play().catch(() => {});
      }}
      onMouseLeave={() => {
        const v = ref.current;
        if (v) {
          v.pause();
          v.currentTime = 0;
        }
      }}
    >
      <button className="absolute inset-0 size-full text-left" onClick={(e) => open(e.currentTarget)} aria-label={title}>
        {image ? (
          <img alt="" className="size-full object-cover" src={image} />
        ) : (
          <div className="grid size-full place-items-center bg-gradient-to-br from-stone-400 via-stone-600 to-neutral-900 p-6 text-center text-lg font-semibold text-white">
            {title}
          </div>
        )}
        {video && (
          <>
            <video
              ref={ref}
              className="absolute inset-0 size-full object-cover"
              src={video}
              poster={image}
              muted
              playsInline
              loop
              preload="none"
            />
            <span className="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[11px] text-white">
              <Play className="size-3 fill-current" />
              视频
            </span>
          </>
        )}
      </button>
      {children}
    </div>
  );
}
export function Viewer({
  audio,
  motion,
  origin,
  image,
  video,
  title,
  close,
  children,
  move,
  startImmersive = false,
  videoRef,
  overlay,
  cancelMark,
}: DetailMotion & {
  image: string;
  video?: string;
  title: string;
  close: () => void;
  children: ReactNode;
  move?: (n: number, immersive: boolean) => void;
  startImmersive?: boolean;
  audio?:string;
  videoRef?: Ref<HTMLMediaElement>;
  overlay?: ReactNode;
  cancelMark?: () => void;
}) {
  const [ratio, setRatio] = useState(0);
  const [scale, setScale] = useState(1);
  const [full, setFull] = useState(startImmersive);
  return (
    <Modal
      motion={motion}
      origin={origin}
      title={title}
      close={close}
      wide
      onEscape={cancelMark ?? (full ? () => setFull(false) : undefined)}
      onKeyDown={(e) => {
        const target = e.target as HTMLElement;
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.shiftKey ||
          target.closest('[role="dialog"]') !== e.currentTarget ||
          target.isContentEditable ||
          target.closest('input,textarea,select,video,[role="slider"],[role="combobox"],[role="listbox"]')
        )
          return;
        if (e.key === " " && !target.closest("button,a,summary")) {
          e.preventDefault();
          const player = e.currentTarget.querySelector("video");
          if (!player) close();
          else if (player.paused) void player.play().catch(() => {});
          else player.pause();
          return;
        }
        if (e.key.toLowerCase() === "i") {
          e.preventDefault();
          setFull(!full);
          return;
        }
        if (!move || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        move(e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1, full);
      }}
    >
      <div className={"lib-viewer" + (full ? " immersive" : "")}>
        <section className="relative min-w-0 overflow-hidden bg-black/45">
          <div className="thin-scroll relative grid size-full overflow-auto">
            {audio?<audio ref={videoRef as Ref<HTMLAudioElement>} key={audio} src={audio} controls/>:video ? (
              <video
                ref={videoRef as Ref<HTMLVideoElement>}
                src={video}
                poster={image}
                muted
                playsInline
                controls
                autoPlay
                loop
                className="absolute inset-0 size-full object-contain"
              />
            ) : (
              <div
                className="absolute grid place-items-center"
                style={{ width: scale * 100 + "%", height: scale * 100 + "%", containerType: "size" }}
              >
                <img
                  src={image}
                  alt={title}
                  className="absolute inset-0 size-full max-w-none object-contain"
                  onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
                />
                {!!ratio && overlay && !full && (
                  <div
                    className="pointer-events-none relative"
                    style={{ width: "min(100cqw, " + 100 * ratio + "cqh)", aspectRatio: ratio }}
                  >
                    {overlay}
                  </div>
                )}
              </div>
            )}
          </div>
          {cancelMark && !full && (
            <span className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-xs whitespace-nowrap text-white backdrop-blur">
              在画面上点击要讨论的位置
            </span>
          )}
          <R.Close className="lib-icon absolute top-4 left-4" aria-label="关闭">
            <X />
          </R.Close>
          <div className="absolute top-4 right-4 flex items-center gap-1 rounded-full bg-black/45 text-xs text-white backdrop-blur">
            {!video && !audio && (
              <>
                <button className="lib-icon" aria-label="缩小" onClick={() => setScale(Math.max(1, scale - 0.25))}>
                  <ZoomOut />
                </button>
                <button className="w-12" onClick={() => setScale(1)}>
                  {scale * 100}%
                </button>
                <button className="lib-icon" aria-label="放大" onClick={() => setScale(Math.min(3, scale + 0.25))}>
                  <ZoomIn />
                </button>
              </>
            )}
            <button className="lib-icon" aria-label={full ? "显示详情" : "沉浸浏览"} onClick={() => setFull(!full)}>
              {full ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
          {move && (
            <div className="absolute top-1/2 right-4 flex -translate-y-1/2 flex-col gap-2">
              <button className="lib-icon" aria-label="上一个" onClick={() => move(-1, full)}>
                ↑
              </button>
              <button className="lib-icon" aria-label="下一个" onClick={() => move(1, full)}>
                ↓
              </button>
            </div>
          )}
        </section>
        {children}
      </div>
    </Modal>
  );
}
