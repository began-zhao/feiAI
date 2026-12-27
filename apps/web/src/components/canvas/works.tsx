"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Maximize2, MessageSquare, Star, X } from "lucide-react";
import { useLibrary } from "../library/context";
import { Modal } from "../library/parts";
import { VideoTile } from "../video-tile";
import { useCanvas } from "./context";

import type { Work } from "./results";

export function Compare({ items, close }: { items: Work[]; close: () => void }) {
  const { starResult } = useCanvas();
  return (
    <Modal title="对比作品" width={1320} close={close}>
      <div className="flex gap-3 overflow-auto p-4">
        {items.map((r) => (
          <figure className="min-w-48 flex-1" key={r.id}>
            <img className="h-[62dvh] w-full rounded-xl bg-bg object-contain" src={r.url} alt={r.label} />
            <figcaption className="mt-3 flex items-center justify-between gap-2 text-xs">
              <span className="truncate">{r.label}</span>
              <button className="lib-btn shrink-0" onClick={() => void starResult(r.id, !r.picked)}>
                <Star fill={r.picked ? "currentColor" : "none"} />
                {r.picked ? "已精选" : "精选"}
              </button>
            </figcaption>
          </figure>
        ))}
      </div>
    </Modal>
  );
}

export interface Shelf {
  expanded: boolean;
  group?: string;
  request?: boolean;
  filter?: string;
  history?: boolean;
  sort?: string;
  selected?: string[];
  scroll?: number;
  limit?: number;
}

export function Works({
  items,
  shelf,
  change,
  close,
  locate,
  compare,
  deliver,
  useOutput,
  continueFrom,
}: {
  items: Work[];
  shelf: Shelf;
  change: (s: Shelf) => void;
  close: () => void;
  locate: (id: string) => void;
  compare: (ids: string[]) => void;
  deliver: (items: Work[], by: string) => void;
  useOutput: (r: Work) => void;
  continueFrom: (r: Work) => void;
}) {
  const { preview, starResult, review, refine } = useCanvas();
  const { data } = useLibrary();
  const { expanded, group, filter = "全部", history, sort = "分组", selected = [], limit = 60, request } = shelf;
  const [by, setBy] = useState("商品");
  const grid = useRef<HTMLDivElement>(null);
  const scoped = useMemo(() => items.filter((r) => group === undefined || r.groupId === group), [items, group]);
  const visible = scoped.filter(
    (r) => (history || !r.history || (filter === "精选" && r.picked)) && (filter === "全部" || (filter === "精选" ? r.picked : r.type === (filter === "图片" ? "image" : filter==="音频"?"audio":"video"))),
  );
  const rows = visible.slice(0, limit);
  const sections = new Map<string, Work[]>();
  for (const r of rows) {
    const key = sort === "商品" ? r.sku : sort === "节点" ? r.nodeId : r.groupId;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(r);
  }
  const chosen = visible.filter((r) => selected.includes(r.id));
  const picks = scoped.filter((r) => r.picked && (!["图片","视频","音频"].includes(filter) || r.type === (filter === "图片" ? "image" : filter==="音频"?"audio":"video")));
  const one = chosen.length === 1 ? chosen[0] : undefined;
  const reset = (patch: Partial<Shelf>) => {
    change({ ...shelf, selected: [], limit: 60, scroll: 0, ...patch });
    if (grid.current) grid.current.scrollTop = 0;
  };
  useEffect(() => {
    if (grid.current && shelf.scroll && rows.length) grid.current.scrollTop = shelf.scroll;
  }, [shelf.scroll, rows.length]);
  function edit(r: Work) {
    refine(r.nodeId, "result:" + r.id, { ...shelf, scroll: grid.current?.scrollTop });
  }
  return (
    <section className={expanded ? "cv-works cv-expanded" : "cv-works"} aria-label="画布作品">
      <header className="flex items-center gap-2">
        {expanded && (
          <button className="lib-btn" onClick={close}>
            <ArrowLeft />
            返回画布
          </button>
        )}
        <h2 className="mr-auto truncate text-sm font-semibold">
          {request ? "选择作品发起确认" : group !== undefined ? (scoped[0]?.section ?? "分组选图") : "画布作品"}
        </h2>
        {group !== undefined && (
          <button className="lib-btn" onClick={() => reset({ group: undefined })}>
            全部分组
          </button>
        )}
        {!expanded && (
          <>
            <button className="lib-icon" aria-label="展开选图" onClick={() => change({ ...shelf, expanded: true, scroll: grid.current?.scrollTop })}>
              <Maximize2 />
            </button>
            <button className="lib-icon" aria-label="关闭侧栏" onClick={close}>
              <X />
            </button>
          </>
        )}
      </header>
      <div className="cv-tabs flex-wrap">
        {["全部", "精选", "图片", "视频", ...(items.some(r=>r.type==="audio")?["音频"]:[])].map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => reset({ filter: f })}>
            {f}
          </button>
        ))}
        {scoped.some((r) => r.history) && (
          <button aria-pressed={!!history} onClick={() => reset({ history: !history })}>
            历史版本
          </button>
        )}
        {expanded && (
          <div className="ml-auto flex">
            {["分组", "商品", "节点"].map((s) => (
              <button aria-pressed={s === sort} key={s} onClick={() => reset({ sort: s })}>
                按{s}
              </button>
            ))}
          </div>
        )}
      </div>
      <div ref={grid} className="thin-scroll min-h-0 flex-1 overflow-y-auto">
        {!visible.length && (
          <p className="py-16 text-center text-xs text-fg-3">{filter === "全部" ? "生成的作品会显示在这里" : "暂无符合条件的作品"}</p>
        )}
        {[...sections].map(([key, list]) => (
          <div key={key} className="mb-5">
            <h3 className="mb-2 truncate text-xs font-medium">
              {sort === "节点" ? list[0]!.label : sort === "商品" ? key : list[0]!.section} <span className="text-fg-3"> · {list.length}</span>
            </h3>
            <div className="cv-results">
              {list.map((r) => {
                const status = data?.reviews.find((n) => n.result === r.id);
                const checked = selected.includes(r.id);
                return (
                  <div key={r.id} className="cv-result" data-video-hover data-checked={checked}>
                    <button
                      className="block size-full"
                      aria-label={"预览 " + r.label}
                      onClick={() => {
                        change({ ...shelf, scroll: grid.current?.scrollTop });
                        request ? review(r.id) : preview(r.url, r.label, visible, undefined, r.id);
                      }}
                    >
                      {r.type==="audio"?<span>♫ 原声 · {((r.durationMs??0)/1000).toFixed(1)}s</span>:r.type === "video" ? (
                        <VideoTile {...r} className="size-full" fit="contain" />
                      ) : (
                        <img loading="lazy" src={r.url} alt="" className="size-full object-contain" />
                      )}
                    </button>
                    <button
                      className="cv-mark"
                      aria-label={r.picked ? "取消精选" : "精选"}
                      aria-pressed={r.picked}
                      onClick={() => void starResult(r.id, !r.picked)}
                    >
                      <Star size={14} fill={r.picked ? "currentColor" : "none"} />
                    </button>
                    {!request && (
                      <button
                        className="cv-check"
                        aria-label={"选择 " + r.label}
                        aria-pressed={checked}
                        onClick={() => change({ ...shelf, selected: checked ? selected.filter((id) => id !== r.id) : [...selected, r.id] })}
                      >
                        {checked && <Check size={14} />}
                      </button>
                    )}
                    <button className="cv-comment" aria-label={status ? "查看反馈" : "请同事确认"} onClick={() => review(r.id)}>
                      <MessageSquare size={13} />
                      {status?.group === "done" ? "已确认" : status ? "反馈" : ""}
                    </button>
                    {(r.history || r.derived) && (
                      <span className="absolute bottom-2 left-2 rounded-lg bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
                        {r.history ? "历史" : r.type==="image"?"精修":"影音"}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
        {visible.length > limit && (
          <button className="lib-btn w-full" onClick={() => change({ ...shelf, limit: limit + 60 })}>
            查看更多 · 还有 {visible.length - limit} 项
          </button>
        )}
      </div>
      {!request && (
        <footer className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
          {chosen.length > 0 && (
            <button className="lib-btn" onClick={() => change({ ...shelf, selected: [] })}>
              已选 {chosen.length} <X />
            </button>
          )}
          {one && (
            <>
              {one.type === "image" && (
                <>
                  <button className="lib-btn" onClick={() => edit(one)}>
                    精修
                  </button>
                  <button className="lib-btn" onClick={() => continueFrom(one)}>
                    继续创作
                  </button>
                </>
              )}
              <button className="lib-btn" onClick={() => review(one.id)}>
                请同事确认
              </button>
              <button className="lib-btn" onClick={() => locate(one.nodeId)}>
                定位来源
              </button>
              {(!one.derived||one.type==="image")&&<button className="lib-btn" onClick={() => useOutput(one)}>
                {one.derived ? "替换下游输入" : "设为输出"}
              </button>}
              {one.type==="image" && one.original && items.some((r) => r.id === one.original) && (
                <button className="lib-btn" onClick={() => compare([one.original!, one.id])}>
                  对比原图
                </button>
              )}
            </>
          )}
          {chosen.length > 1 && chosen.length <= 4 && chosen.every((r) => r.type === "image") && (
            <button className="lib-btn" onClick={() => compare(chosen.map((r) => r.id))}>
              对比
            </button>
          )}
          <select className="cv-sort ml-auto" aria-label="导出目录" value={by} onChange={(e) => setBy(e.target.value)}>
            {["商品", "分组", "项目"].map((b) => (
              <option key={b} value={b}>
                按{b}
              </option>
            ))}
          </select>
          {!chosen.length && (
            <button disabled={!visible.length} className="lib-btn" onClick={() => deliver(visible, by)}>
              导出全部
            </button>
          )}
          <button className="cv-primary" disabled={!chosen.length && !picks.length} onClick={() => deliver(chosen.length ? chosen : picks, by)}>
            {chosen.length ? "导出所选" : "导出精选 · " + picks.length}
          </button>
        </footer>
      )}
    </section>
  );
}
