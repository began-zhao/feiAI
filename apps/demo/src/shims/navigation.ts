/** next/navigation 的替身。 */
import { useMemo } from "react";
import { navigate, router, useRouterState } from "../router";
import { useRouteParams } from "../params";

export function useRouter() {
  return router;
}

export function usePathname(): string {
  return useRouterState().pathname;
}

export function useSearchParams(): URLSearchParams {
  const { search } = useRouterState();
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function useParams<T extends Record<string, string> = Record<string, string>>(): T {
  return useRouteParams() as T;
}

export function redirect(href: string): never {
  navigate(href, { replace: true });
  throw new Error(`redirect: ${href}`);
}

export function notFound(): never {
  throw new Error("notFound");
}
