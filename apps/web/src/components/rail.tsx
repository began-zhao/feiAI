"use client";

import {
  Images,
  Layers,
  LayoutTemplate,
  Library,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sparkles,
  Wand2,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { BatchSummaryView } from "@/lib/types";
import { BrandLogo } from "./brand-logo";
import { toast } from "./toast";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  match?: (pathname: string) => boolean;
}

interface RecentCanvas {
  id: string;
  name: string;
  nodes: number;
  updatedAt: string;
}

/** 6 个正交主导航项：保持视觉纯净，底部只保留可精确定位的「最近画布」与「最近批量」。 */
const PRIMARY_ITEMS: NavItem[] = [
  { href: "/studio", label: "创作", icon: Sparkles },
  { href: "/edit", label: "图片精修", icon: Wand2 },
  { href: "/batch", label: "批量生产", icon: Layers },
  {
    href: "/layouts",
    label: "模板排版",
    icon: LayoutTemplate,
    match: (p) => p.startsWith("/layouts") || p.startsWith("/templates"),
  },
  { href: "/skills", label: "技能库", icon: Library },
  {
    href: "/assets",
    label: "资产中心",
    icon: Images,
    match: (p) => p.startsWith("/assets") || p === "/canvas",
  },
  { href: "/products", label: "商品库", icon: Package },
];

function NavLink({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = item.match ? item.match(pathname) : pathname.startsWith(item.href);
  const IconComp = item.icon;

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-label={item.label}
      aria-current={active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={`pressable flex h-9 items-center gap-2.5 rounded-xl text-[13px] font-medium ${
        collapsed ? "justify-center px-0" : "px-2.5"
      } ${active ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"}`}
    >
      <IconComp className="size-4 shrink-0" strokeWidth={1.75} />
      {!collapsed && <span className="truncate">{item.label}</span>}
    </Link>
  );
}

function HistorySection({
  canvases,
  batches,
  creatingCanvas,
  onCreateCanvas,
  onNavigate,
}: {
  canvases: RecentCanvas[];
  batches: BatchSummaryView[];
  creatingCanvas: boolean;
  onCreateCanvas: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <div className="space-y-4 border-t border-line pt-3.5">
      {/* 最近画布 */}
      <div>
        <div className="mb-1 flex items-center justify-between px-2.5 text-[11px] font-medium text-fg-3">
          <span>最近画布</span>
          <div className="flex items-center gap-0.5">
            <Link
              href="/assets?tab=canvases"
              onClick={onNavigate}
              className="rounded px-1 py-0.5 text-[10.5px] text-fg-3 transition-colors hover:text-fg"
            >
              全部
            </Link>
            <button
              type="button"
              disabled={creatingCanvas}
              onClick={onCreateCanvas}
              title="新建空白画布"
              aria-label="新建空白画布"
              className="grid size-5 place-items-center rounded-md text-fg-3 transition-colors hover:bg-hover hover:text-fg disabled:opacity-40"
            >
              <Plus className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        </div>
        {canvases.length === 0 ? (
          <p className="px-2.5 py-1.5 text-[11.5px] text-fg-3">暂无画布，点右上 + 创建</p>
        ) : (
          <div className="space-y-0.5">
            {canvases.map((c) => {
              const active = pathname === `/canvas/${c.id}`;
              return (
                <Link
                  key={c.id}
                  href={`/canvas/${c.id}`}
                  onClick={onNavigate}
                  title={c.name}
                  className={`group flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs transition-colors ${
                    active ? "bg-pill-active font-medium text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                  }`}
                >
                  <Workflow className="size-3.5 shrink-0 text-fg-3 group-hover:text-fg-2" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="shrink-0 text-[10.5px] text-fg-3 tabular-nums">{c.nodes}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {/* 最近批量 */}
      <div>
        <div className="mb-1 flex items-center justify-between px-2.5 text-[11px] font-medium text-fg-3">
          <span>最近批量</span>
          <Link
            href="/batch/new"
            onClick={onNavigate}
            title="新建批量任务"
            aria-label="新建批量任务"
            className="grid size-5 place-items-center rounded-md text-fg-3 transition-colors hover:bg-hover hover:text-fg"
          >
            <Plus className="size-3.5" strokeWidth={2} />
          </Link>
        </div>
        {batches.length === 0 ? (
          <p className="px-2.5 py-1.5 text-[11.5px] text-fg-3">暂无批量任务</p>
        ) : (
          <div className="space-y-0.5">
            {batches.map((b) => {
              const active = pathname === `/batch/${b.id}`;
              const running = b.active > 0;
              return (
                <Link
                  key={b.id}
                  href={`/batch/${b.id}`}
                  onClick={onNavigate}
                  title={b.name}
                  className={`flex h-8 items-center justify-between gap-2 rounded-lg px-2.5 text-xs transition-colors ${
                    active ? "bg-pill-active font-medium text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{b.name}</span>
                  <span
                    className={`shrink-0 text-[10.5px] tabular-nums ${
                      running ? "text-accent-text" : b.failed > 0 ? "text-danger" : "text-success-text"
                    }`}
                  >
                    {b.succeeded}/{b.cells}{b.failed > 0 && ` · ${b.failed} 失败`}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function Rail({
  mobileOpen = false,
  onCloseMobile,
}: {
  isAdmin?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const editing = pathname === "/edit" && !!params.get("src");
  const [preferred, setCollapsed] = useState(false);
  const [expandedInEditor, setExpandedInEditor] = useState(false);
  const collapsed = editing ? !expandedInEditor : preferred;
  useEffect(() => {
    if (!editing) setExpandedInEditor(false);
  }, [editing]);
  const [canvases, setCanvases] = useState<RecentCanvas[]>([]);
  const [batches, setBatches] = useState<BatchSummaryView[]>([]);
  const [creatingCanvas, setCreatingCanvas] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("feiai:sidebar-collapsed") === "1") setCollapsed(true);
    } catch {
      // 隐私模式下忽略 localStorage 错误
    }
  }, []);

  const loadRecent = useCallback(async () => {
    const [cRes, bRes] = await Promise.all([
      api<{ canvases: RecentCanvas[] }>("/api/canvases"),
      api<{ batches: BatchSummaryView[] }>("/api/batches"),
    ]);
    if (cRes.ok) setCanvases(cRes.data.canvases.slice(0, 3));
    if (bRes.ok) setBatches(bRes.data.batches.slice(0, 2));
  }, []);

  useEffect(() => {
    void loadRecent();
    const onRefresh = () => void loadRecent();
    window.addEventListener("feiai:history-refresh", onRefresh);
    return () => window.removeEventListener("feiai:history-refresh", onRefresh);
  }, [loadRecent, pathname]);

  async function quickCreateCanvas() {
    if (creatingCanvas) return;
    setCreatingCanvas(true);
    const res = await api<{ id: string }>("/api/canvases", { method: "POST", body: { name: "未命名画布" } });
    setCreatingCanvas(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onCloseMobile?.();
    router.push(`/canvas/${res.data.id}`);
  }

  function toggleCollapse() {
    if (editing) return setExpandedInEditor((open) => !open);
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("feiai:sidebar-collapsed", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }

  return (
    <>
      {/* 桌面端可折叠侧边栏 */}
      <aside
        aria-label="主导航"
        style={{ height: "calc(100dvh - var(--notice-h, 0px))" }}
        className={`sticky top-0 hidden shrink-0 flex-col border-r border-line bg-sidebar transition-[width] duration-200 md:flex ${
          collapsed ? "w-[62px]" : "w-[220px]"
        }`}
      >
        <div
          className={`flex h-13 shrink-0 items-center border-b border-line ${
            collapsed ? "justify-center px-2" : "justify-between px-3.5"
          }`}
        >
          <Link href="/studio" className="flex min-w-0 items-center gap-2.5">
            <BrandLogo size={28} />
            {!collapsed && <span className="truncate text-sm font-semibold tracking-tight text-fg">feiAI</span>}
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={toggleCollapse}
              title="折叠侧边栏"
              aria-label="折叠侧边栏"
              className="grid size-7 place-items-center rounded-lg text-fg-3 transition-colors hover:bg-hover hover:text-fg"
            >
              <PanelLeftClose className="size-4" strokeWidth={1.75} />
            </button>
          )}
        </div>

        <nav className="thin-scroll flex-1 space-y-4 overflow-y-auto p-2.5">
          <div className="space-y-0.5">
            {PRIMARY_ITEMS.map((item) => (
              <NavLink key={item.href} item={item} collapsed={collapsed} />
            ))}
          </div>

          {!collapsed && (
            <HistorySection
              canvases={canvases}
              batches={batches}
              creatingCanvas={creatingCanvas}
              onCreateCanvas={() => void quickCreateCanvas()}
            />
          )}
        </nav>

        {collapsed && (
          <div className="flex justify-center border-t border-line p-2.5">
            <button
              type="button"
              onClick={toggleCollapse}
              title="展开侧边栏"
              aria-label="展开侧边栏"
              className="grid size-8 place-items-center rounded-xl text-fg-3 transition-colors hover:bg-hover hover:text-fg"
            >
              <PanelLeftOpen className="size-4" strokeWidth={1.75} />
            </button>
          </div>
        )}
      </aside>

      {/* 移动端 / 半屏分屏抽屉导航 (<768px) */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            onClick={onCloseMobile}
            className="fade-in fixed inset-0 backdrop-blur-xs"
            style={{ background: "var(--backdrop)" }}
          />
          <aside className="fade-in fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-border-strong bg-sidebar shadow-float">
            <div className="flex h-13 items-center justify-between border-b border-line px-4">
              <Link href="/studio" onClick={onCloseMobile} className="flex items-center gap-2.5">
                <BrandLogo size={26} />
                <span className="text-sm font-semibold tracking-tight">feiAI</span>
              </Link>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="关闭导航"
                className="grid size-7 place-items-center rounded-lg text-fg-2 hover:bg-hover"
              >
                <X className="size-4" strokeWidth={1.75} />
              </button>
            </div>
            <nav className="thin-scroll flex-1 space-y-4 overflow-y-auto p-3">
              <div className="space-y-0.5">
                {PRIMARY_ITEMS.map((item) => (
                  <NavLink key={item.href} item={item} collapsed={false} onNavigate={onCloseMobile} />
                ))}
              </div>
              <HistorySection
                canvases={canvases}
                batches={batches}
                creatingCanvas={creatingCanvas}
                onCreateCanvas={() => void quickCreateCanvas()}
                onNavigate={onCloseMobile}
              />
            </nav>
          </aside>
        </div>
      )}
    </>
  );
}
