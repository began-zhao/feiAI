import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Viewport } from "@xyflow/react";
import {
  AudioLines,
  Check,
  Ellipsis,
  Focus,
  Gauge,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  Volume2,
  X,
} from "lucide-react";
import type { AudioData, FlowNode } from "../graph";
import type { ResultView } from "@/lib/types";
import { clamp, round, takePlayback } from "./media";
import { Range } from "./audio";
import { Wave } from "./editor";

export type SoundTool = "修剪" | "波形" | "音量" | "变速" | "淡变" | "更多" | "关联成片";
type Props = {
  node: FlowNode & { type: "audio" };
  nodes: FlowNode[];
  asset?: ResultView;
  films: FlowNode[];
  stage: { w: number; h: number };
  viewport: Viewport;
  tool?: SoundTool;
  editing: boolean;
  children: ReactNode;
  change: (patch: Partial<AudioData>) => void;
  open: (tool?: SoundTool) => void;
  close: () => void;
  locate: (id?: string) => void;
  more: (x: number, y: number) => void;
};

export function SoundDock({
  node,
  nodes,
  asset,
  films,
  stage,
  viewport,
  tool,
  editing,
  children,
  open,
  close,
  change,
  locate,
  more,
}: Props) {
  const { data } = node;
  const body = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ h: 0, w: 418 });
  const [cut, trim] = useState({ from: 0, to: 0 });
  const [playing, play] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const backup = useRef(data);
  const total = Math.max(0.1, round((asset?.durationMs ?? 0) / 1000 || data.offset + data.length * data.speed));
  const cutting = tool === "修剪" || tool === "波形";
  const back = () => (tool && editing ? open() : close());
  useLayoutEffect(() => {
    const el = body.current,
      head = bar.current;
    if (!el) return;
    const sync = () => {
      const scroll = el.querySelector<HTMLElement>(".fm-panel:not([hidden]) .fm-scroll");
      const w = head?.offsetWidth ?? 418;
      const h = Math.min(490, el.offsetHeight + (scroll ? scroll.scrollHeight - scroll.clientHeight : 0));
      resize((s) => (s.h === h && s.w === w ? s : { h, w }));
    };
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    if (head) observer.observe(head);
    sync();
    return () => observer.disconnect();
  }, [!!asset, tool, editing]);
  useLayoutEffect(() => {
    backup.current = data;
    trim({ from: data.offset, to: Math.min(total, round(data.offset + data.length * data.speed)) });
    play(false);
  }, [tool, asset?.id]);
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape" && tool) {
        event.preventDefault();
        event.stopImmediatePropagation();
        back();
      }
    };
    const stop = () => audio.current?.pause();
    window.addEventListener("keydown", dismiss, true);
    window.addEventListener("feiai:stop-preview", stop);
    return () => {
      window.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("feiai:stop-preview", stop);
    };
  });
  const { zoom: z } = viewport;
  const left = node.position.x * z + viewport.x,
    top = node.position.y * z + viewport.y;
  const right = left + (node.measured?.width ?? 250) * z,
    bottom = top + (node.measured?.height ?? 115) * z;
  const cx = (left + right) / 2,
    minX = stage.w < 580 ? 8 : 74,
    maxX = stage.w - 14,
    maxY = stage.h - 62;
  const visibility = right < 0 || left > stage.w || bottom < 0 || top > stage.h ? "hidden" : "visible";
  const width = Math.min(tool && !cutting ? 354 : 466, maxX - minX);
  const above = top >= 126 || bottom + 54 > maxY;
  const barTop = clamp(above ? top - 53 : bottom + 10, 68, maxY - 44);
  const barLeft = clamp(cx - size.w / 2, minX, maxX - size.w);
  const start = above && asset ? barTop : top,
    end = !above && asset ? barTop + 44 : bottom;
  const x = clamp(cx - width / 2, minX, maxX - width);
  const slots = [
    { x, y: end + 12, space: maxY - end - 12 },
    { x, y: Math.max(68, start - size.h - 12), space: start - 80 },
    { x: Math.max(right, asset ? barLeft + size.w : right) + 14, y: top, space: maxY - 68 },
    { x: Math.min(left, asset ? barLeft : left) - width - 14, y: top, space: maxY - 68 },
  ].filter((p) => p.x >= minX && p.x + width <= maxX + 1 && p.space >= Math.min(112, size.h));
  const positions = slots
    .map((p, i) => {
      const h = Math.min(size.h, p.space);
      const y = clamp(p.y, 68, maxY - h);
      let cost = (size.h - h) * width + i * 1200;
      for (const n of nodes) {
        if (n.id === node.id || n.hidden) continue;
        const nx = n.position.x * z + viewport.x,
          ny = n.position.y * z + viewport.y;
        const overlapX = Math.min(p.x + width, nx + (n.measured?.width ?? 236) * z) - Math.max(p.x, nx);
        const overlapY = Math.min(y + h, ny + (n.measured?.height ?? 150) * z) - Math.max(y, ny);
        cost += Math.max(0, overlapX) * Math.max(0, overlapY) * 0.45;
      }
      return { left: p.x, top: y, maxHeight: p.space, cost };
    })
    .sort((a, b) => a.cost - b.cost);
  const pos = positions[0];
  const toggle = (next: SoundTool) => (tool === next ? back() : open(next));
  const speed = (value: number) =>
    change({ speed: value, length: clamp(round((backup.current.length * backup.current.speed) / value), 0.1, 120) });
  const third = data.role === "配乐" ? "淡变" : "变速";
  const startCut = (v: number) => trim({ ...cut, from: round(Math.max(0, Math.min(cut.to - 0.1 * data.speed, v))) });
  const endCut = (v: number) =>
    trim({ ...cut, to: round(Math.min(total, cut.from + 120 * data.speed, Math.max(cut.from + 0.1 * data.speed, v))) });
  return (
    <>
      {asset && (
        <div
          ref={bar}
          className="fm fm-soundbar glass-sm"
          style={{ visibility, left: barLeft, top: barTop, maxWidth: maxX - minX }}
        >
          <button aria-pressed={cutting} onClick={() => (cutting ? back() : open("修剪"))}>
            <Scissors />
            修剪
          </button>
          <button aria-pressed={tool === "音量"} onClick={() => toggle("音量")}>
            <Volume2 />
            音量
          </button>
          <button aria-pressed={tool === third} onClick={() => toggle(third)}>
            {third === "淡变" ? <AudioLines /> : <Gauge />}
            {third}
          </button>
          <button aria-pressed={editing && !tool} onClick={() => (editing && !tool ? close() : open())}>
            <Pencil />
            编辑创作
          </button>
          <button aria-label="更多音频操作" aria-pressed={tool === "更多"} onClick={() => toggle("更多")}>
            <Ellipsis />
          </button>
          <button className="fm-main" onClick={() => (films.length > 1 ? toggle("关联成片") : locate(films[0]?.id))}>
            {films.length ? (
              <>
                <Focus />
                定位成片
              </>
            ) : (
              <>
                <Plus />
                加入成片
              </>
            )}
          </button>
        </div>
      )}
      <div
        ref={body}
        className="fm-dock"
        style={{ visibility, left: pos?.left ?? x, top: pos?.top ?? 68, width, maxHeight: pos?.maxHeight ?? maxY - 68 }}
      >
        {children}
        {tool && asset && (
          <aside key={tool} className="fm fm-panel fm-adjust glass-sm">
            <header>
              <strong>{cutting ? "修剪" : tool}</strong>
              <i />
              {!["更多", "关联成片"].includes(tool) && (
                <button
                  aria-label="重置本次调整"
                  onClick={() => {
                    const original = backup.current;
                    if (cutting) trim({ from: 0, to: Math.min(total, 120 * data.speed) });
                    else if (tool === "变速") change({ speed: original.speed, length: original.length });
                    else if (tool === "音量") change({ gain: original.gain });
                    else change({ fade: original.fade, fadeOut: original.fadeOut });
                  }}
                >
                  <RotateCcw />
                </button>
              )}
              <button aria-label="收起音频工具" onClick={back}>
                <X />
              </button>
            </header>
            <div className="fm-scroll">
              {cutting && (
                <>
                  <audio
                    ref={audio}
                    src={asset.url}
                    preload="none"
                    onPause={() => play(false)}
                    onPlay={() => play(true)}
                    onTimeUpdate={(e) => {
                      if (e.currentTarget.currentTime >= cut.to) e.currentTarget.pause();
                    }}
                  />
                  <div className="fm-cut" data-wide={tool === "波形"}>
                    <Wave values={data.peaks} />
                    <span style={{ left: (cut.from / total) * 100 + "%", right: 100 - (cut.to / total) * 100 + "%" }} />
                    <input
                      type="range"
                      min={0}
                      max={total}
                      step={0.01}
                      aria-label="修剪起点"
                      value={cut.from}
                      onChange={(e) => startCut(+e.target.value)}
                    />
                    <input
                      type="range"
                      min={0}
                      max={total}
                      step={0.01}
                      aria-label="修剪终点"
                      value={cut.to}
                      onChange={(e) => endCut(+e.target.value)}
                    />
                  </div>
                  <div className="fm-row">
                    <small>
                      {cut.from} – {cut.to} s · 保留 {round((cut.to - cut.from) / data.speed)} 秒
                    </small>
                    <i />
                    <button
                      aria-label="试听修剪结果"
                      onClick={() => {
                        const a = audio.current!;
                        if (playing) return a.pause();
                        takePlayback();
                        a.currentTime = cut.from;
                        a.playbackRate = data.speed;
                        a.preservesPitch = false;
                        a.volume = Math.min(1, data.gain);
                        void a.play().catch(() => play(false));
                      }}
                    >
                      {playing ? <Pause /> : <Play />}
                    </button>
                    <button
                      className="fm-main"
                      onClick={() => {
                        change({ offset: cut.from, length: clamp(round((cut.to - cut.from) / data.speed), 0.1, 120) });
                        back();
                      }}
                    >
                      <Check />
                      完成
                    </button>
                  </div>
                </>
              )}
              {tool === "音量" && (
                <Range
                  label="音量"
                  min={0}
                  max={150}
                  value={data.gain * 100}
                  unit="%"
                  change={(v) => change({ gain: v / 100 })}
                />
              )}
              {tool === "变速" && (
                <>
                  <Range label="变速" min={0.5} max={2} step={0.01} value={data.speed} change={speed} unit="×" />
                  <small>调整后 {data.length} 秒</small>
                </>
              )}
              {tool === "淡变" && (
                <>
                  <Range
                    label="淡入"
                    min={0}
                    max={5}
                    step={0.1}
                    value={data.fade}
                    change={(fade) => change({ fade, fadeOut: data.fadeOut ?? data.fade })}
                    unit="s"
                  />
                  <Range
                    label="淡出"
                    min={0}
                    max={5}
                    step={0.1}
                    value={data.fadeOut ?? data.fade}
                    change={(fadeOut) => change({ fadeOut })}
                    unit="s"
                  />
                </>
              )}
              {tool === "更多" && (
                <div className="fm-tools">
                  <button onClick={() => open(third === "变速" ? "淡变" : "变速")}>
                    {third === "变速" ? "淡入淡出" : "变速"}
                  </button>
                  <button onClick={() => change({ loop: !data.loop })}>{data.loop ? "关闭循环" : "开启循环"}</button>
                  <a href={asset.url} download>
                    下载原音频
                  </a>
                  <button onClick={(e) => more(e.clientX, e.clientY)}>节点操作</button>
                </div>
              )}
              {tool === "关联成片" &&
                films.map((m) => (
                  <button key={m.id} onClick={() => locate(m.id)}>
                    {m.label || m.section || "成片"}
                  </button>
                ))}
              {films.length > 0 && tool !== "关联成片" && <small>已加入成片的片段保留原设置</small>}
            </div>
          </aside>
        )}
      </div>
    </>
  );
}
