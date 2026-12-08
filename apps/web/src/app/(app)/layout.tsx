import { Icon } from "@/components/icon";
import { Rail } from "@/components/rail";
import { ThemeToggle } from "@/components/theme-toggle";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <div className="flex min-h-dvh flex-col">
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
        <span
          className="grid size-7 place-items-center rounded-full bg-selected text-[11px]"
          title={`${user.name}（${user.email}）`}
        >
          {user.name.slice(0, 1)}
        </span>
      </header>
      <div className="flex flex-1 max-md:flex-col">
        <Rail />
        <div className="flex min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
