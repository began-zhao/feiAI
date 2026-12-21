"use client";

import { useEffect, useMemo, useState } from "react";
import { Info, Workflow, ArrowUpRight, Copy, Layers } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { recommended, type TeamCase } from "@/lib/library";
import type { WorkflowView } from "@/lib/types";
import { toast } from "../toast";
import { useLibrary } from "./context";
import { Cover, Favorite, Modal, SearchBox } from "./parts";
import { UseDialog, type Catalog, type Selection } from "./generator";

const steps: Record<string, string> = {
  product: "商品输入",
  template: "风格模板",
  generate: "生成主图",
  video: "生成视频",
  edit: "图片精修",
  export: "导出",
  text: "提示词",
  image: "参考图",
  upload: "上传素材",
};
type Node = {
  id: string;
  type: string;
  data: { prompt?: string; text?: string; ratio?: string; count?: number; duration?: number; modelKey?: string; templateId?: string };
};
export function FlowDialog({ flow, close, catalog }: { flow: WorkflowView; close: () => void; catalog: Catalog }) {
  const router = useRouter();
  const [idx, set] = useState(0);
  const [busy, pending] = useState(false);
  const [story, setStory] = useState(false);
  const nodes = flow.graph.nodes as Node[];
  const node = nodes[idx];
  const d = node?.data;
  const tpl = catalog.templates.find((t) => t.id === d?.templateId);
  async function fork() {
    pending(true);
    const r = await api<{ id: string }>("/api/workflows/" + flow.id + "/fork", { method: "POST" });
    pending(false);
    if (r.ok) router.push("/canvas/" + r.data.id);
    else toast.error(r.error);
  }
  return (
    <Modal title={flow.name + "　·　v" + flow.version} close={close}>
      <div className="lib-flow">
        <nav className="thin-scroll space-y-1 overflow-auto border-r border-line p-3">
          {nodes.map((x, i) => (
            <button
              key={x.id}
              className="lib-tab !h-11 w-full !justify-start"
              aria-selected={idx === i && !story}
              onClick={() => {
                set(i);
                setStory(false);
              }}
            >
              <span className="mr-2 font-mono text-fg-3">{String(i + 1).padStart(2, "0")}</span>
              {steps[x.type] ?? x.type}
            </button>
          ))}
        </nav>
        <section className="thin-scroll space-y-5 overflow-auto bg-bg/55 p-6">
          <div className="flex gap-2">
            {["节点详情", "流程总览"].map((t, i) => (
              <button className="lib-tab" aria-selected={story === !!i} key={t} onClick={() => setStory(!!i)}>
                {t}
              </button>
            ))}
          </div>
          <p className="lib-muted">{flow.description}</p>
          {story ? (
            <div className="space-y-2">
              {nodes.map((x, i) => (
                <button
                  key={x.id}
                  className="flex w-full items-center gap-4 rounded-xl border border-line bg-pill p-4 text-left text-xs hover:bg-hover"
                  onClick={() => {
                    setStory(false);
                    set(i);
                  }}
                >
                  <span className="text-fg-3">{i + 1}</span>
                  <b>{steps[x.type] ?? x.type}</b>
                  <span className="flex-1 truncate text-fg-2">
                    {x.data.prompt || x.data.text || catalog.templates.find((t) => t.id === x.data.templateId)?.name}
                  </span>
                  <ArrowUpRight className="size-4" />
                </button>
              ))}
            </div>
          ) : (
            node && (
              <article className="space-y-5 rounded-2xl border border-line bg-panel p-6">
                <h3 className="text-lg font-semibold">{steps[node.type] ?? node.type}</h3>
                {tpl?.coverUrl && <img className="max-h-48 rounded-xl" alt="" src={tpl.coverUrl} />}
                <p className="text-sm leading-7 text-fg-2">
                  {d?.prompt || d?.text || tpl?.name || (node.type === "product" ? "使用时关联本次商品" : "沿用上游节点的输出")}
                </p>
                <p className="lib-muted">
                  {[
                    catalog.models.find((m) => m.providerId + "::" + m.id === d?.modelKey)?.name,
                    d?.ratio,
                    d?.count && d.count + " 份",
                    d?.duration && d.duration + " 秒",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {flow.form.outputs
                  .filter((o) => o.node === node.id)
                  .map((o) => (
                    <p key={o.label} className="text-xs text-success-text">
                      输出 · {o.label}
                    </p>
                  ))}
              </article>
            )
          )}
        </section>
      </div>
      <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line p-4">
        <span className="lib-muted mr-auto">
          {flow.author} · {nodes.length} 个节点
        </span>
        <Link className="lib-btn" href={"/batch/new?workflow=" + flow.id}>
          <Layers />
          用于批量生产
        </Link>
        <button disabled={busy} className="lib-btn primary" onClick={() => void fork()}>
          <Copy />
          复制到我的画布
        </button>
      </footer>
    </Modal>
  );
}

export function CaseWall({
  catalog,
  workflows,
  productId,
  apply,
  onTask,
}: {
  catalog: Catalog;
  workflows: WorkflowView[];
  productId?: string;
  apply: (s: Selection) => void;
  onTask: () => void;
}) {
  const { data } = useLibrary();
  const [order, setOrder] = useState("推荐");
  const [ranking, setRanking] = useState<Map<string, number>>();
  useEffect(() => {
    // 浏览或收藏会更新统计，保持本轮浏览的位置，重新进入推荐时再排序。
    if (order === "推荐" && !ranking && data?.cases.length) {
      setRanking(new Map(recommended(data.cases).map((c, i) => [c.result, i])));
    }
  }, [data, order, ranking]);
  const [filter, setFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string>();
  const [flow, setFlow] = useState<WorkflowView>();
  const [info, setInfo] = useState(false);
  const [cols, setCols] = useState(5);
  const [params] = useState(() => (typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(location.search)));
  useEffect(() => {
    const resize = () => setCols(innerWidth <= 720 ? 2 : innerWidth <= 960 ? 3 : innerWidth <= 1180 ? 4 : 5);
    resize();
    window.addEventListener("resize", resize);
    setOpen(params.get("case") || undefined);
    return () => window.removeEventListener("resize", resize);
  }, [params]);
  const shown = useMemo(() => {
    const all = data?.cases ?? [];
    const sorted =
      order !== "推荐"
        ? [...all].sort((a, b) => b.created - a.created)
        : ranking
          ? [...all].sort((a, b) => (ranking.get(a.result) ?? ranking.size) - (ranking.get(b.result) ?? ranking.size))
          : recommended(all);
    return sorted.filter(
      (c) =>
        (order !== "我的收藏" || data?.hearts.includes("case:" + c.result)) &&
        (filter === "全部" || filter === (c.asset.type === "video" ? "视频" : "图片")) &&
        (c.name + c.prompt + c.author + c.asset.templateName).toLowerCase().includes(query.toLowerCase()),
    );
  }, [data, query, order, filter, ranking]);
  const selected = data?.cases.find((c) => c.result === open);
  const items: (TeamCase | WorkflowView)[] = [...shown];
  if (filter === "全部" || filter === "工作流") {
    workflows
      .filter(
        (w) =>
          (w.name + w.description).toLowerCase().includes(query.toLowerCase()) &&
          (order !== "我的收藏" || data?.hearts.includes("flow:" + w.id)),
      )
      .forEach((w, i) => items.splice(2 + i * 6, 0, w));
  }
  const columns = Array.from({ length: cols }, () => ({ height: 0, list: [] as typeof items }));
  for (const item of items) {
    const col = columns.reduce((a, b) => (a.height <= b.height ? a : b));
    col.list.push(item);
    col.height += "asset" in item ? (item.asset.height || 1) / (item.asset.width || 1) : 1.22;
  }
  const [immersive, setImmersive] = useState(false);
  const change = (n: number, full: boolean) => {
    setImmersive(full);
    const pos = shown.findIndex((c) => c.result === open);
    setOpen(shown[(pos + n + shown.length) % shown.length]?.result);
  };
  return (
    <section>
      <div className="mb-5 flex flex-wrap items-center gap-x-1 gap-y-3">
        <h2 className="mr-3 font-semibold">团队案例</h2>
        {["推荐", "最新", "我的收藏"].map((t) => (
          <button key={t} className="lib-line mx-2 !h-8 !text-xs" aria-selected={t === order} onClick={() => { setOrder(t); setRanking(undefined); }}>
            {t}
          </button>
        ))}
        <button className="lib-tab !px-1" title="推荐规则" onClick={() => setInfo(true)}>
          <Info />
        </button>
        <i className="mx-2 h-4 border-l border-line" />
        {["全部", "图片", "视频", "工作流"].map((t) => (
          <button className="lib-tab !h-8" aria-selected={filter === t} key={t} onClick={() => setFilter(t)}>
            {t}
          </button>
        ))}
        <div className="ml-auto w-56 max-sm:w-full">
          <SearchBox placeholder="搜索案例、风格" value={query} set={setQuery} />
        </div>
      </div>
      <div className="lib-wall">
        {columns.map((col, i) => (
          <div key={i} className="min-w-0 space-y-3.5">
            {col.list.map((item) => {
              const c = "asset" in item ? item : undefined;
              const a = c?.asset;
              const w = "graph" in item ? item : undefined;
              const template = (w?.graph.nodes as Node[] | undefined)?.find((x) => x.type === "template")?.data.templateId;
              const image = a?.posterUrl ?? a?.url ?? catalog.templates.find((t) => t.id === template)?.coverUrl ?? undefined;
              const id = c ? "case:" + c.result : "flow:" + w!.id;
              return (
                <div className="group" key={id}>
                  <Cover
                    title={item.name}
                    image={image}
                    video={a?.type === "video" ? a.url : undefined}
                    ratio={a?.width && a.height ? a.width + "/" + a.height : "4/5"}
                    open={() => (w ? setFlow(w) : setOpen(c!.result))}
                  >
                    <div className="absolute top-3 left-3">
                      <Favorite id={id} />
                    </div>
                    {w && (
                      <span className="pointer-events-none absolute top-3 right-3 flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[11px] text-white">
                        <Workflow className="size-3" />
                        工作流
                      </span>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 space-y-2 bg-gradient-to-t from-black/85 to-transparent p-4 pt-16 text-white opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      <h3 className="truncate text-sm font-semibold">{item.name}</h3>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate">{item.author}</span>
                        <span className="shrink-0 rounded-full bg-white px-2.5 py-1.5 font-medium text-black">
                          {w ? "查看工作流" : "换商品复刻"}
                        </span>
                      </div>
                    </div>
                  </Cover>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {data && !items.length && (
        <div className="lib-empty">{query || order === "我的收藏" ? "暂无匹配的案例" : "从作品详情分享案例后，会显示在这里"}</div>
      )}
      {selected && (
        <UseDialog
          key={selected.result}
          startImmersive={immersive}
          example={selected}
          catalog={catalog}
          initialProduct={params.get("case") === selected.result ? (params.get("productId") ?? productId) : productId}
          initialTask={params.get("case") === selected.result ? (params.get("task") ?? undefined) : undefined}
          close={() => {
            setOpen(undefined);
            setImmersive(false);
            if (params.has("case")) history.replaceState(null, "", "/studio");
          }}
          apply={apply}
          move={shown.length > 1 ? change : undefined}
          onTask={onTask}
        />
      )}
      {flow && <FlowDialog flow={flow} close={() => setFlow(undefined)} catalog={catalog} />}
      {info && (
        <Modal title="团队推荐" close={() => setInfo(false)} width={440}>
          <p className="p-5 text-sm leading-7 text-fg-2">
            成员主动分享的案例按团队收藏率推荐，同一人只算一次，不计作者本人。新案例会获得展示机会，也会穿插常用案例和已发布的团队工作流。个人收藏与交付精选互不影响。
          </p>
        </Modal>
      )}
    </section>
  );
}
