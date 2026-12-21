import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { Icon } from "@/components/icon";
import { Landing } from "./landing";
import { PageError } from "./page-error";
import { ParamsContext } from "./params";
import type { PageData } from "./protocol";
import { navigate, refresh, useRouterState } from "./router";

export const REPO_URL = "https://github.com/began-zhao/feiAI";

/** 应用页面按需加载：首页不用下载编辑器的代码 */
type Pages = Omit<typeof import("./pages"), "usePageData">;
const page = <K extends keyof Pages>(name: K) => lazy(async () => ({ default: (await import("./pages"))[name] }));
const SkillsPage = page("SkillsPage");
const StudioPage = page("StudioPage");
const ProductsPage = page("ProductsPage");
const TemplatesPage = page("TemplatesPage");
const AssetsPage = page("AssetsPage");
const TasksPage = page("TasksPage");
const BatchListPage = page("BatchListPage");
const BatchNewPage = page("BatchNewPage");
const BatchPage = page("BatchPage");
const CanvasListPage = page("CanvasListPage");
const CanvasPage = page("CanvasPage");
const EditPage = page("EditPage");
const LayoutsPage = page("LayoutsPage");
const LayoutPage = page("LayoutPage");
const AdminPage = page("AdminPage");
const DeveloperPage = page("DeveloperPage");

type Route = { pattern: RegExp; keys: string[]; render: (p: Record<string, string>) => ReactNode };
const route = (path: string, render: Route["render"]): Route => {
  const keys: string[] = [];
  const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, k: string) => (keys.push(k), "([^/]+)"))}/?$`);
  return { pattern, keys, render };
};

const APP_ROUTES: Route[] = [
  route("/skills", () => <SkillsPage />),
  route("/studio", () => <StudioPage />),
  route("/products", () => <ProductsPage />),
  route("/templates", () => <TemplatesPage />),
  route("/assets", () => <AssetsPage />),
  route("/tasks", () => <TasksPage />),
  route("/batch", () => <BatchListPage />),
  route("/batch/new", () => <BatchNewPage />),
  route("/batch/:id", (p) => <BatchPage id={p.id!} />),
  route("/canvas", () => <CanvasListPage />),
  route("/canvas/:id", (p) => <CanvasPage id={p.id!} />),
  route("/edit", () => <EditPage />),
  route("/layouts", () => <LayoutsPage />),
  route("/layouts/:id", (p) => <LayoutPage id={p.id!} />),
  route("/admin", () => <AdminPage />),
  route("/developer", () => <DeveloperPage />),
];

function match(pathname: string) {
  for (const r of APP_ROUTES) {
    const m = r.pattern.exec(pathname);
    if (m) return { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1]!)])) };
  }
  return null;
}

export function App() {
  const { pathname } = useRouterState();

  // 演示站不需要登录
  useEffect(() => {
    if (pathname === "/login") navigate("/studio", { replace: true });
  }, [pathname]);

  if (pathname === "/" || pathname === "/index.html") return <Landing />;
  const m = match(pathname);
  return (
    <DemoShell>
      <ParamsContext.Provider value={m?.params ?? {}}>
        <PageBoundary key={pathname}>
          <Suspense fallback={null}>{m ? m.r.render(m.params) : pathname === "/login" ? null : <NotFound />}</Suspense>
        </PageBoundary>
      </ParamsContext.Provider>
    </DemoShell>
  );
}

function DemoShell({ children }: { children: ReactNode }) {
  const { version } = useRouterState();
  const [me, setMe] = useState<PageData["me"] | null>(null);
  useEffect(() => {
    void fetch("/api/__demo/page/me")
      .then((r) => r.json())
      .then((d: PageData["me"]) => setMe(d));
  }, [version]);
  if (!me) return null;
  return (
    <AppShell user={me.user} notice={<DemoBar />}>
      {children}
    </AppShell>
  );
}

/** 顶部的演示说明条：始终可见，说明数据来源，并提供重置。 */
function DemoBar() {
  const [busy, setBusy] = useState(false);
  async function reset() {
    if (!confirm("清除你在演示里做的改动（新建的批次、画布、勾选等），恢复成初始的示例数据？")) return;
    setBusy(true);
    await fetch("/api/__demo/reset", { method: "POST" });
    setBusy(false);
    window.dispatchEvent(new Event("feiai:history-refresh"));
    refresh();
  }
  return (
    <div
      role="note"
      className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-panel px-4 py-1.5 text-[12px] text-fg-2"
    >
      <span className="inline-flex h-5 items-center rounded bg-accent-soft px-1.5 text-[11px] font-semibold tracking-wide text-accent-text">
        DEMO
      </span>
      <span className="min-w-0 flex-1">
        <span className="max-sm:hidden">演示模式：生成结果来自预置的示例数据，不会调用 AI 模型；你的操作只保存在这个浏览器里。</span>
        <span className="sm:hidden">结果是预置示例，不调用 AI 模型</span>
      </span>
      <button type="button" onClick={reset} disabled={busy} aria-label="重置演示数据" className="text-fg-2 underline-offset-2 hover:text-fg hover:underline disabled:opacity-50">
        {busy ? "正在重置…" : <>重置<span className="max-sm:hidden">演示数据</span></>}
      </button>
      <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-fg-2 underline-offset-2 hover:text-fg hover:underline">
        <span className="max-sm:hidden">部署自己的 feiAI</span>
        <span className="sm:hidden">源码</span>
        <Icon name="external" size={12} />
      </a>
    </div>
  );
}

function NotFound({ message = "页面不存在" }: { message?: string }) {
  return (
    <main className="grid flex-1 place-items-center px-6 py-24 text-center">
      <div>
        <div className="text-[15px] font-semibold">{message}</div>
        <p className="mt-2 text-[13px] text-fg-3">可能已经被删除，或者是演示数据重置之前的链接。</p>
        <button type="button" onClick={() => navigate("/studio")} className="mt-5 text-[13px] text-accent-text underline-offset-2 hover:underline">
          回到工作台
        </button>
      </div>
    </main>
  );
}

class PageBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    if (e instanceof PageError && e.status === 404) return <NotFound message={e.message} />;
    return <NotFound message={e.message || "出错了"} />;
  }
}
