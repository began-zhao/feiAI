/**
 * 演示站的客户端路由：history API + useSyncExternalStore。
 * web 的组件通过 next/link、next/navigation 的替身（src/shims）使用它，行为对齐 Next 的 App Router：
 * - push / replace 换地址，默认滚动到顶部
 * - refresh 不换地址，只让当前页面重新取数据（对应服务端组件重新渲染）
 */
import { useSyncExternalStore } from "react";

export interface RouterState {
  pathname: string;
  search: string;
  /** refresh 一次加 1，页面据此重新取数据 */
  version: number;
}

let state: RouterState = { pathname: location.pathname, search: location.search, version: 0 };
const listeners = new Set<() => void>();

function set(next: Partial<RouterState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

window.addEventListener("popstate", () => set({ pathname: location.pathname, search: location.search }));

export function useRouterState(): RouterState {
  return useSyncExternalStore(subscribe, () => state);
}

export function navigate(href: string, opts: { replace?: boolean; scroll?: boolean } = {}) {
  const url = new URL(href, location.href);
  if (url.origin !== location.origin) {
    location.assign(url.href);
    return;
  }
  const path = url.pathname + url.search + url.hash;
  if (opts.replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  set({ pathname: url.pathname, search: url.search });
  if (opts.scroll !== false) window.scrollTo(0, 0);
}

export function refresh() {
  set({ version: state.version + 1 });
}

export const router = {
  push: (href: string, opts?: { scroll?: boolean }) => navigate(href, opts),
  replace: (href: string, opts?: { scroll?: boolean }) => navigate(href, { ...opts, replace: true }),
  refresh,
  back: () => history.back(),
  forward: () => history.forward(),
  prefetch: (_href: string) => {},
};
