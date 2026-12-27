"use client";

import * as Popover from "@radix-ui/react-popover";
import { MessageSquare, Video, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { lazy, Suspense, useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { Library } from "@/lib/library";
import type { AssetView } from "@/lib/types";
import { toast } from "../toast";
import { useLibrary } from "./context";

const Lightbox = lazy(() => import("../assets/lightbox").then((m) => ({ default: m.Lightbox })));
const tabs = { pending: "待我确认", sent: "我发起的", done: "已完成" };
type Row = Library["reviews"][number];

export function ReviewInbox({start}:{start?:()=>void}={}) {
  const { data, refresh, seen } = useLibrary();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [selection, setTab] = useState<keyof typeof tabs>();
  const [asset, setAsset] = useState<AssetView>();
  const [review, setReview] = useState(true);
  const [loading, setLoading] = useState("");
  useEffect(() => { setAsset(undefined); }, [pathname]);

  const rows = data?.reviews ?? [];
  const pending = rows.filter((r) => r.group === "pending").length;
  const unread = (r: Row) => r.latest.from !== data?.me && r.latest.type !== "request" && r.latest.created > (seen[r.result] ?? 0);
  const fresh = rows.find(unread);
  const fallback = rows.find((r) => r.group === "sent") ?? rows[0];
  const tab = selection ?? (pending ? "pending" : fresh?.group ?? fallback?.group ?? "pending");
  const list = rows.filter((r) => r.group === tab);

  async function show(row: Row) {
    setLoading(row.result);
    const res = await api<{ items: AssetView[] }>("/api/assets?result=" + encodeURIComponent(row.result));
    setLoading("");
    if (!res.ok) return toast.error(res.error);
    const item = res.data.items.find((a) => a.id === row.result);
    if (!item) return toast.error("作品已不可用");
    setOpen(false);
    setReview(true);
    setAsset(item);
  }

  return (
    <>
      <Popover.Root open={open} onOpenChange={(v) => {
        setOpen(v);
        if (v) {
          void refresh();
          setTab(undefined);
        }
      }}>
        <Popover.Trigger asChild>
          <button type="button" aria-label="同事确认" title={pending ? "待我确认 · " + pending : fresh ? "协作有更新" : "同事确认"}
            className={start?"cv-review glass-sm relative flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs text-fg":"relative grid size-8 shrink-0 place-items-center rounded-full text-fg-2 transition-colors hover:bg-hover hover:text-fg data-[state=open]:bg-pill-active"}>
            <MessageSquare className="size-[17px]" strokeWidth={1.75} />{start&&<span>同事确认</span>}
            {pending > 0 ? (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-accent px-1 text-[10px] leading-4 font-semibold text-white">{pending > 99 ? "99+" : pending}</span>
            ) : fresh && <span className="absolute top-1 right-1 size-2 rounded-full bg-accent ring-2 ring-bg" />}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="end" sideOffset={8} collisionPadding={12} aria-label="同事确认"
            className="fade-in z-50 flex max-h-[var(--radix-popover-content-available-height)] w-[380px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-border-strong bg-panel text-xs text-fg shadow-float">
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <h2 className="text-[13px] font-semibold">同事确认</h2>
              {start&&<button className="lib-btn ml-auto mr-2" onClick={()=>{setOpen(false);start()}}>发起确认</button>}
              <Popover.Close aria-label="关闭" className="grid size-6 place-items-center rounded-full text-fg-3 hover:bg-hover"><X className="size-4" /></Popover.Close>
            </div>
            <div className="flex gap-5 border-b border-line px-4">
              {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
                <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}
                  className="flex items-center gap-1.5 border-b-2 border-transparent py-2 text-fg-3 hover:text-fg aria-pressed:border-fg aria-pressed:font-medium aria-pressed:text-fg">
                  {tabs[key]}{key === "pending" && pending > 0 ? " " + pending : rows.some((r) => r.group === key && unread(r)) && <span className="size-1.5 rounded-full bg-accent" />}
                </button>
              ))}
            </div>
            <div key={tab} className="thin-scroll max-h-[360px] overflow-y-auto p-1.5">
              {list.map((r) => (
                <button key={r.result} disabled={!!loading} onClick={() => void show(r)}
                  className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-hover focus-visible:bg-hover">
                  {r.image ? <img src={r.image} alt="" loading="lazy" className="size-11 shrink-0 rounded-lg object-cover" /> : <Video className="size-11 shrink-0 p-3" />}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium">{r.title}</span>
                      {unread(r) && <span className="size-1.5 shrink-0 rounded-full bg-accent" />}
                      <time className="ml-auto shrink-0 text-[10px] text-fg-3">{new Date(r.latest.created).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
                    </span>
                    <span className="mt-1 flex gap-2 text-fg-3">
                      <span className="truncate">{r.latest.from === data?.me ? "我 → " : ""}{r.peer} · {r.latest.text}</span>
                      <span className="ml-auto shrink-0 text-[11px]">{loading === r.result ? "打开中…" : r.group === "sent" ? r.status : ""}</span>
                    </span>
                  </span>
                </button>
              ))}
              {!list.length && <p className="py-10 text-center text-fg-3">{!data ? "正在加载…" : tab === "pending" ? "暂无需要你确认的作品" : tab === "sent" ? "暂无等待同事确认的作品" : "暂无已完成的确认"}</p>}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {asset && (
        <Suspense fallback={null}>
          <Lightbox asset={asset} versions={[]} position="同事确认" review={review} setReview={setReview}
            onClose={() => setAsset(undefined)}
            actions={<Link className="lib-btn" href={"/assets?result=" + asset.id} onClick={() => setAsset(undefined)}>在资产中心打开</Link>} />
        </Suspense>
      )}
    </>
  );
}
