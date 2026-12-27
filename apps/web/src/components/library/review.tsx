"use client";

import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Clock, Focus, History, Send, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { reviewState, type Member } from "@/lib/library";
import type { AssetView } from "@/lib/types";
import { useLibrary } from "./context";

function Face({ name, index }: { name: string; index: number }) {
  const colors = [
    "bg-[#ead6c9] text-[#564339]",
    "bg-[#d8dfef] text-[#42516b]",
    "bg-[#d3e4df] text-[#36534d]",
    "bg-[#e8dff6] text-[#5f4d76]",
  ];
  return (
    <span
      aria-hidden
      className={"grid size-7 shrink-0 place-items-center rounded-full text-[11px] font-semibold " + colors[index % 4]}
    >
      {name.slice(0, 1)}
    </span>
  );
}

function Recipient({ people, member, select }: { people: Member[]; member: Member; select: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = (m: Member) => (
    <>
      <Face name={m.name} index={people.indexOf(m) + 1} />
      <span className="truncate font-medium">{m.name}</span>
      <span className="shrink-0 text-xs text-fg-3">{m.role === "admin" ? "管理员" : "团队成员"}</span>
    </>
  );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={trigger}
        className="flex w-full items-center gap-2.5 rounded-xl border border-line bg-pill px-3 py-2.5 text-[13px] hover:bg-hover aria-expanded:border-border-strong"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label(member)}
        <ChevronDown className={"ml-auto size-4 text-fg-3 " + (open ? "rotate-180" : "")} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={5}
          collisionPadding={12}
          className="thin-scroll z-[80] w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-2xl border border-border-strong bg-panel p-1.5 text-fg shadow-float"
          style={{ maxHeight: "min(260px,var(--radix-popover-content-available-height))" }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.target as HTMLElement).querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
          }}
          onEscapeKeyDown={() => trigger.current?.focus()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const rows = Array.from(e.currentTarget.querySelectorAll("button"));
            const i = rows.indexOf(e.target as HTMLButtonElement);
            rows[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? rows.length - 1
                  : (i + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length
            ]?.focus();
          }}
        >
          {people.map((m) => (
            <button
              key={m.id}
              aria-pressed={member.id === m.id}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] hover:bg-hover focus-visible:bg-hover focus-visible:outline-none aria-pressed:bg-pill"
              onClick={() => {
                setOpen(false);
                select(m.id);
              }}
            >
              {label(m)}
              {member.id === m.id && <Check className="ml-auto size-4" />}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

type Point = { x: number; y: number } | { time: number };
type Draft = { to?: string; text: string; point?: Point };
const drafts = new Map<string, Draft>();

export function useReview(asset: AssetView, open: boolean) {
  const { data, save, markSeen } = useLibrary();
  const notes = data?.notes.filter((n) => n.result === asset.id) ?? [];
  const { request, approved, status } = reviewState(notes);
  const latest = notes.at(-1);
  useEffect(() => {
    if (open && latest && latest.from !== data?.me && latest.type !== "request") {
      markSeen(asset.id, latest.created);
    }
  }, [open, latest, data?.me, asset.id, markSeen]);
  const key = [data?.me, asset.id, request?.created].join(":");
  const [current, setCurrent] = useState<{ key: string; draft: Draft }>();
  const draft = current?.key === key ? current.draft : (drafts.get(key) ?? { text: "" });
  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    drafts.set(key, next);
    setCurrent({ key, draft: next });
  }
  const [marking, setMarking] = useState(false);
  const [pending, setPending] = useState(false);
  const [focused, focus] = useState<number>();
  const input = useRef<HTMLTextAreaElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const bubbles = useRef(new Map<number, HTMLDivElement>());
  const pins = useRef(new Map<number, HTMLButtonElement>());
  const members = data?.members.filter((m) => m.id !== data.me) ?? [];
  const member = members.find((m) => m.id === draft.to) ?? members[0];
  const invited = !!request && request.to === data?.me;
  const writable = !request || invited || request.from === data?.me;
  const canMark = open && writable && !pending && (!!request || !!member);
  const point = draft.point;
  function locate(index: number, fromPin = false) {
    const n = notes[index]!;
    focus(index);
    if (n.time != null && video.current) {
      video.current.pause();
      video.current.currentTime = n.time;
    }
    const target = fromPin ? bubbles.current.get(index) : pins.current.get(index);
    target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }
  function mark(point: Point) {
    change({ point });
    focus(undefined);
    setMarking(false);
    input.current?.focus({ preventScroll: true });
  }
  async function submit(type: "request" | "reply" | "approve") {
    if (pending) return;
    setPending(true);
    const sent = await save(
      {
        type: "note",
        note: { type, result: asset.id, text: draft.text.trim(), to: type === "request" ? member?.id : undefined, ...point },
      },
      type === "request" ? "已发起确认" : type === "approve" ? "这版已确认 · 精选状态不变" : "已发送意见",
    );
    if (sent) {
      drafts.delete(key);
      setCurrent(undefined);
      setMarking(false);
      focus(undefined);
      requestAnimationFrame(() => bubbles.current.get(notes.length)?.scrollIntoView({ block: "nearest" }));
    }
    setPending(false);
  }
  const overlay = open && asset.type === "image" && (
    <div
      className={"absolute inset-0 " + (canMark && marking ? "pointer-events-auto cursor-crosshair" : "pointer-events-none")}
      onClick={(e) => {
        if (!canMark || !marking) return;
        const rect = e.currentTarget.getBoundingClientRect();
        mark({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
      }}
    >
      {notes.map(
        (n, i) =>
          n.x != null &&
          n.y != null && (
            <button
              key={i}
              ref={(el) => {
                if (el) pins.current.set(i, el);
                else pins.current.delete(i);
              }}
              className={"review-pin " + (marking ? "pointer-events-none" : "pointer-events-auto")}
              style={{ left: n.x * 100 + "%", top: n.y * 100 + "%" }}
              aria-label={"查看标注 " + (i + 1) + " 的意见"}
              aria-pressed={focused === i}
              onClick={() => locate(i, true)}
            >
              {i + 1}
            </button>
          ),
      )}
      {point && "x" in point && (
        <button
          className={"review-pin " + (marking ? "pointer-events-none" : "pointer-events-auto")}
          aria-label="编辑标注意见"
          style={{ left: point.x * 100 + "%", top: point.y * 100 + "%" }}
          onClick={() => input.current?.focus()}
        >
          +
        </button>
      )}
    </div>
  );
  return {
    open,
    notes,
    request,
    approved,
    status,
    invited,
    writable,
    members,
    member,
    draft,
    change,
    marking,
    setMarking,
    pending,
    focused,
    input,
    video,
    bubbles,
    locate,
    mark,
    submit,
    overlay,
  };
}

export function ReviewPanel({
  review: r,
  asset,
  version,
  onPrevious,
}: {
  review: ReturnType<typeof useReview>;
  asset: AssetView;
  version: string;
  onPrevious?: () => void;
}) {
  const { data } = useLibrary();
  if (!data) return <p className="lib-muted">正在加载协作记录…</p>;
  const { notes, request, invited, approved, member, draft, marking, pending } = r;
  const previous = asset.sourceResultId ? data.notes.filter((n) => n.result === asset.sourceResultId) : [];
  const recipient = data.members.find((m) => m.id === request?.to);
  const blocked = pending || (!request && !member);
  const point = draft.point;
  return (
    <>
      <div className="flex shrink-0 flex-col gap-3 text-[13px]">
        {previous.length > 0 &&
          (onPrevious ? (
            <button className="lib-btn self-start" onClick={onPrevious}>
              <History />
              上一版意见
            </button>
          ) : (
            <details className="rounded-xl bg-pill px-3 py-2.5 text-xs text-fg-2">
              <summary className="cursor-pointer">上一版意见</summary>
              {previous.map((n, i) => (
                <p key={i} className="mt-2 break-words leading-5">
                  {n.author} · {n.text || (n.type === "approve" ? "可以用" : "请帮忙看一下这版")}
                </p>
              ))}
            </details>
          ))}
        {request ? (
          <div className="flex items-center justify-between gap-2 text-xs text-fg-2">
            <span className="truncate">
              {version} · {recipient?.name ?? "已停用成员"}
            </span>
            <span className={"shrink-0 " + (approved ? "text-success-text" : "")}>{r.status}</span>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between">
              <strong className="font-medium">发给谁</strong>
              <span className="lib-muted">{version}</span>
            </div>
            {member ? (
              <Recipient
                people={r.members}
                member={member}
                select={(to) => {
                  r.change({ to });
                  r.input.current?.focus();
                }}
              />
            ) : (
              <p className="lib-muted">暂无其他团队成员，暂时无法发起确认。</p>
            )}
          </>
        )}
        {notes.length > 0 && (
          <div className="thin-scroll -mx-1.5 max-h-60 overflow-y-auto">
            {notes.map((n, i) => (
              <div
                key={i}
                ref={(el) => {
                  if (el) r.bubbles.current.set(i, el);
                  else r.bubbles.current.delete(i);
                }}
                className={"flex items-start gap-2.5 rounded-xl p-2 " + (r.focused === i ? "bg-pill-active" : "")}
              >
                <Face name={n.author} index={data.members.findIndex((m) => m.id === n.from)} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-h-6 items-center gap-2">
                    <span className="truncate font-medium" title={new Date(n.created).toLocaleString("zh-CN")}>
                      {n.author}
                    </span>
                    {n.type === "approve" && <Check className="size-4 text-success-text" aria-label="已确认" />}
                    {(n.x != null || n.time != null) && (
                      <button
                        onClick={() => r.locate(i)}
                        className="flex shrink-0 items-center gap-1 rounded-lg bg-pill px-2 py-1 text-xs hover:bg-pill-active"
                      >
                        {n.time != null ? (
                          <>
                            <Clock className="size-3.5" />
                            {n.time.toFixed(1)} 秒
                          </>
                        ) : (
                          <>
                            <Focus className="size-3.5" />
                            标注 {i + 1}
                          </>
                        )}
                      </button>
                    )}
                  </div>
                  <p className="mt-0.5 leading-relaxed whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]">
                    {n.text || (n.type === "approve" ? "可以用" : "请帮忙看一下这版")}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
        {r.writable && (
          <>
            <div className="overflow-hidden rounded-[14px] border border-line bg-pill focus-within:border-border-strong">
              <textarea
                ref={r.input}
                className="thin-scroll block min-h-24 w-full resize-none bg-transparent px-3.5 py-3 leading-relaxed outline-none placeholder:text-fg-3"
                rows={3}
                maxLength={500}
                disabled={blocked}
                value={draft.text}
                onChange={(e) => r.change({ text: e.target.value })}
                placeholder={!request ? "想请同事重点看哪里？" : invited ? "回复这条意见…" : "补充说明…"}
              />
              <div className="flex items-center justify-between border-t border-line p-2">
                <button
                  className="lib-tab !h-8 !px-2 disabled:opacity-50"
                  aria-pressed={marking}
                  disabled={blocked}
                  onClick={() => {
                    const player = r.video.current;
                    if (player) {
                      player.pause();
                      r.mark({ time: player.currentTime });
                    } else r.setMarking(!marking);
                  }}
                >
                  {marking ? (
                    <>
                      <X />
                      取消标注
                    </>
                  ) : asset.type==="audio"?<audio src={asset.url} controls/>:asset.type === "video" ? (
                    <>
                      <Clock />
                      标记此刻
                    </>
                  ) : (
                    <>
                      <Focus />
                      {point ? "重新标注" : "图上标注"}
                    </>
                  )}
                </button>
                {marking ? (
                  <span className="lib-muted">点击画面选择位置</span>
                ) : (
                  point && (
                    <button
                      className="lib-tab !h-8 !px-2"
                      disabled={blocked}
                      onClick={() => r.change({ point: undefined })}
                      title="移除标注"
                    >
                      {"time" in point ? point.time.toFixed(1) + " 秒" : "已标记位置"}
                      <X />
                    </button>
                  )
                )}
              </div>
            </div>
            {!request && <p className="lib-muted">仅确认当前版本，不影响精选和交付。</p>}
          </>
        )}
      </div>
      {r.writable && (
        <div className="sticky bottom-0 z-10 -mx-5 mt-auto flex shrink-0 gap-2 border-t border-line bg-panel px-5 py-3">
          {invited && !approved && (
            <button className="lib-btn flex-1 !h-10" disabled={pending || marking} onClick={() => void r.submit("approve")}>
              <Check />
              可以用
            </button>
          )}
          <button
            className="lib-btn primary flex-1 !h-10"
            disabled={blocked || marking || (!!request && !draft.text.trim())}
            onClick={() => void r.submit(request ? "reply" : "request")}
          >
            <Send />
            {request ? (invited ? "回复" : "补充说明") : "发起确认"}
          </button>
        </div>
      )}
    </>
  );
}
