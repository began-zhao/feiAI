import { fontFile } from "@feiai/core/layout";
import { audioPosition, audioTiming, captionRows, voiceIntervals, type Clip, type MovieData } from "../graph";
import type { ResultView } from "@/lib/types";
import { clamp, decode } from "./media";

const fontCache = new Map<string, Promise<FontFace>>();
export function loadCaptionFont(id: string) {
  if (id === "黑体" || id === "宋体") return Promise.resolve();
  let pending = fontCache.get(id);
  if (!pending) {
    pending = new FontFace(id, 'url("/api/fonts/' + fontFile(id, 700) + '")')
      .load()
      .then((face) => {
        document.fonts.add(face);
        return face;
      })
      .catch(() => {
        fontCache.delete(id);
        throw Error("字幕字体加载失败，请检查排版字体配置或选择系统字体");
      });
    fontCache.set(id, pending);
  }
  return pending;
}
export class Player {
  private images = new Map<string, HTMLImageElement | HTMLVideoElement>();
  private sounds = new Map<string, AudioBuffer>();
  private nodes = new Map<HTMLVideoElement, MediaElementAudioSourceNode>();
  private playing: AudioBufferSourceNode[] = [];
  private animation = 0;
  private serial = 0;
  private ctx?: AudioContext;
  private stopRecording?: () => void;
  private disposed = false;
  private drawId = 0;
  private visual(asset: ResultView) {
    const existing = this.images.get(asset.url);
    if (existing) return existing;
    const el = asset.type === "video" ? document.createElement("video") : new Image();
    if (el instanceof HTMLVideoElement) {
      el.muted = true;
      el.playsInline = true;
      el.preload = "auto";
    }
    el.src = asset.url;
    this.images.set(asset.url, el);
    return el;
  }
  stop() {
    this.drawId++;
    this.serial++;
    cancelAnimationFrame(this.animation);
    for (const n of this.playing) {
      n.stop();
      n.disconnect();
    }
    this.playing = [];
    for (const el of this.images.values()) if (el instanceof HTMLVideoElement) el.pause();
    for (const node of this.nodes.values()) node.disconnect();
    this.stopRecording?.();
    this.stopRecording = undefined;
  }
  dispose() {
    this.disposed = true;
    this.stop();
    void this.ctx?.close();
    for (const el of this.images.values()) {
      el.removeAttribute("src");
      if (el instanceof HTMLVideoElement) el.load();
    }
    this.images.clear();
    this.sounds.clear();
    this.nodes.clear();
  }
  draw(canvas: HTMLCanvasElement, m: MovieData, assets: Map<string, ResultView>, time: number, safe: boolean, run = false) {
    if (this.disposed) return;
    const serial = ++this.drawId;
    const context = canvas.getContext("2d")!;
    const { width: w, height: h } = canvas;
    const active = (c: Clip) => c.start <= time && c.start + c.length > time;
    const shot = m.clips.find((c) => c.kind === "画面" && active(c));
    const asset = shot && assets.get(shot.result!);
    const media = asset && this.visual(asset);
    for (const v of this.images.values()) if (v instanceof HTMLVideoElement && v !== media && !v.paused) v.pause();
    const refresh = () => {
      if (!this.disposed && serial === this.drawId && !run) this.draw(canvas, m, assets, time, safe);
    };
    let width = 0,
      height = 0;
    if (media instanceof HTMLVideoElement && shot) {
      if (media.readyState < 2) {
        if (!run) media.onloadeddata = refresh;
        return;
      }
      width = media.videoWidth;
      height = media.videoHeight;
      if (run) {
        media.playbackRate = shot.speed;
        media.muted = !m.native || shot.mute;
      }
      const pos = clamp(shot.offset + (time - shot.start) * shot.speed, 0, media.duration - 0.04);
      if (!media.seeking && Math.abs(media.currentTime - pos) > (run ? 0.25 : 0.04)) {
        media.onseeked = run ? null : refresh;
        media.currentTime = pos;
      }
      if (run && media.paused && pos < media.duration - 0.05) void media.play().catch(() => {});
    } else if (media instanceof HTMLImageElement) {
      if (!media.complete) {
        media.onload = refresh;
        return;
      }
      width = media.naturalWidth;
      height = media.naturalHeight;
    }
    context.fillStyle = "#151517";
    context.fillRect(0, 0, w, h);
    if (media && width && height) {
      const scale = Math.max(w / width, h / height);
      context.drawImage(media, (w - width * scale) / 2, (h - height * scale) / 2, width * scale, height * scale);
    }
    const sub = m.captions && m.clips.find((c) => c.kind === "字幕" && active(c));
    if (sub && sub.text) {
      const font =
        m.font === "宋体"
          ? "SimSun,serif"
          : m.font === "黑体"
            ? "'Microsoft YaHei',sans-serif"
            : '"' + m.font + '",sans-serif';
      context.shadowColor = "black";
      context.shadowBlur = 6;
      captionRows(sub.text, m.size).forEach(({ line, size, baseline: y }) => {
        context.font = "600 " + size + "px " + font;
        let x = (w - context.measureText(line).width) / 2;
        const words = m.keyword ? line.split(m.keyword) : [line];
        words.forEach((word, j) => {
          if (j) {
            context.fillStyle = "#ffdc80";
            context.fillText(m.keyword, x, y);
            x += context.measureText(m.keyword).width;
          }
          context.fillStyle = "white";
          context.fillText(word, x, y);
          x += context.measureText(word).width;
        });
      });
      context.shadowBlur = 0;
    }
    if (safe) {
      context.strokeStyle = "#fff9";
      context.setLineDash([6, 6]);
      context.strokeRect(w * 0.07, h * 0.1, w * 0.86, h * 0.75);
      context.setLineDash([]);
    }
  }
  async play(
    canvas: HTMLCanvasElement,
    m: MovieData,
    assets: Map<string, ResultView>,
    from: number,
    duration: number,
    save: boolean,
    safe: boolean,
    tick: (t: number) => void,
    done: (blob?: Blob) => void,
  ) {
    this.stop();
    const serial = this.serial,
      ctx = (this.ctx ??= new AudioContext());
    await ctx.resume();
    if (m.captions) await loadCaptionFont(m.font);
    const sound = m.clips.filter(
      (c) => c.kind !== "画面" && c.kind !== "字幕" && !c.mute && c.start < duration && c.start + c.length > from,
    );
    const required = new Set(
      [...sound, ...m.clips.filter((c) => c.kind === "画面" && c.start + c.length > from)].map((c) => c.result),
    );
    await Promise.all(
      [...required].map(async (id) => {
        const asset = assets.get(id!);
        if (!asset) throw Error("素材未加载或已失效，请在时间线替换");
        if (asset.type === "audio") {
          if (!this.sounds.has(asset.url)) this.sounds.set(asset.url, await decode(asset.url, ctx));
        } else {
          const el = this.visual(asset);
          if (el instanceof HTMLImageElement) {
            await el.decode();
            return;
          }
          el.onseeked = null;
          el.onloadeddata = null;
          if (el.error) throw Error("视频格式不受支持");
          if (el.readyState < 2)
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(() => reject(Error("加载视频超时")), 12000);
              el.onloadeddata = () => {
                clearTimeout(timer);
                resolve();
              };
              el.onerror = () => {
                clearTimeout(timer);
                reject(Error("视频无法加载"));
              };
            });
        }
      }),
    );
    if (this.disposed || serial !== this.serial) return;
    let dest: AudioNode = ctx.destination,
      rec: MediaRecorder | undefined,
      success = false;
    if (save) {
      if (!window.MediaRecorder || !canvas.captureStream || !MediaRecorder.isTypeSupported("video/webm"))
        throw Error("请在支持 WebM 的桌面浏览器导出");
      const stream = canvas.captureStream(25),
        mix = ctx.createMediaStreamDestination();
      dest = mix;
      stream.addTrack(mix.stream.getAudioTracks()[0]!);
      // 音频设备唤醒可能晚于画面，等静音缓冲真正经过混音轨再启动录制。
      const warmup = ctx.createBufferSource();
      warmup.buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.08), ctx.sampleRate);
      warmup.connect(mix);
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("音频轨道启动超时，请重试导出")), 8000);
          warmup.onended = () => {
            clearTimeout(timer);
            resolve();
          };
          warmup.start();
        });
      } catch (error) {
        stream.getTracks().forEach((track) => track.stop());
        throw error;
      } finally {
        warmup.disconnect();
      }
      if (this.disposed || serial !== this.serial) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const chunks: Blob[] = [];
      rec = new MediaRecorder(stream, { mimeType: "video/webm", videoBitsPerSecond: 2700000 });
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (success && !this.disposed) done(new Blob(chunks, { type: "video/webm" }));
      };
      this.stopRecording = () => {
        if (rec?.state !== "inactive") rec?.stop();
      };
    }
    for (const el of this.images.values())
      if (el instanceof HTMLVideoElement) {
        el.muted = !m.native;
        if (m.native) {
          const src = this.nodes.get(el) ?? ctx.createMediaElementSource(el);
          this.nodes.set(el, src);
          src.connect(dest);
        }
      }
    const voices = voiceIntervals(sound, duration, (id) => this.sounds.get(assets.get(id)!.url)!.duration);
    const start = ctx.currentTime + 0.04;
    for (const c of sound) {
      const data = this.sounds.get(assets.get(c.result!)!.url)!;
      const timing = audioTiming(c, duration, data.duration);
      if (c.offset >= timing.to || c.offset < timing.from) throw Error("素材入点超出时长，请重新裁剪");
      const skip = Math.max(0, from - c.start),
        when = start + Math.max(0, c.start - from);
      const span = timing.length - skip;
      if (span <= 0) continue;
      const src = ctx.createBufferSource(),
        gain = ctx.createGain();
      src.buffer = data;
      src.playbackRate.value = c.speed;
      src.loop = c.loop;
      if (c.loop) {
        src.loopStart = timing.from;
        src.loopEnd = timing.to;
      }
      src.connect(gain);
      gain.connect(dest);
      const { fadeIn, fadeOut } = timing;
      const points = new Set([0, span]);
      if (fadeIn > skip) points.add(fadeIn - skip);
      if (fadeOut && span > fadeOut) points.add(span - fadeOut);
      if (m.duck && c.kind === "配乐")
        for (const line of voices)
          for (const edge of [line.start, line.end]) {
            const t = edge - skip - c.start;
            if (t > 0 && t < span) {
              points.add(Math.max(0, t - 0.05));
              points.add(t);
            }
          }
      for (const t of [...points].sort((a, b) => a - b)) {
        // 末端采样取片段内侧，避免片尾恰逢旁白边界时整段音量渐变。
        const pos = t + skip + c.start - (t === span ? 1 / ctx.sampleRate : 0);
        const duck = m.duck && c.kind === "配乐" && voices.some((s) => s.start <= pos + 1e-6 && pos < s.end - 1e-6);
        gain.gain.linearRampToValueAtTime(
          c.gain * (duck ? 0.25 : 1) * Math.min(1, fadeIn ? (skip + t) / fadeIn : 1, fadeOut ? (span - t) / fadeOut : 1),
          when + t,
        );
      }
      src.start(when, audioPosition(c, timing, skip));
      src.stop(when + span);
      this.playing.push(src);
    }
    this.draw(canvas, m, assets, from, safe && !save, true);
    rec?.start();
    let last = -1;
    const frame = () => {
      const t = Math.max(0, ctx.currentTime - start) + from;
      if (t >= duration) {
        success = true;
        this.stop();
        tick(duration);
        if (!save) done();
        return;
      }
      this.draw(canvas, m, assets, t, safe && !save, true);
      if (t - last > 0.05) {
        tick(t);
        last = t;
      }
      this.animation = requestAnimationFrame(frame);
    };
    frame();
  }
}
