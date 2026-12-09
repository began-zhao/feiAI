/** next/link 的替身：站内链接走演示站的客户端路由。 */
import type { AnchorHTMLAttributes, Ref } from "react";
import { navigate } from "../router";

type Href = string | { pathname?: string; query?: Record<string, string | number | undefined> };

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: Href;
  replace?: boolean;
  scroll?: boolean;
  prefetch?: boolean | null;
  ref?: Ref<HTMLAnchorElement>;
}

function toUrl(href: Href): string {
  if (typeof href === "string") return href;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(href.query ?? {})) if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return `${href.pathname ?? location.pathname}${s ? `?${s}` : ""}`;
}

export default function Link({ href, replace, scroll, prefetch: _prefetch, onClick, ...rest }: LinkProps) {
  const url = toUrl(href);
  return (
    <a
      {...rest}
      href={url}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if ((rest.target && rest.target !== "_self") || rest.download !== undefined) return;
        if (new URL(url, location.href).origin !== location.origin) return;
        e.preventDefault();
        navigate(url, { replace, scroll });
      }}
    />
  );
}
