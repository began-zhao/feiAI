/**
 * 每个页面对应 apps/web/src/app/(app) 下的一个服务端页面：数据从模拟服务端取，界面是同一个组件。
 */
import { lazy, useEffect, useState } from "react";
import { AdminScreen } from "@/components/admin/admin-screen";
import { DeveloperScreen } from "@/components/developer/developer-screen";
import { AssetLibrary } from "@/components/assets/asset-library";
import { BatchList } from "@/components/batch/batch-list";
import { BatchReview } from "@/components/batch/batch-review";
import { NewBatchForm } from "@/components/batch/new-batch-form";
import { LayoutList } from "@/components/layout/layout-list";
import { ImageEditor } from "@/components/edit/image-editor";
import { editorKey } from "@/lib/edit-source";
import { ProductsScreen } from "@/components/products/products-screen";
import { TemplatesScreen } from "@/components/templates/templates-screen";
import { SkillsScreen } from "@/components/library/skills";
import { Studio } from "@/components/studio/studio";
import { TasksScreen } from "@/components/tasks/tasks-screen";
import { PageError } from "./page-error";
import type { PageData, PageName } from "./protocol";
import { router, useRouterState } from "./router";


// 画布（React Flow）和排版编辑器（字体解析）体积大，单独拆包
const CanvasEditor = lazy(async () => ({ default: (await import("@/components/canvas/editor")).CanvasEditor }));
const LayoutEditor = lazy(async () => {
  try {
    return { default: (await import("@/components/layout/editor")).LayoutEditor };
  } catch (error) {
    if (!(error instanceof TypeError) || !/dynamic.*import|import.*module/i.test(error.message)) throw error;
    return { default: LayoutLoadRetry };
  }
});

function LayoutLoadRetry() {
  const [retried] = useState(() => Boolean(history.state?.layoutRetried));
  useEffect(() => {
    // 旧标签页可能仍在请求上次构建的文件。只为当前历史记录刷新一次。
    if (history.state?.layoutRetried) return;
    history.replaceState({ ...history.state, layoutRetried: true }, "");
    location.reload();
  }, []);
  if (!retried) return <div role="status" className="m-auto text-sm text-fg-2">正在重新加载排版编辑器…</div>;
  return (
    <main className="grid flex-1 place-content-center gap-4 text-center text-sm">
      <p>排版编辑器加载失败，请检查网络后重试。</p>
      <div className="flex justify-center gap-2">
        <button className="lib-btn" onClick={() => router.push("/layouts")}>返回排版列表</button>
        <button className="lib-btn primary" onClick={() => location.reload()}>重新加载</button>
      </div>
    </main>
  );
}

/** 取页面数据。地址变了重新取（先清空）；refresh 时保留旧数据直到新数据回来，不闪烁。 */
export function usePageData<N extends PageName>(name: N, params: Record<string, string> = {}): PageData[N] | null {
  const { search, version } = useRouterState();
  const q = new URLSearchParams(search);
  for (const [k, v] of Object.entries(params)) q.set(k, v);
  const url = `/api/__demo/page/${name}${q.size ? `?${q}` : ""}`;
  const [state, setState] = useState<{ url: string; data: PageData[N] } | null>(null);
  const [error, setError] = useState<PageError | null>(null);

  useEffect(() => {
    let live = true;
    fetch(url)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new PageError(res.status, (json as { error?: string }).error ?? `加载失败（${res.status}）`);
        if (live) setState({ url, data: json as PageData[N] });
      })
      .catch((err: unknown) => live && setError(err instanceof PageError ? err : new PageError(0, "加载失败")));
    return () => {
      live = false;
    };
  }, [url, version]);

  if (error) throw error;
  return state && state.url === url ? state.data : null;
}

export function SkillsPage() {
  const d = usePageData("studio");
  return d && <SkillsScreen {...d} />;
}

export function StudioPage() {
  const d = usePageData("studio");
  return d && <Studio {...d} />;
}

export function ProductsPage() {
  const d = usePageData("products");
  return d && <ProductsScreen {...d} />;
}

export function TemplatesPage() {
  const d = usePageData("templates");
  return d && <TemplatesScreen {...d} />;
}

export function AssetsPage() {
  const d = usePageData("assets");
  return d && <AssetLibrary {...d} />;
}

export function TasksPage() {
  const d = usePageData("tasks");
  return d && <TasksScreen tasks={d.tasks} />;
}

export function BatchListPage() {
  const d = usePageData("batches");
  return d && <BatchList batches={d.batches} />;
}

export function BatchNewPage() {
  const d = usePageData("batch-new");
  return d && <NewBatchForm {...d} />;
}

export function BatchPage({ id }: { id: string }) {
  const d = usePageData("batch", { id });
  return d && <BatchReview key={d.initial.id} initial={d.initial} presets={d.presets} />;
}

export function CanvasListPage() {
  const { search } = useRouterState();
  useEffect(() => {
    const sub = new URLSearchParams(search).get("tab") === "workflows" ? "&sub=workflows" : "";
    router.replace(`/assets?tab=canvases${sub}`);
  }, [search]);
  return null;
}

export function CanvasPage({ id }: { id: string }) {
  const d = usePageData("canvas", { id });
  return d && <CanvasEditor {...d} />;
}

export function EditPage() {
  const d = usePageData("edit");
  return d && <ImageEditor key={editorKey(d.source, d.history, d.src)} source={d.source} missing={d.missing} history={d.history} models={d.models} recent={d.recent} />;
}

export function LayoutsPage() {
  const d = usePageData("layouts");
  return d && <LayoutList layouts={d.layouts} />;
}

export function LayoutPage({ id }: { id: string }) {
  const d = usePageData("layout", { id });
  useEffect(() => {
    // 和正式版一样提前下载版式用到的字体
    for (const f of d?.fonts ?? []) {
      const link = document.createElement("link");
      link.rel = "preload";
      link.as = "fetch";
      link.crossOrigin = "anonymous";
      link.href = `/api/fonts/${f}`;
      document.head.append(link);
    }
  }, [d?.fonts]);
  return d && <LayoutEditor layout={d.layout} products={d.products} />;
}

export function DeveloperPage() {
  const d = usePageData("developer");
  return d && <DeveloperScreen {...d} />;
}

export function AdminPage() {
  const d = usePageData("admin");
  return d && <AdminScreen {...d} />;
}
