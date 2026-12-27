import { Vision, frameSample } from "../edit/vision";
import { methodId, copyPrompt } from "../edit/browser";
import { createPortal } from "react-dom";
import { useEffect, useState, useRef } from "react";
import { apiForm, fileForm } from "@/lib/client";
import type { EditImageView, ProductView, TaskView } from "@/lib/types";
import { png, surface, stats } from "../edit/raster";
import type { CreativeState, Material } from "./creative-tools";
import { useLibrary } from "../library/context";
import { toast } from "../toast";

export const videoNames = {
  frame: "视频截帧",
  trim: "片段截取",
  vcrop: "画面裁切",
  mute: "视频静音",
  split: "音视频分离",
  shots: "广告拉片",
  extend: "视频续写",
};
export type VideoTool = keyof typeof videoNames;
function seek(v: HTMLVideoElement, time: number) {
  if (Math.abs(time - v.currentTime) < 0.001 && v.readyState >= 2) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("视频定位超时")), 8000);
    v.onseeked = () => {
      clearTimeout(timer);
      resolve();
    };
    v.currentTime = time;
  });
}
export function VideoTools({
  tool,
  media,
  frame,
  attach,
  products,
  storyboard,
  preview,
  frameMode = "当前帧",
}: {
  preview: HTMLDivElement | null;
  frameMode?: CreativeState["frameMode"];
  tool: VideoTool;
  media: Material;
  attach: (id: string, title: string) => void;
  products: ProductView[];
  storyboard: (p: ProductView, lines: string[], wide: boolean) => void;
  frame: (m: Material, image: EditImageView, continueVideo: boolean) => void;
}) {
  const { data, save } = useLibrary();
  const [name, rename] = useState("商品广告分镜");
  const ref = useRef<HTMLVideoElement>(null);
  const [mode, choose] = useState(frameMode);
  const [time, position] = useState(0);
  const [duration, length] = useState(0);
  const [from, start] = useState(0);
  const [to, end] = useState(0);
  const [ratio, aspect] = useState(1);
  const [busy, lock] = useState(false);
  const [output, finish] = useState<{ blob: Blob; operation: string; from: number; to: number; saved?: string }>();
  const [productId, selectProduct] = useState("");
  const selectedProduct = products.find((p) => p.id === productId);
  const frames = useRef<string[]>([]);
  const [text, write] = useState("");
  const [error, warn] = useState("");
  const abort = useRef(false);
  useEffect(() => {
    abort.current = false;
    return () => {
      abort.current = true;
    };
  }, []);
  async function saveOutput(add: boolean) {
    if (!output || busy) return;
    lock(true);
    warn("");
    try {
      let id = output.saved;
      if (!id) {
        const { blob, operation, from, to } = output;
        const form = fileForm("file", blob, operation + ".webm");
        form.set("body", JSON.stringify({ source: media.id, operation, from, to }));
        const res = await apiForm<{ task: TaskView }>("/api/media/local", form);
        if (!res.ok) throw Error(res.error);
        id = res.data.task.results[0]!.id;
        finish({ ...output, saved: id });
      }
      if (abort.current) return;
      if (add) attach(id, output.operation);
      else toast.success("已保存到资产中心");
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function process(mode: string) {
    const v = ref.current!;
    v.pause();
    finish(undefined);
    lock(true);
    warn("");
    const tracks: MediaStreamTrack[] = [];
    let id = 0;
    try {
      if (mode === "首帧") await seek(v, 0);
      if (mode === "尾帧" || tool === "extend") await seek(v, Math.max(0, duration - 0.04));
      const w = v.videoWidth,
        h = v.videoHeight;
      if (tool === "frame" || tool === "extend") {
        const c = surface(w, h);
        c.drawImage(v, 0, 0);
        const r = await apiForm<EditImageView>("/api/uploads", fileForm("file", await png(c.canvas), "frame.png"));
        if (!r.ok) throw Error(r.error);
        if (abort.current) return;
        frame(media, { ...r.data, kind: "upload", label: mode + " · " + v.currentTime.toFixed(1) + "s" }, tool === "extend");
      } else if (tool === "shots") {
        frames.current = [];
        const notes: string[] = [],
          count = Math.min(8, Math.ceil(duration / 2));
        const c = surface(96, 96);
        for (let i = 0; i < count && !abort.current; i++) {
          const time = (duration * i) / count;
          await seek(v, time);
          frames.current.push(frameSample(v));
          c.drawImage(v, 0, 0, 96, 96);
          const a = stats(c.canvas);
          notes.push(
            time.toFixed(1) +
              "s · " +
              (a.x < 27 ? "左侧" : a.x > 37 ? "右侧" : "居中") +
              "构图 · " +
              (Math.abs(a.light) < 5 ? "均匀光" : a.light > 0 ? "左侧亮" : "右侧亮") +
              " · " +
              a.palette.slice(0, 3).join(" "),
          );
        }
        write("{商品}，" + (w > h ? "横幅" : "竖幅") + "广告，分镜参考\n" + notes.join("\n"));
      } else {
        if (!(to > from && to <= duration && from >= 0)) throw Error("请检查起止时间");
        if (to - from > 120) throw Error("单次最多处理 120 秒");
        if (!("MediaRecorder" in window)) throw Error("当前浏览器不支持本地视频编码");
        await seek(v, from);
        const source = (v as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
        if (!source) throw Error("当前浏览器不支持提取媒体轨道，请使用桌面 Chrome 或 Edge");
        tracks.push(...source.getTracks());
        const output = new MediaStream();
        if (mode !== "只导出声音") {
          const dw = tool === "vcrop" ? Math.min(w, h * ratio) : w,
            dh = tool === "vcrop" ? Math.min(h, w / ratio) : h;
          const c = surface(dw, dh);
          const draw = () => {
            c.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh, 0, 0, dw, dh);
            id = requestAnimationFrame(draw);
          };
          draw();
          const track = c.canvas.captureStream(30).getVideoTracks()[0]!;
          tracks.push(track);
          output.addTrack(track);
        }
        if (mode !== "导出静音视频") for (const track of source.getAudioTracks()) output.addTrack(track);
        if (!output.getTracks().length) throw Error("未检测到原声轨道");
        const type = mode === "只导出声音" ? "audio/webm" : "video/webm";
        if (!MediaRecorder.isTypeSupported(type)) throw Error("此浏览器不支持 WebM 编码");
        const codecs = type === "audio/webm" ? "opus" : output.getAudioTracks().length ? "vp8,opus" : "vp8";
        const preferred = type + ";codecs=" + codecs;
        const rec = new MediaRecorder(output, { mimeType: MediaRecorder.isTypeSupported(preferred) ? preferred : type });
        const chunks: Blob[] = [];
        let failure = "",
          size = 0;
        const done = new Promise<void>((resolve) => {
          rec.ondataavailable = (e) => {
            size += e.data.size;
            if (size > 60 * 1024 * 1024) failure = "处理结果超过 60 MB，请缩短片段";
            else if (e.data.size) chunks.push(e.data);
          };
          rec.onstop = () => resolve();
          rec.onerror = () => {
            failure = "视频编码失败";
          };
        });
        rec.start(250);
        try {
          await v.play();
          const deadline = performance.now() + (to - from + 15) * 1000;
          while (!failure && !abort.current && !v.ended && v.currentTime < to) {
            if (document.hidden) throw Error("页面已隐藏，请保持窗口可见后重试");
            if (performance.now() > deadline || v.paused) throw Error("视频处理已中断");
            await new Promise((r) => setTimeout(r, 25));
          }
        } finally {
          v.pause();
          if (rec.state !== "inactive") rec.stop();
        }
        await done;
        if (failure) throw Error(failure);
        if (abort.current) return;
        if (!chunks.length) throw Error("未获得可用内容");
        cancelAnimationFrame(id);
        tracks.splice(0).forEach(track => track.stop());
        const blob = new Blob(chunks, { type });
        const operation = mode === "只导出声音" ? "提取原声" : mode === "导出静音视频" ? "视频静音" : tool === "vcrop" ? "画面裁切" : "片段截取";
        const { inspectRecording } = await import("@/lib/recording");
        await inspectRecording(await blob.arrayBuffer(), { operation, from, to });
        if (!abort.current) finish({ blob, operation, from, to });
      }
    } catch (e) {
      warn((e as Error).message);
    } finally {
      cancelAnimationFrame(id);
      tracks.forEach((t) => t.stop());
      lock(false);
    }
  }
  const button = (name: string) => (
    <button key={name} disabled={busy || !duration} className="lib-btn primary" onClick={() => void process(name)}>
      {name}
    </button>
  );
  const player = (
    <video
      ref={ref}
      src={media.url}
      className={tool === "shots" ? "mx-auto max-h-[33vh] max-w-full rounded-xl" : "mx-auto max-h-full max-w-full rounded-xl"}
      style={tool === "vcrop" ? { aspectRatio: String(ratio), objectFit: "cover", width: "min(100%, " + ratio * 100 + "cqh)" } : undefined}
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        position(v.currentTime);
        if (tool === "trim" && !busy && !v.paused && v.currentTime >= to) v.pause();
      }}
      onPlay={(e) => {
        if (tool === "frame") choose("当前帧");
        if (tool === "trim" && !busy && (e.currentTarget.currentTime < from || e.currentTarget.currentTime >= to))
          e.currentTarget.currentTime = from;
      }}
      onSeeked={(e) => {
        if (tool !== "frame" || busy) return;
        const expected = mode === "首帧" ? 0 : Math.max(0, duration - 0.04);
        if (Math.abs(e.currentTarget.currentTime - expected) > 0.01) choose("当前帧");
      }}
      controls={!busy}
      playsInline
      preload="auto"
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        if (mode === "尾帧" || tool === "extend") v.currentTime = Math.max(0, v.duration - 0.04);
        if (!Number.isFinite(v.duration)) {
          v.currentTime = 1e7;
          v.ondurationchange = () => {
            if (Number.isFinite(v.duration)) {
              v.ondurationchange = null;
              length(v.duration);
              end(v.duration);
              v.currentTime = 0;
            }
          };
          return;
        }
        length(v.duration);
        end(v.duration);
      }}
      onError={() => warn("无法读取视频，请检查来源与编码")}
    />
  );
  return (
    <div className="space-y-3">
      {tool === "shots" ? player : preview && createPortal(player, preview)}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="lib-actions">
        {tool === "frame" && (
          <>
            <div className="rt-options">
              {(["首帧", "当前帧", "尾帧"] as const).map((m) => (
                <button
                  key={m}
                  disabled={busy || !duration}
                  aria-pressed={m === mode}
                  onClick={() => {
                    const v = ref.current!;
                    v.pause();
                    choose(m);
                    if (m !== "当前帧") v.currentTime = m === "首帧" ? 0 : Math.max(0, duration - 0.04);
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
            <span className="mr-auto tabular-nums text-fg-3">{time.toFixed(2)} 秒</span>
            <button className="lib-btn primary" disabled={busy || !duration} onClick={() => void process(mode)}>
              截取到画布
            </button>
          </>
        )}
        {tool === "trim" && (
          <>
            {[from, to].map((n, i) => (
              <div key={i} className="flex min-w-40 flex-1 items-center gap-1.5 tabular-nums">
                <span>{i ? "结束" : "开始"}</span>
                {(["range", "number"] as const).map((type) => (
                  <input
                    key={type}
                    type={type}
                    className={type === "range" ? "min-w-12 flex-1 accent-current" : "w-16 rounded-lg bg-pill px-1.5 py-1"}
                    step="0.01"
                    aria-label={i ? "结束时间" : "开始时间"}
                    disabled={busy}
                    min="0"
                    max={duration}
                    value={Number(n.toFixed(2))}
                    onChange={(e) => {
                      const next = i
                        ? Math.min(duration, Math.max(from + 0.01, +e.target.value))
                        : Math.max(0, Math.min(to - 0.01, +e.target.value));
                      finish(undefined);
                      (i ? end : start)(next);
                      ref.current!.pause();
                      ref.current!.currentTime = next;
                    }}
                  />
                ))}
                秒
              </div>
            ))}
            {button("导出片段")}
          </>
        )}
        {tool === "vcrop" && (
          <>
            <div className="rt-options">
              {["1:1", "3:4", "9:16", "16:9"].map((v) => {
                const [a, b] = v.split(":").map(Number);
                return (
                  <button
                    key={v}
                    aria-pressed={ratio === a! / b!}
                    disabled={busy}
                    onClick={() => {
                      finish(undefined);
                      aspect(a! / b!);
                    }}
                  >
                    {v}
                  </button>
                );
              })}
            </div>
            {button("居中裁切并导出")}
          </>
        )}
        {(tool === "mute" || tool === "split") && button("导出静音视频")}
        {tool === "split" && button("只导出声音")}
        {tool === "extend" && button("提取尾帧并添加视频节点")}
        {tool === "shots" && (
          <>
            {button("分析画面")}
            <span>按时间采样光影和配色，未识别语义与声音。</span>
          </>
        )}
      </div>
      {["trim", "vcrop", "mute", "split"].includes(tool) && (
        <p className="text-fg-3">浏览器本地实时录制为 WebM，处理时请保持窗口可见。{busy ? "正在处理…" : ""}</p>
      )}
      {output && (
        <div className="space-y-2 border-t border-line pt-3">
          <p>
            {output.operation} · {(output.to - output.from).toFixed(1)} 秒 · {(output.blob.size / 1048576).toFixed(1)} MB
          </p>
          <div className="lib-actions">
            <button disabled={busy} className="lib-btn primary" onClick={() => void saveOutput(true)}>
              添加到画布
            </button>
            <button disabled={busy || !!output.saved} className="lib-btn" onClick={() => void saveOutput(false)}>
              {output.saved ? "已保存" : "保存到资产中心"}
            </button>
            <button
              className="lib-btn"
              onClick={() => {
                const a = document.createElement("a");
                a.download = output.operation + ".webm";
                a.href = URL.createObjectURL(output.blob);
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 30000);
              }}
            >
              下载文件
            </button>
          </div>
        </div>
      )}
      {text && (
        <>
          <Vision frames={async () => frames.current} apply={write} />
          <textarea className="lib-input" rows={6} maxLength={1000} value={text} onChange={(e) => write(e.target.value)} />
          <button
            className="lib-btn"
            onClick={() =>
              void copyPrompt(text).then(
                () => toast.success("已复制"),
                (e) => warn(e.message),
              )
            }
          >
            复制重建提示词
          </button>
          <div className="lib-actions">
            <input className="lib-input" aria-label="视频技能名称" maxLength={80} value={name} onChange={(e) => rename(e.target.value)} />
            <button
              className="lib-btn"
              disabled={!data || !name.trim() || !text.trim()}
              onClick={() => {
                if (data)
                  void save(
                    {
                      type: "skill",
                      skill: {
                        id: data.me + ":" + methodId(),
                        name,
                        category: "视频制作",
                        desc: "广告分镜参考",
                        prompt: text,
                        team: false,
                        tool: "video",
                        model: "",
                        values: {},
                        duration: duration > 7 ? 10 : 5,
                        ratio: ref.current!.videoWidth > ref.current!.videoHeight ? "16:9" : "9:16",
                      },
                    },
                    "已保存至技能库",
                  );
              }}
            >
              保存视频技能
            </button>
            <p className="text-xs text-fg-3">每行一个镜头，最多 8 个。添加到画布后可调整和发布，运行时计费。</p>
            <select className="lib-input" aria-label="使用我的商品" value={productId} onChange={(e) => selectProduct(e.target.value)}>
              <option value="">使用我的商品</option>
              {products
                .filter((p) => p.imageUrl)
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.sku} · {p.name}
                  </option>
                ))}
            </select>
            <button
              className="lib-btn primary"
              disabled={!selectedProduct || !text.trim()}
              onClick={() => {
                const lines = text
                  .trim()
                  .split(/\n+/)
                  .filter((l) => l.trim());
                if (lines[0]?.endsWith("分镜参考")) lines.shift();
                if (!lines.length || lines.length > 8) return warn("每行一个镜头，每组可发布 1–8 个分镜");
                storyboard(selectedProduct!, lines, ref.current!.videoWidth > ref.current!.videoHeight);
              }}
            >
              创建分镜工作流
            </button>
          </div>
        </>
      )}
    </div>
  );
}
