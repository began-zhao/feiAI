import { Icon, type IconName } from "./icon";

export function ComingSoon({
  icon,
  title,
  version,
  children,
}: {
  icon: IconName;
  title: string;
  version: string;
  children: React.ReactNode;
}) {
  return (
    <main className="grid flex-1 place-items-center p-8">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-5 grid size-12 place-items-center rounded-xl border border-border bg-card text-fg-2">
          <Icon name={icon} size={22} />
        </div>
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-2">{children}</p>
        <span className="mt-4 inline-flex h-6 items-center rounded-md bg-accent-soft px-2 text-xs text-accent-text">
          计划在 {version} 推出
        </span>
      </div>
    </main>
  );
}
