"use client";

import { Download, MessageSquare, Star, Video, Wand2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import type { AssetView } from "@/lib/types";
import { SaveActions } from "../library/forms";
import { ProjectTools } from "../library/work";
import { ReviewPanel, useReview } from "../library/review";
import { useLibrary } from "../library/context";
import { Viewer, Modal } from "../library/parts";
import { formatDuration } from "../video-tile";

export const TOOL_LABEL: Record<string, string> = {
  scene: "场景图",
  white_bg: "白底图",
  free: "自由生成",
  edit: "图片精修",
  video: "商品视频",
};

export const assetTitle = (a: AssetView) => a.type==="audio"?(a.tool==="copy"?"AI 音频":a.provider.startsWith("speech-")?"AI 配音":a.model==="音频导入"?"音频素材":"原声音频"):a.tool==="video"&&a.provider==="local"?a.model:a.templateName ?? TOOL_LABEL[a.tool] ?? a.tool;

export function Lightbox({
  review,
  setReview,
  versions,
  asset,
  returnTo,
  startImmersive,
  onSelect,
  actions,
  onVideo,
  position,
  onClose,
  onMove,
  onToggleStar,
  onExport,
}: {
  review: boolean;
  setReview: (active: boolean) => void;
  versions: AssetView[];
  asset: AssetView;
  returnTo?: string;
  startImmersive?: boolean;
  onSelect?: (id: string) => void;
  actions?: ReactNode;
  onVideo?: () => void;
  position: string;
  onClose: () => void;
  onMove?: (d: number, full: boolean) => void;
  onToggleStar?: () => void;
  onExport?: () => void;
}) {
  const { data, save } = useLibrary();
  const [compare, setCompare] = useState<AssetView>();
  const [split, setSplit] = useState(50);
  const thread = useReview(asset, review);
  const previous = versions.find((a) => a.id === asset.sourceResultId);
  const index = versions.filter((a) => !!a.sourceResultId === !!asset.sourceResultId).findIndex((a) => a.id === asset.id);
  const version = asset.type !== "image" ? assetTitle(asset) : asset.sourceResultId
    ? index >= 0
      ? "精修 v" + (index + 1)
      : "当前精修版"
    : index >= 0
      ? "原片 " + (index + 1)
      : "原片";
  const ext = asset.url.split(".").pop();
  const tags = data?.projects.filter((p) => p.ids.includes(asset.id)) ?? [];
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() === "c" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.querySelectorAll('[role="dialog"]').length === 1 &&
        !/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)
      )
        onToggleStar?.();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [onToggleStar]);
  return (
    <Viewer
      title={asset.sku ?? assetTitle(asset)}
      image={asset.posterUrl ?? asset.url}
      audio={asset.type==="audio"?asset.url:undefined}
      video={asset.type === "video" ? asset.url : undefined}
      close={onClose}
      move={onMove}
      startImmersive={startImmersive}
      videoRef={thread.video}
      overlay={thread.overlay}
      cancelMark={review && thread.marking ? () => thread.setMarking(false) : undefined}
    >
      <aside
        className={"thin-scroll flex min-h-0 flex-col overflow-y-auto px-5 " + (review ? "scroll-pb-20 gap-3 pt-4" : "gap-5 py-5")}
      >
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold">{asset.productName || assetTitle(asset)}</h2>
            <p className="lib-muted">
              {asset.sku || "自由创作"} · {asset.userName} · {position}
            </p>
          </div>
          {onToggleStar && <button className="lib-icon" onClick={onToggleStar} title={asset.picked ? "取消精选（C）" : "加入精选（C）"}>
            <Star className={asset.picked ? "fill-amber-300 text-amber-300" : ""} />
          </button>}
        </header>
        {onSelect && versions.length > 1 && (
          <section className="space-y-2 border-t border-line pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium">
                同组 {versions.length} {asset.type !== "image" ? "条" : "张"}
              </h3>
              {asset.type === "image" && (
                <button className="lib-tab" onClick={() => setCompare(versions.find((v) => v.id !== asset.id))}>
                  对比版本
                </button>
              )}
            </div>
            <div className="thin-scroll flex gap-2 overflow-x-auto p-1">
              {versions.map((a, i) => (
                <button
                  key={a.id}
                  aria-label={"查看同组第 " + (i + 1) + " 项"}
                  aria-pressed={a.id === asset.id}
                  className="relative size-14 shrink-0 overflow-hidden rounded-lg opacity-70 hover:opacity-100 aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-fg"
                  onClick={() => onSelect(a.id)}
                >
                  {a.type==="audio"? "♫" : a.type === "video" && !a.posterUrl ? (
                    <Video className="mx-auto size-4" />
                  ) : (
                    <img alt="" className="size-full object-cover" src={a.posterUrl ?? a.url} />
                  )}
                  {a.picked && <Star className="absolute top-1 right-1 size-3 fill-amber-300 text-amber-300" />}
                </button>
              ))}
            </div>
          </section>
        )}
        {!onSelect && asset.type !== "image" && versions.some(a => a.id !== asset.sourceResultId) && (
          <section className="space-y-2 border-t border-line pt-4">
            <h3 className="text-xs font-medium">相关版本</h3>
            <div className="lib-actions">
              {versions.filter(a => a.id !== asset.sourceResultId).map(a => (
                <Link className="lib-btn" key={a.id} href={"/assets?result=" + a.id}>{assetTitle(a)} · {formatDuration(a.durationMs)}</Link>
              ))}
            </div>
          </section>
        )}
        {!onSelect && asset.type==="image" && versions.length > 0 && (
          <section className="space-y-2 border-t border-line pt-4">
            <h3 className="text-xs font-medium">版本对比</h3>
            <div className="lib-actions">
              {versions
                .filter((v) => v.id !== asset.id)
                .map((a) => (
                  <button key={a.id} onClick={() => setCompare(a)} title="与当前版本对比">
                    <img src={a.url} className="size-14 rounded-lg object-cover" alt="版本" />
                  </button>
                ))}
            </div>
          </section>
        )}
        <div className="flex shrink-0 rounded-xl bg-pill p-1">
          <button
            className="lib-tab flex-1 !h-8 aria-pressed:!bg-panel aria-pressed:!text-fg aria-pressed:shadow-sm"
            aria-pressed={!review}
            onClick={() => {
              thread.setMarking(false);
              setReview(false);
            }}
          >
            作品信息
          </button>
          <button
            className="lib-tab flex-1 !h-8 aria-pressed:!bg-panel aria-pressed:!text-fg aria-pressed:shadow-sm"
            aria-pressed={review}
            onClick={() => setReview(true)}
          >
            <MessageSquare />
            {thread.request ? "协作 · " + thread.status : "请同事确认"}
          </button>
        </div>
        {review ? (
          <ReviewPanel
            review={thread}
            asset={asset}
            version={version}
            onPrevious={previous && onSelect ? () => onSelect(previous.id) : undefined}
          />
        ) : (
          <>
            <div className="space-y-3">
              <p className="lib-muted">
                {asset.templateName || assetTitle(asset)} · {asset.type==="audio"?formatDuration(asset.durationMs):asset.width+" × "+asset.height} ·{" "}
                {new Date(asset.createdAt).toLocaleDateString("zh-CN")}
              </p>
              {!(asset.tool === "video" && asset.provider === "local") && <details className="text-xs">
                <summary className="cursor-pointer">提示词与参数</summary>
                <div className="mt-2 space-y-2 rounded-xl bg-pill p-3 leading-5 text-fg-2">
                  <p>{asset.userPrompt || asset.templateName || "未填写提示词"}</p>
                  <p className="lib-muted">
                    {asset.model} · {asset.aspectRatio} {asset.type === "video" && formatDuration(asset.durationMs)}
                  </p>
                </div>
              </details>}
              {!(asset.tool === "video" && asset.provider === "local") && <SaveActions asset={asset} />}
              {asset.type!=="image" && asset.sourceResultId && <Link className="lib-btn" href={"/assets?result="+asset.sourceResultId}>查看原片</Link>}
              {actions}
            </div>
            <div className="space-y-3 border-t border-line pt-4">
              {tags.map((t, i) => (
                <div key={i} className="flex items-center gap-2 text-xs text-fg-2">
                  <span className="flex-1">
                    {t.brand} · {t.shop} · {t.campaign}
                  </span>
                  {t.mine && (
                    <button
                      aria-label="移出活动"
                      onClick={() => void save({ type: "project", project: t, ids: [asset.id], remove: true }, "已移出活动")}
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </div>
              ))}
              <div className="lib-actions">
                <ProjectTools ids={[asset.id]} />
                {asset.batchId && asset.mine && (
                  <Link href={"/batch/" + asset.batchId} className="lib-btn">
                    查看所在批次
                  </Link>
                )}
              </div>
            </div>
            <div className="mt-auto space-y-2 border-t border-line pt-4">
              {asset.type === "image" && onExport && (
                <button onClick={onExport} className="lib-btn primary w-full">
                  <Download />
                  套排版 & 导出平台尺寸
                </button>
              )}
              <div className="flex gap-2">
                <a className="lib-btn flex-1" href={asset.url} download={(asset.sku || "作品") + "." + ext}>
                  <Download />
                  {asset.type === "image" ? "原图" : asset.type==="audio"?"下载音频":"下载视频"}
                </a>
                {asset.type === "image" && (
                  <>
                    <Link
                      className="lib-btn flex-1"
                      href={
                        "/edit?src=result:" + asset.id + "&returnTo=" + encodeURIComponent(returnTo ?? "/assets?result=" + asset.id)
                      }
                    >
                      <Wand2 />
                      去精修
                    </Link>
                    {!onVideo && (
                      <Link
                        className="lib-btn flex-1"
                        title="设为商品视频首帧"
                        href={
                          "/studio?mode=video&videoResultId=" +
                          asset.id +
                          "&videoUrl=" +
                          encodeURIComponent(asset.url) +
                          "&videoLabel=" +
                          encodeURIComponent(asset.sku ?? assetTitle(asset))
                        }
                      >
                        <Video />
                        做视频
                      </Link>
                    )}
                  </>
                )}
                {onVideo && asset.type!=="audio" && (
                  <button className="lib-btn flex-1" onClick={onVideo}>
                    <Video />
                    {asset.type === "video" ? "带回创作框" : "设为视频首帧"}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
        {compare && (
          <Modal title="版本对比" close={() => setCompare(undefined)}>
            {onSelect && versions.length > 2 && (
              <div className="lib-actions p-3">
                {versions
                  .filter((a) => a.id !== asset.id)
                  .map((a) => (
                    <button
                      key={a.id}
                      aria-pressed={compare.id === a.id}
                      className="rounded-md aria-pressed:ring-2 aria-pressed:ring-fg"
                      onClick={() => setCompare(a)}
                    >
                      <img className="size-10 rounded-md object-cover" src={a.url} alt="切换对比版本" />
                    </button>
                  ))}
              </div>
            )}
            <div className="relative h-[60vh] bg-black/40">
              <img src={asset.url} className="absolute size-full object-contain" alt="当前版本" />
              <img
                src={compare.url}
                style={{ clipPath: "inset(0 " + (100 - split) + "% 0 0)" }}
                className="absolute size-full bg-panel object-contain"
                alt="对比版本"
              />
              <span className="absolute h-full w-px bg-white" style={{ left: split + "%" }} />
              <input
                aria-label="对比位置"
                type="range"
                value={split}
                onChange={(e) => setSplit(Number(e.target.value))}
                className="absolute inset-0 size-full cursor-ew-resize opacity-0"
              />
            </div>
            <div className="flex justify-between p-4 text-xs">
              {onSelect ? (
                <button onClick={() => onSelect(compare.id)}>打开对比版本</button>
              ) : (
                <Link href={"/assets?result=" + compare.id}>打开对比版本</Link>
              )}
              <span>拖动分隔线</span>
              <span>当前版本</span>
            </div>
          </Modal>
        )}
      </aside>
    </Viewer>
  );
}
