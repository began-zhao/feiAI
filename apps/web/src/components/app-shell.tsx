import { Icon } from "./icon";
import { Rail } from "./rail";
import { ThemeToggle } from "./theme-toggle";
import { UserMenu } from "./user-menu";

export interface ShellUser {
  name: string;
  email: string;
  role: "admin" | "member";
  creditBalance: number;
}

/** 登录后的页面框架：顶栏（额度、主题、用户菜单）+ 左侧导航。notice 显示在顶栏上方（演示站用）。 */
export function AppShell({ user, notice, children }: { user: ShellUser; notice?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      {notice}
      <header className="flex min-h-13 flex-wrap items-center gap-3 border-b border-line px-4 py-2">
        <div className="grid size-[26px] place-items-center rounded-[7px] bg-accent text-[13px] font-bold text-accent-fg">f</div>
        <span className="text-sm font-semibold">feiAI</span>
        <div className="flex-1" />
        <span
          className="inline-flex h-[30px] items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs"
          title="可用额度"
        >
          <Icon name="sparkle" size={14} className="shrink-0 text-accent" />
          {user.creditBalance.toLocaleString("zh-CN")} 点
        </span>
        <ThemeToggle />
        <UserMenu name={user.name} email={user.email} role={user.role} />
      </header>
      <div className="flex flex-1 max-md:flex-col">
        <Rail isAdmin={user.role === "admin"} />
        <div className="flex min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
