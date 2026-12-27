import Link from "next/link";
import { useLayoutEffect, type ReactNode } from "react";
import { useConsole } from "./console-state";

export type ConsoleTab = "overview" | "models" | "members" | "tokens" | "docs" | "mcp";

interface TabDef {
  id: ConsoleTab;
  label: string;
  href: string;
  count?: number;
}

/**
 * 管理与 API 统一双行无边框顶栏（与资产中心、商品库、模板排版视觉语法 1:1 对齐）。
 * 管理员展示「团队管理 + 开发者接入」全量标签；普通成员自动隐藏团队管理，零越权入口。
 */
export function ConsoleHeader({
  activeTab,
  isAdmin,
  subtitle,
  counts,
  primaryAction,
  row2Right,
}: {
  activeTab: ConsoleTab;
  isAdmin: boolean;
  subtitle?: string;
  counts?: { channels?: number; members?: number };
  primaryAction?: ReactNode;
  row2Right?: ReactNode;
}) {
  const { scroll } = useConsole();
  useLayoutEffect(() => {
    const y = scroll.current[activeTab] ?? 0;
    const frame = requestAnimationFrame(() => {
      if (!location.hash) window.scrollTo(0, y);
      const nav = document.querySelector('main nav [aria-current="page"]') as HTMLElement | null;
      if (nav?.parentElement) nav.parentElement.scrollLeft = nav.offsetLeft - 16;
    });
    const remember = () => { scroll.current[activeTab] = window.scrollY; };
    window.addEventListener("scroll", remember, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", remember);
    };
  }, [activeTab, scroll]);
  const adminGroup: TabDef[] = [
    { id: "overview", label: "用量概览", href: "/admin" },
    { id: "models", label: "模型渠道", href: "/admin?tab=models", count: counts?.channels },
    { id: "members", label: "成员与额度", href: "/admin?tab=members", count: counts?.members },
  ];

  const devGroup: TabDef[] = [
    { id: "tokens", label: isAdmin ? "API Token" : "个人 Token", href: isAdmin ? "/admin?tab=tokens" : "/developer" },
    { id: "docs", label: "开放接口文档", href: "/developer?tab=docs" },
    { id: "mcp", label: "MCP 接入", href: "/developer?tab=mcp" },
  ];

  const renderTab = (t: TabDef) => {
    const active = activeTab === t.id;
    return (
      <Link
        key={t.id}
        href={t.href}
        aria-current={active ? "page" : undefined}
        className={`relative pb-2.5 pt-0.5 text-[13px] font-medium transition-colors ${
          active ? "font-semibold text-fg" : "text-fg-3 hover:text-fg-2"
        }`}
      >
        <span>{t.label}</span>
        {t.count !== undefined && (
          <span className="ml-1.5 text-[11.5px] font-normal text-fg-3 tabular-nums">{t.count}</span>
        )}
        {active && <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-fg" />}
      </Link>
    );
  };

  return (
    <header className="sticky top-12 z-20 space-y-3 bg-bg/95 px-4 pt-4 pb-2 backdrop-blur-md md:px-10">
      {/* Row 1：模块主标题 + 摘要 + 上下文纯白主 CTA */}
      <div className="flex min-h-11 items-center justify-between gap-3 border-b border-line pb-3">
        <div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
          <h1 className="text-sm font-semibold text-fg">{isAdmin ? "管理与 API" : "API 与 MCP"}</h1>
          {subtitle && <span className="hidden truncate text-xs text-fg-3 tabular-nums xl:inline">{subtitle}</span>}
        </div>
        {primaryAction && <div className="flex shrink-0 items-center gap-2 text-xs">{primaryAction}</div>}
      </div>

      {/* Row 2：无边框纯文字 + 2px 下划线标签条 + 右侧上下文工具 */}
      <div className="flex items-center justify-between gap-3 border-b border-line">
        <nav aria-label={isAdmin ? "管理与 API 导航" : "API 与 MCP 导航"} className="no-scrollbar relative flex min-w-0 items-center gap-5 overflow-x-auto whitespace-nowrap">
          {isAdmin && (
            <>
              {adminGroup.map(renderTab)}
              <span aria-hidden="true" className="mb-2 h-3.5 w-px shrink-0 bg-border-strong" />
            </>
          )}
          {devGroup.map(renderTab)}
        </nav>
        {row2Right && <div className="mb-2 flex shrink-0 items-center gap-2 text-xs">{row2Right}</div>}
      </div>
    </header>
  );
}
