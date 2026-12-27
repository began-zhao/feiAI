"use client";

import { useRef, useState } from "react";
import { ChevronDown, ChevronRight, Ellipsis, Star } from "lucide-react";
import { Modal } from "../library/parts";
import { isActive, isGen, currentTask, type FlowNode, type CanvasEdge } from "./graph";
import type { TaskView } from "@/lib/types";
import type { Work } from "./results";

export function groupOf(n?: FlowNode) {
  return { groupId: n?.groupId, section: n?.section, groupColor: n?.groupColor };
}

// 旧画布只有组名。同一组首次保存后使用独立标识。
export function loadGroups(nodes: FlowNode[]) {
  const legacy = new Map<string, string>();
  return nodes.map((n, index) => {
    if (!n.section || n.groupId) return n;
    if (!legacy.has(n.section)) legacy.set(n.section, "legacy-" + index + "-" + n.id.replace(/[^a-zA-Z0-9_-]/g, "_"));
    return { ...n, groupId: legacy.get(n.section) };
  });
}

export function arrangeGroup(list: FlowNode[], edges: CanvasEdge[], layout: string) {
  const left = Math.min(...list.map((n) => n.position.x)),
    top = Math.min(...list.map((n) => n.position.y));
  const ids = new Set(list.map((n) => n.id));
  const cols = new Map<string, number>();
  const ordered = [...list].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  const positions = new Map<string, { x: number; y: number }>();
  const rows = new Map<number, number>();
  const pending = new Set(ordered);
  while (pending.size) {
    const before = pending.size;
    for (const n of pending) {
      const parents = edges.filter((e) => e.target === n.id && ids.has(e.source)).map((e) => e.source);
      if (parents.some((id) => !cols.has(id))) continue;
      const level = Math.max(0, ...parents.map((id) => cols.get(id)! + 1));
      cols.set(n.id, level);
      const i = positions.size;
      const col = layout === "水平" ? i : layout === "垂直" ? 0 : layout === "宫格" ? i % Math.ceil(Math.sqrt(list.length)) : level;
      const y = rows.get(col) ?? top;
      positions.set(n.id, { x: left + col * 298, y });
      rows.set(col, y + (n.measured?.height ?? (isGen(n) ? 320 : 170)) + 66);
      pending.delete(n);
    }
    if (before === pending.size) break;
  }
  return positions;
}

export function GroupFrame({
  list,
  works,
  tasks,
  zoom,
  folded,
  active,
  toggle,
  select,
  manage,
  move,
}: {
  list: FlowNode[];
  works: Work[];
  tasks: Map<string, TaskView>;
  zoom: number;
  folded: boolean;
  active: boolean;
  toggle: () => void;
  select: () => void;
  manage: () => void;
  move: (dx: number, dy: number) => void;
}) {
  const first = list[0]!;
  const start = useRef<{ x: number; y: number } | null>(null);
  const x = Math.min(...list.map((n) => n.position.x)) - 22;
  const y = Math.min(...list.map((n) => n.position.y)) - 26;
  const scale = 1 / zoom;
  const w = Math.max(...list.map((n) => n.position.x + (n.measured?.width ?? 230))) - x + 22;
  const h = Math.max(...list.map((n) => n.position.y + (n.measured?.height ?? 180))) - y + 22;
  const runs = list.flatMap((n) => (isGen(n) ? [currentTask(n.data, tasks)] : []));
  const failed = runs.filter((t) => t?.status === "failed").length;
  const running = runs.filter((t) => isActive(t)).length;
  const picks = works.filter((r) => r.picked);
  const cover = picks[0] ?? works[0];
  const color = first.groupColor ?? "#8092ac";
  return (
    <div
      className="cv-group"
      data-active={active}
      style={{
        left: x,
        top: y,
        width: folded ? 252 * scale : w,
        height: folded ? 144 * scale : h,
        borderColor: color + (active ? "ee" : "65"),
        backgroundColor: color + "0b",
      }}
    >
      <div
        className="cv-heading nodrag nopan"
        style={{ transform: "scale(" + scale + ")", width: folded ? 252 : Math.max(172, Math.min(370, w / scale)) }}
      >
        <button aria-label={folded ? "展开分组" : "折叠分组"} onClick={toggle}>
          {folded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        </button>
        <button
          className="min-w-0 flex-1 cursor-grab touch-none truncate text-left active:cursor-grabbing"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") select();
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            select();
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { x: e.clientX, y: e.clientY };
          }}
          onLostPointerCapture={() => {
            start.current = null;
          }}
          onPointerMove={(e) => {
            if (!start.current) return;
            move((e.clientX - start.current.x) / zoom, (e.clientY - start.current.y) / zoom);
            start.current = { x: e.clientX, y: e.clientY };
          }}
        >
          {first.section}
        </button>
        <span>{works.length} 项</span>
        {picks.length > 0 && (
          <span className="flex items-center gap-0.5">
            <Star size={11} fill="currentColor" />
            {picks.length}
          </span>
        )}
        {running > 0 && (
          <span>
            运行中 {running}/{runs.length}
          </span>
        )}
        {failed > 0 && <span className="text-danger">{failed} 失败</span>}
        <button aria-label={"管理分组 " + first.section} onClick={manage}>
          <Ellipsis size={16} />
        </button>
      </div>
      {folded && (
        <button className="nodrag nopan pointer-events-auto block size-full overflow-hidden rounded-2xl" onClick={toggle}>
          {cover ? (
            <img className="size-full object-contain" src={cover.posterUrl ?? cover.url} alt={first.section} />
          ) : (
            <span>{list.length} 个节点</span>
          )}
        </button>
      )}
    </div>
  );
}

export function GroupForm({
  rows,
  initial,
  close,
  save,
}: {
  rows: { n: FlowNode; label: string; thumb?: string | null }[];
  initial: string[];
  close: () => void;
  save: (ids: string[], name: string, color: string) => void;
}) {
  const [ids, setIds] = useState(initial);
  const [name, setName] = useState("");
  const [color, setColor] = useState("#8092ac");
  return (
    <Modal title="新建分组" width={420} close={close}>
      <form
        className="cv-sheet"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && ids.length >= 2) save(ids, name.trim(), color);
        }}
      >
        <input
          className="cv-field"
          autoFocus
          placeholder="分组名称"
          aria-label="分组名称"
          maxLength={60}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Colors value={color} change={setColor} />
        <div className="text-fg-3">选择至少两个节点 · 已选 {ids.length} 项</div>
        <div className="thin-scroll max-h-[42dvh] overflow-auto">
          {rows.map(({ n, label, thumb }) => (
            <label key={n.id} className="flex cursor-pointer items-center gap-2 rounded-xl p-2 hover:bg-hover">
              <input
                type="checkbox"
                checked={ids.includes(n.id)}
                onChange={(e) => setIds(e.target.checked ? [...ids, n.id] : ids.filter((id) => id !== n.id))}
              />
              {thumb && <img src={thumb} alt="" className="size-8 rounded-lg object-cover" />}
              <span className="truncate">{label}</span>
              {n.section && <span className="ml-auto max-w-32 shrink-0 truncate text-fg-3">移出 {n.section}</span>}
            </label>
          ))}
        </div>
        <button className="cv-primary" disabled={!name.trim() || ids.length < 2}>
          创建分组
        </button>
      </form>
    </Modal>
  );
}

export function Colors({ value, change }: { value?: string; change: (v: string) => void }) {
  return (
    <div className="flex items-center gap-3 text-fg-3">
      分组颜色
      {["#8092ac", "#7389da", "#b498cc", "#ce8b6d", "#57a996"].map((color, i) => (
        <button
          type="button"
          key={color}
          aria-label={["灰蓝", "蓝色", "紫色", "橙色", "绿色"][i]}
          aria-pressed={value === color}
          className="size-4 rounded-full ring-offset-2 ring-offset-panel aria-pressed:ring-1 aria-pressed:ring-fg"
          style={{ background: color }}
          onClick={() => change(color)}
        />
      ))}
    </div>
  );
}
