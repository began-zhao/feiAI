"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "./icon";

const ITEMS: { href: string; label: string; icon: IconName }[] = [
  { href: "/studio", label: "创作工作台", icon: "grid" },
  { href: "/edit", label: "图片编辑", icon: "wand" },
  { href: "/products", label: "商品库", icon: "package" },
  { href: "/templates", label: "模板", icon: "sparkle" },
  { href: "/canvas", label: "画布", icon: "nodes" },
  { href: "/batch", label: "批量生产", icon: "layers" },
  { href: "/layouts", label: "排版", icon: "artboard" },
  { href: "/tasks", label: "任务中心", icon: "clock" },
  { href: "/assets", label: "作品库", icon: "image" },
];

function RailLink({ href, label, icon }: { href: string; label: string; icon: IconName }) {
  const active = usePathname().startsWith(href);
  return (
    <Link
      href={href}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      title={label}
      className={`grid size-10 place-items-center rounded-[10px] transition-colors duration-150 ${
        active ? "bg-selected text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
      }`}
    >
      <Icon name={icon} size={18} />
    </Link>
  );
}

export function Rail({ isAdmin }: { isAdmin: boolean }) {
  return (
    <nav
      aria-label="主导航"
      className="flex shrink-0 gap-1.5 border-line max-md:w-full max-md:overflow-x-auto max-md:border-b max-md:px-3 max-md:py-2 md:sticky md:top-0 md:h-[calc(100dvh-53px)] md:w-14 md:flex-col md:items-center md:self-start md:border-r md:py-3"
    >
      {ITEMS.map((it) => (
        <RailLink key={it.href} {...it} />
      ))}
      <div className="flex-1" />
      {isAdmin && <RailLink href="/admin" label="管理后台" icon="settings" />}
    </nav>
  );
}
