"use client";

import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, Check, ChevronDown, FolderPlus, SlidersHorizontal, Store, Tag, X } from "lucide-react";
import { useId, useState } from "react";
import Link from "next/link";
import { pendingReviews, type Project } from "@/lib/library";
import { Modal, SearchBox } from "./parts";
import { useLibrary } from "./context";

const keys = { brand: "品牌", shop: "店铺", campaign: "活动" };
const icons = { brand: Tag, shop: Store, campaign: CalendarDays };
const names = Object.keys(keys) as (keyof Project)[];
export const anyProject = { brand: "", shop: "", campaign: "" };

function ProjectSelect({
  field,
  options,
  value,
  select,
}: {
  field: keyof Project;
  options: string[];
  value: string;
  select: (value: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const label = keys[field];
  const Icon = icons[field];
  const all = "全部" + label;
  const term = query.trim().toLowerCase();
  const choices = term ? options.filter((v) => v.toLowerCase().includes(term)) : ["", ...options];
  return (
    <div className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-3">
      <label htmlFor={id} className="flex items-center gap-2 text-[13px] font-medium text-fg-2">
        <Icon aria-hidden className="size-4 text-fg-3" strokeWidth={1.7} />
        {label}
      </label>
      <Popover.Root
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setQuery("");
        }}
      >
        <Popover.Trigger
          id={id}
          className="flex h-10 items-center justify-between gap-2 rounded-xl border border-line bg-pill px-3 text-[13px] transition-colors hover:bg-hover aria-expanded:border-fg-3"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              e.currentTarget.click();
            }
          }}
        >
          <span title={value} className={value ? "truncate font-medium" : "truncate text-fg-2"}>{value || all}</span>
          <ChevronDown className={`size-4 shrink-0 text-fg-3 transition-transform ${open ? "rotate-180" : ""}`} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            sideOffset={5}
            collisionPadding={12}
            aria-label={label}
            className="z-[80] flex w-[var(--radix-popover-trigger-width)] flex-col rounded-2xl border border-border-strong bg-panel p-1.5 text-fg shadow-float"
            style={{ maxHeight: "min(300px,var(--radix-popover-content-available-height))" }}
            onOpenAutoFocus={(e) => {
              const menu = e.target as HTMLElement;
              const target = menu.querySelector<HTMLElement>("input") ?? menu.querySelector<HTMLElement>("[aria-pressed=true]");
              if (target) {
                e.preventDefault();
                target.focus();
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              const rows = Array.from(e.currentTarget.querySelectorAll("button"));
              const i = rows.indexOf(e.target as HTMLButtonElement);
              if (i < 0 && e.key === "Enter" && term) rows[0]?.click();
              if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
              e.preventDefault();
              const next = e.key === "ArrowDown" ? i + 1 : i - 1;
              (rows[next] ?? e.currentTarget.querySelector("input") ?? rows[next < 0 ? rows.length - 1 : 0])?.focus();
            }}
          >
            {options.length > 6 && <SearchBox value={query} set={setQuery} placeholder={"搜索" + label} />}
            <div className="thin-scroll min-h-0 overflow-y-auto">
              {choices.map((choice) => (
                <button
                  key={choice}
                  title={choice || all}
                  aria-pressed={choice === value}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-[13px] hover:bg-hover focus-visible:bg-hover focus-visible:outline-none aria-pressed:bg-pill aria-pressed:font-medium"
                  onClick={() => {
                    select(choice);
                    setOpen(false);
                  }}
                >
                  <span className="truncate">{choice || all}</span>
                  {choice === value && <Check className="size-4 shrink-0" />}
                </button>
              ))}
              {!choices.length && <p className="py-4 text-center text-xs text-fg-3">未找到匹配的{label}</p>}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}

export function ProjectTools({ ids, filter, change }: { ids?: string[]; filter?: Project; change?: (p: Project) => void }) {
  const { data, save } = useLibrary();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(filter ?? anyProject);
  const [views, setViews] = useState<Project[]>([]);
  const rows = data?.projects ?? [];
  const storageKey = "fei:views:" + data?.me;
  const active = filter && Object.values(filter).filter(Boolean).join(" · ");
  function show() {
    setValue(filter ?? anyProject);
    setViews(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
    setOpen(true);
  }
  const saveViews = (v: Project[]) => {
    localStorage.setItem(storageKey, JSON.stringify(v));
    setViews(v);
  };
  return (
    <>
      <button className="lib-btn" onClick={show}>
        {ids ? <FolderPlus /> : <SlidersHorizontal />}
        {ids ? "加入活动" : <span className="max-w-[min(32vw,320px)] truncate" title={active}>{active || "品牌 / 店铺 / 活动"}</span>}
      </button>
      {open && (
        <Modal title={ids ? "加入活动 · " + ids.length + " 项" : "按品牌、店铺和活动筛选"} width={480} close={() => setOpen(false)}>
          <div className="space-y-4 p-5">
            {ids && rows.length > 0 && (
              <div className="lib-actions">
                {rows.map((p, i) => (
                  <button key={i} className="lib-btn" onClick={() => setValue({ brand: p.brand, shop: p.shop, campaign: p.campaign })}>
                    {p.campaign} · {p.shop}
                  </button>
                ))}
              </div>
            )}
            {!ids &&
              views.map((p, i) => (
                <div key={i} className="flex gap-2">
                  <button
                    className="lib-btn min-w-0 flex-1"
                    onClick={() => {
                      change?.(p);
                      setOpen(false);
                    }}
                  >
                    <span className="truncate">{Object.values(p).filter(Boolean).join(" · ")}</span>
                  </button>
                  <button className="lib-icon" aria-label="删除视图" onClick={() => saveViews(views.filter((_, j) => i !== j))}>
                    <X />
                  </button>
                </div>
              ))}
            {names.map((k) => {
              const options = [...new Set(rows.map((p) => p[k]).filter(Boolean))];
              const select = (v: string) => setValue({ ...value, [k]: v });
              if (!ids) return <ProjectSelect key={k} field={k} options={options} value={value[k]} select={select} />;
              return (
                <label className="lib-field" key={k}>
                  {keys[k]}
                  <input
                    className="lib-input"
                    list={"options-" + k}
                    maxLength={80}
                    placeholder={"选择或输入" + keys[k]}
                    value={value[k]}
                    onChange={(e) => select(e.target.value)}
                  />
                  <datalist id={"options-" + k}>
                    {options.map((v) => (
                      <option key={v} value={v} />
                    ))}
                  </datalist>
                </label>
              );
            })}
            <div className="flex justify-end gap-2">
              {ids ? (
                <button
                  disabled={names.some((k) => !value[k].trim())}
                  className="lib-btn primary"
                  onClick={async () => {
                    if (await save({ type: "project", project: value, ids }, "已加入活动")) setOpen(false);
                  }}
                >
                  确认加入
                </button>
              ) : (
                <>
                  <button
                    className="lib-btn mr-auto"
                    onClick={() => {
                      change?.(anyProject);
                      setOpen(false);
                    }}
                  >
                    重置
                  </button>
                  <button
                    className="lib-btn"
                    disabled={!Object.values(value).some(Boolean)}
                    onClick={() => saveViews([value, ...views.filter((v) => names.some((k) => value[k] !== v[k]))])}
                  >
                    保存视图
                  </button>
                  <button
                    className="lib-btn primary"
                    onClick={() => {
                      change?.(value);
                      setOpen(false);
                    }}
                  >
                    应用
                  </button>
                </>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Inbox({ close }: { close: () => void }) {
  const { data } = useLibrary();
  const notes = data ? pendingReviews(data.notes, data.me) : [];
  if (!notes.length) return null;
  return (
    <div className="thin-scroll max-h-44 overflow-auto border-t border-line py-2">
      <h3 className="px-2 text-xs font-medium">待我确认 · {notes.length}</h3>
      {notes.map((n) => (
        <Link
          key={n.result}
          onClick={close}
          className="block truncate rounded-xl p-2 text-xs text-fg-2 hover:bg-hover"
          href={"/assets?review=1&result=" + n.result}
        >
          {n.author} · {n.text || "请确认作品"}
        </Link>
      ))}
    </div>
  );
}
