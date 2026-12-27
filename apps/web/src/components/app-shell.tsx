"use client";

import { Menu, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ConsoleProvider } from "./admin/console-state";
import { BrandLogo } from "./brand-logo";
import { ReviewInbox } from "./library/review-inbox";
import { LibraryProvider } from "./library/context";
import { Rail } from "./rail";
import { TaskQueuePopover } from "./task-queue-popover";
import { ThemeToggle } from "./theme-toggle";
import { Toaster } from "./toast";
import { UserMenu } from "./user-menu";

export interface ShellUser {
  name: string;
  email: string;
  role: "admin" | "member";
  creditBalance: number;
}

/**
 * 登录后主框架：左侧可折叠导航 + 右侧无干扰顶栏（任务队列 / 积分 / 主题 / 个人菜单）。
 * 进入具体画布或排版编辑器时自动切换为全屏沉浸模式，把空间还给画布。
 */
export function AppShell({ user, notice, children }: { user: ShellUser; notice?: React.ReactNode; children: React.ReactNode }) {
  return <LibraryProvider key={user.email}><ConsoleProvider><Shell user={user} notice={notice}>{children}</Shell></ConsoleProvider></LibraryProvider>;
}

function Shell({ user, notice, children }: { user: ShellUser; notice?: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const immersive = pathname.startsWith("/canvas/") || pathname.startsWith("/layouts/");

  useEffect(() => {
    if (immersive) return;
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [immersive]);

  if (immersive) {
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-bg text-fg">
        {notice}
        <div className="flex min-h-0 flex-1">{children}</div>
        <Toaster />
      </div>
    );
  }

  const creditsPill = (
    <span
      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-pill px-2 sm:px-3 text-xs font-semibold tabular-nums text-fg transition-colors hover:bg-hover"
      title="当前可用额度"
    >
      <Sparkles className="size-3.5 shrink-0 text-accent" strokeWidth={2} />
      <span>{user.creditBalance.toLocaleString("zh-CN")}</span>
    </span>
  );

  return (
    <div
      className="flex min-h-dvh flex-col bg-bg text-fg"
      style={{ "--notice-h": notice ? "33px" : "0px", "--shell-top": notice ? "81px" : "48px" } as React.CSSProperties}
    >
      {notice}
      <div className="flex min-w-0 flex-1">
        <Rail isAdmin={user.role === "admin"} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />

        <div className="flex min-w-0 flex-1 flex-col">
          <header
            className={`sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-3 px-4 transition-colors duration-200 md:px-8 ${
              scrolled ? "bg-bg/84 backdrop-blur-md" : "bg-transparent"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex items-center gap-2.5 md:hidden">
                <button
                  type="button"
                  onClick={() => setMobileOpen(true)}
                  aria-label="打开导航"
                  className="grid size-8 place-items-center rounded-xl bg-pill text-fg hover:bg-hover"
                >
                  <Menu className="size-4" strokeWidth={1.75} />
                </button>
                <Link href="/studio" className="flex items-center gap-2">
                  <BrandLogo size={24} />
                  <span className="text-sm font-semibold max-[420px]:hidden">feiAI</span>
                </Link>
              </div>
              {pathname!=="/studio"&&<nav className="hidden gap-1 rounded-full bg-pill p-1 md:flex">
                <Link className="lib-tab !h-7 !rounded-full" href="/studio">创作与案例</Link>
                <Link className="lib-tab !h-7 !rounded-full" href="/studio?view=feed">生成记录</Link>
              </nav>}
              <div id="shell-topbar-left" className="flex min-w-0 items-center" />
            </div>

            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              <TaskQueuePopover />
              <ReviewInbox />

              {user.role === "admin" ? (
                <Link href="/admin" title="查看团队用量与额度">
                  {creditsPill}
                </Link>
              ) : (
                creditsPill
              )}

              <ThemeToggle />
              <UserMenu name={user.name} email={user.email} role={user.role} />
            </div>
          </header>

          <div className="flex min-w-0 flex-1 flex-col">{children}</div>
        </div>
      </div>
      <Toaster />
    </div>
  );
}
