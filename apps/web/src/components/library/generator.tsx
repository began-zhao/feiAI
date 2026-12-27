"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, ChevronRight, Copy, Loader2, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { fields, fromAsset, renderPrompt, type ListedSkill, type Skill, type TeamCase } from "@/lib/library";
import type { ModelView, ProductView, TaskView, TemplateView } from "@/lib/types";
import { toast } from "../toast";
import { ProductThumb } from "../product-thumb";
import { useLibrary } from "./context";
import { SaveActions, SkillForm, Variables } from "./forms";
import { Favorite, Modal, SearchBox, Viewer, type DetailMotion } from "./parts";

export type Catalog = { products: ProductView[]; models: ModelView[]; templates: TemplateView[] };
export type Selection = { skill: Skill; productId?: string; extra?: string };

export function sendSelection(selection: Selection, target: "studio" | "batch") {
  sessionStorage.setItem("fei:" + target, JSON.stringify(selection));
}

export function UseDialog({
  motion,
  origin,
  onEdit,
  entry,
  example,
  catalog,
  close,
  move,
  startImmersive,
  apply,
  initialProduct,
  initialTask,
  onTask,
}: DetailMotion & {
  onEdit?: () => void;
  entry?: ListedSkill;
  example?: TeamCase;
  catalog: Catalog;
  close: () => void;
  move?: (n: number, immersive: boolean) => void;
  startImmersive?: boolean;
  apply?: (selection: Selection) => void;
  initialProduct?: string;
  initialTask?: string;
  onTask?: () => void;
}) {
  const router = useRouter();
  const { data, save } = useLibrary();
  const a = example?.asset;
  const [skill, setSkill] = useState<Skill>(
    () => entry ?? { ...fromAsset(a!, example!.prompt), id: "case:" + example!.result, name: example!.name },
  );
  const [pid, setPid] = useState(initialProduct);
  const [extra, setExtra] = useState("");
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taskId, setTaskId] = useState(initialTask);
  const [task, setTask] = useState<TaskView>();
  const [error, setError] = useState("");
  const { models, products, templates } = catalog;
  const product = products.find((p) => p.id === pid);
  const available = models.filter((m) => m.tools.includes(skill.tool));
  const model = skill.model ? available.find((m) => m.providerId + "::" + m.id === skill.model) : available[0];
  const video = skill.tool === "video";
  const cost = (model?.creditsPerImage ?? 0) * (video ? skill.duration : 1);
  const need = skill.tool !== "free" || skill.prompt.includes("{商品}");
  const id = example ? "case:" + example.result : skill.id;
  const linked = data?.skills.find((x) => x.id === example?.skill);
  const text = renderPrompt(skill, product, extra);
  const result = task?.results[0];
  const selection = { skill, productId: product?.id, extra };
  const preview = result?.posterUrl ?? result?.url ?? a?.posterUrl ?? a?.url ?? entry?.image;
  const movie = result ? (result.type === "video" ? result.url : undefined) : a?.type === "video" ? a.url : entry?.video;
  const missingTemplate = skill.templateId && !templates.some((t) => t.id === skill.templateId);
  const running = busy || !!(taskId && !result && !error);
  const missing = fields(skill.prompt).find((k) => !skill.values[k]?.trim());
  const [showResult, setShowResult] = useState(true);
  useEffect(() => {
    if (!example) return;
    const timer = setTimeout(() => void save({ type: "mark", id, kind: "views", on: true }), 900);
    return () => clearTimeout(timer);
  }, [id, example?.result, save]);
  useEffect(() => {
    if (!taskId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const res = await api<{ tasks: TaskView[] }>("/api/tasks?ids=" + taskId);
      if (!live) return;
      const t = res.ok ? res.data.tasks[0] : undefined;
      if (!t) {
        setError(res.ok ? "未找到生成记录" : res.error);
        return;
      }
      setTask(t);
      if (t.id === initialTask && t.productId) setPid(t.productId);
      if (t.status === "failed" || t.status === "canceled") setError(t.errorLabel || t.error || "生成已取消");
      else if (t.status !== "succeeded") timer = setTimeout(poll, 1400);
      else if (!t.results.length) setError("结果不可用，请查看生成记录");
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [taskId]);

  async function generate() {
    if (!model || running) return;
    if (need && !product) {
      setPicker(true);
      return;
    }
    setError("");
    setBusy(true);
    const res = await api<{ id: string }>("/api/tasks", {
      body: {
        tool: skill.tool,
        providerId: model.providerId,
        modelId: model.id,
        templateId: skill.templateId,
        userPrompt: text,
        aspectRatio: skill.ratio,
        count: 1,
        productId: product?.id,
        ...(video ? { duration: skill.duration, videoMode: "first_frame", firstFrame: { kind: "product", id: product!.id } } : {}),
      },
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTask(undefined);
    setShowResult(true);
    setTaskId(res.data.id);
    void save({ type: "mark", id, kind: "uses", on: true });
    onTask?.();
    router.refresh();
  }
  function toDock() {
    if (apply) apply(selection);
    else {
      sendSelection(selection, "studio");
      router.push("/studio?use=skill");
    }
    close();
  }
  const selectProduct = (p: ProductView) => (
    <button
      key={p.id}
      disabled={!p.imageUrl}
      className={
        "flex min-w-0 items-center gap-2 rounded-xl border bg-pill p-2 text-left text-xs hover:bg-hover disabled:opacity-50 " +
        (pid === p.id ? "border-fg-2" : "border-border")
      }
      onClick={() => {
        setPid(p.id);
        setPicker(false);
        setQuery("");
      }}
    >
      <ProductThumb product={p} className="size-8 shrink-0 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{p.name}</span>
        {picker && <small className="text-fg-3">{p.sku}</small>}
      </span>
      {pid === p.id && <Check className="size-3.5 shrink-0" />}
    </button>
  );
  const back = example ? "/studio?case=" + example.result : "/skills?skill=" + encodeURIComponent(skill.id);
  const deep = back + "&task=" + taskId + (product ? "&productId=" + product.id : "");
  const panel = (
    <aside className="flex min-h-0 flex-col bg-panel">
      <div className="thin-scroll min-h-0 flex-1 space-y-5 overflow-auto p-5 md:p-6">
        <div className="space-y-2">
          <div className="lib-muted">
            {example?.author ?? entry?.author}　·　{example ? "团队案例" : skill.category}
          </div>
          <h2 className="text-xl font-semibold">{skill.name}</h2>
          {skill.desc && <p className="text-xs leading-5 text-fg-2">{skill.desc}</p>}
          <div className="lib-muted">
            {model?.name ?? "模型不可用"}　·　{skill.ratio}　·　{video ? skill.duration + " 秒" : "1 张"}
          </div>
          {example && (
            <div className="lib-actions">
              <Favorite id={id} />
              <span className="text-xs text-fg-2">收藏 {example.favs}</span>
              <button
                className="lib-tab"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(location.origin + back)
                    .then(() => toast.success("链接已复制"))
                    .catch(() => toast.error("浏览器未授权复制"))
                }
              >
                <Copy />
                复制链接
              </button>
            </div>
          )}
          {linked && (
            <Link href={"/skills?skill=" + encodeURIComponent(linked.id)} className="lib-btn">
              关联技能 · {linked.name}
              <ArrowRight />
            </Link>
          )}
        </div>
        {need && (
          <div className="space-y-2.5 border-t border-line pt-4">
            <div className="flex items-center justify-between text-xs font-medium">
              {example ? "替换我的商品" : "使用商品"}
              <button className="flex items-center gap-1 text-fg-3" onClick={() => setPicker(true)}>
                全部 {products.length} 款<ChevronRight className="size-3" />
              </button>
            </div>
            {example ? (
              <div className="grid grid-cols-2 gap-2">
                {[...(product ? [product] : []), ...products.filter((p) => p.id !== pid)].slice(0, 4).map(selectProduct)}
              </div>
            ) : (
              <button className="lib-input flex items-center gap-3 text-left" onClick={() => setPicker(true)}>
                {product && <ProductThumb product={product} className="size-9 shrink-0 rounded-lg" />}
                <span className="flex-1 truncate">{product?.name ?? "选择本次商品"}</span>
                <ChevronRight className="size-4" />
              </button>
            )}
            {!products.length && (
              <Link href="/products" className="lib-btn">
                前往商品库添加商品
              </Link>
            )}
          </div>
        )}
        <Variables skill={skill} change={setSkill} />
        {!example && (
          <label className="lib-field">
            补充要求
            <input className="lib-input" placeholder="选填，仅本次生效" value={extra} onChange={(e) => setExtra(e.target.value)} />
          </label>
        )}
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">提示词与参数</summary>
          <div className="mt-2 space-y-2 rounded-xl bg-pill p-3 leading-5 text-fg-2">
            <p className="break-words">{text}</p>
            <span className="text-fg-3">
              {templates.find((t) => t.id === skill.templateId)?.name}　{skill.ratio} · {model?.name}
            </span>
            <button
              className="block hover:text-fg"
              onClick={() =>
                void navigator.clipboard
                  .writeText(text)
                  .then(() => toast.success("已复制"))
                  .catch(() => toast.error("请手动复制"))
              }
            >
              复制本次提示词
            </button>
          </div>
        </details>
        {a?.type==="image"&&<Link className="lib-btn" href={"/edit?op=inspiration&src=result:"+a.id+"&returnTo="+encodeURIComponent(deep)}>灵感分析</Link>}
        {a && <SaveActions asset={a} source={skill} caseMode />}
        {(!model || missingTemplate) && (
          <p className="text-xs text-danger">{!model ? "原模型不可用" : "原风格模板已停用"}，请在创作框重新选择。</p>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
      <footer className="space-y-2 border-t border-line p-4">
        {result && (
          <div className="lib-actions">
            <button className="lib-btn" onClick={() => setShowResult(!showResult)}>
              {showResult ? "查看示例" : "查看结果"}
            </button>
            {result.type === "image" && (
              <Link className="lib-btn primary" onClick={onEdit} href={"/edit?src=result:" + result.id + "&returnTo=" + encodeURIComponent(deep)}>
                <Wand2 />
                精修
              </Link>
            )}
            <Link className="lib-btn" href={"/assets?result=" + result.id}>
              作品详情
            </Link>
          </div>
        )}
        <button
          className="lib-btn primary !h-10 w-full"
          disabled={!model || !!missingTemplate || running || !!missing || text.length > 1000}
          onClick={() => void generate()}
        >
          {running ? (
            <>
              <Loader2 className="animate-spin" />
              生成中
            </>
          ) : missing ? (
            "请填写" + missing
          ) : text.length > 1000 ? (
            "提示词超过 1000 字"
          ) : need && !product ? (
            "选择商品"
          ) : (
            (result ? (video ? "再生成一条" : "再生成一张") : need ? "用此商品生成" : "直接生成") + " · " + cost + " 点"
          )}
        </button>
        <div className="flex gap-2">
          <button className="lib-btn flex-1" onClick={toDock}>
            {example ? "回创作框微调" : "在创作框使用"}
          </button>
          {example && !video && (
            <button
              className="lib-btn flex-1"
              onClick={() => {
                sendSelection(selection, "batch");
                router.push("/batch/new?use=skill");
              }}
            >
              批量套多 SKU
            </button>
          )}
          {entry && (
            <button className="lib-btn flex-1" onClick={() => setEdit(true)}>
              {entry.mine ? "编辑技能" : "另存为我的技能"}
            </button>
          )}
        </div>
      </footer>
      {picker && (
        <Modal title="选择商品" close={() => setPicker(false)} width={540}>
          <div className="space-y-4 p-5">
            <SearchBox placeholder="搜索商品、SKU" value={query} set={setQuery} />
            <div className="thin-scroll grid max-h-[52dvh] grid-cols-2 gap-2 overflow-auto">
              {products.filter((p) => (p.name + p.sku).toLowerCase().includes(query.toLowerCase())).map(selectProduct)}
            </div>
          </div>
        </Modal>
      )}
      {edit && (
        <SkillForm
          initial={{ ...skill, id: entry?.mine ? skill.id : "", team: entry?.mine ? skill.team : false }}
          models={models}
          products={products}
          close={() => setEdit(false)}
          saved={close}
        />
      )}
    </aside>
  );
  const current = showResult ? preview : (a?.posterUrl ?? a?.url ?? entry?.image);
  const film = showResult ? movie : a?.type === "video" ? a.url : entry?.video;
  if(entry?.steps)return <Modal title={entry.name} close={close} width={440}><div className="space-y-4 p-5 text-sm"><p>{entry.prompt}</p><p className="lib-muted">选一张图片后，可逐步确认或批量处理。商品和素材需重新指定。</p><Link className="lib-btn primary" href={"/edit?method="+encodeURIComponent(entry.id)}>在图片精修中使用</Link>{entry.mine&&<div className="lib-actions">
    <button className="lib-btn" onClick={async()=>{if(await save({type:"skill",skill:{...entry,team:!entry.team}},entry.team?"已取消共享":"已共享到团队"))close()}}>{entry.team?"取消团队共享":"共享到团队"}</button>
    <button className="lib-btn" onClick={async()=>{if(window.confirm("删除这项精修方法？已生成的图片会保留。")&&await save({type:"remove",kind:"skills",id:entry.id},"已删除"))close()}}>删除</button>
  </div>}</div></Modal>;
  if (example)
    return (
      <Viewer motion={motion} origin={origin} image={current!} video={film} title={skill.name} close={close} move={move} startImmersive={startImmersive}>
        {panel}
      </Viewer>
    );
  return (
    <Modal motion={motion} title={result ? "生成结果" : "技能详情"} close={close} width={960}>
      <div className="lib-viewer !max-h-[76dvh]">
        <section className="relative grid min-h-0 place-items-center bg-black/30">
          {film ? (
            <video
              src={film}
              poster={current}
              autoPlay
              loop
              muted
              playsInline
              controls
              className="absolute size-full object-contain"
            />
          ) : current ? (
            <img className="absolute size-full object-contain" src={current} alt={skill.name} />
          ) : (
            <span className="text-lg">{skill.name}</span>
          )}
          <div className="absolute top-3 right-3">
            <Favorite id={id} />
          </div>
        </section>
        {panel}
      </div>
    </Modal>
  );
}
