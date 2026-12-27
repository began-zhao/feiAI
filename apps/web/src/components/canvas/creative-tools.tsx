import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Methods } from "../edit/methods";
import { toast } from "../toast";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Plus,
  SlidersHorizontal,
  ScanLine,
  X,
  VolumeX,
  AudioLines,
  ListVideo,
  Eraser,
  RemoveFormatting,
  Box,
  Crop,
  Expand,
  Film,
  Frame,
  Grid3X3,
  Images,
  Layers,
  Maximize2,
  Minimize2,
  Scissors,
  Star,
  Sun,
  Video,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import { api, apiForm, fileForm } from "@/lib/client";
import type { AssetView, EditImageView, ModelView, ProductView, TaskView } from "@/lib/types";
import { ProductReferences } from "../products/references";
import type { ProductReference } from "@/lib/types";
import { Modal, SearchBox } from "../library/parts";
import { useLibrary } from "../library/context";
import { Controls, extraIcons, Protection } from "../edit/controls";
import { defaults, isLocal, names, type Tool, type Step } from "../edit/raster";
import { estimate, operation, submitStep, runSeries } from "../edit/process";
import { Preview } from "../edit/preview";
import { VideoTools, videoNames, type VideoTool } from "./video-tools";
import type { Ratio } from "./graph";

export type Material = Omit<EditImageView, "kind"> & {
  kind: EditImageView["kind"] | "video";
  node?: string;
  poster?: string | null;
  refs?: ProductReference[];
};
export type Branch = { title: string; prompt: string; count: number; video?: boolean; ratio: Ratio; modelKey?: string };
const productTools = { suite: "商品套图", angles: "商品多角度" };
const visual = {
  inspiration: "灵感分析",
  ...productTools,
  light: "智能打光",
  ideas: "九宫格创意",
  replace: "商品替换",
  adapt: "多尺寸适配",
  layers: "图层分离",
};
const catalogue = { ...names, ...visual, ...videoNames };
type Key = keyof typeof catalogue;
export type CreativeState = {
  tool?: Key | "existing";
  source?: Material;
  frameMode?: "当前帧" | "首帧" | "尾帧";
};
const sections: [string, Key[]][] = [
  ["商品方案", ["suite", "angles"]],
  ["基础处理", ["crop", "adjust", "adapt", "grid"]],
  ["商品精修", ["cutout", "light", "shadow", "background", "match", "replace"]],
  ["AI 编辑", ["upscale", "erase", "inpaint", "repair", "outpaint", "instruct", "remove_text"]],
  ["创作延伸", ["ideas", "inspiration", "layers"]],
  ["视频处理", ["frame", "trim", "vcrop", "mute", "split"]],
  ["视频创作", ["shots", "extend"]],
];
export function accepts(tool: CreativeState["tool"], kind: Material["kind"]) {
  if (!tool) return true;
  if (tool === "existing" || Object.hasOwn(videoNames, tool)) return kind === "video";
  return Object.hasOwn(productTools, tool) ? kind === "product" : kind !== "video";
}
const icons: Partial<Record<Key, LucideIcon>> = {
  ...extraIcons,
  suite: Images,
  angles: Box,
  light: Sun,
  ideas: Grid3X3,
  crop: Crop,
  adapt: Frame,
  layers: Layers,
  upscale: Maximize2,
  cutout: Scissors,
  outpaint: Expand,
  frame: ScanLine,
  trim: Film,
  vcrop: Crop,
  mute: VolumeX,
  split: AudioLines,
  shots: ListVideo,
  extend: Video,
  erase: Eraser,
  remove_text: RemoveFormatting,
};
export function NodeTools({
  kind,
  launch,
  button,
}: {
  kind: "product" | "result" | "video";
  launch: (tool: Key, frameMode?: CreativeState["frameMode"]) => void;
  button: string;
}) {
  const { data } = useLibrary();
  const storage = "feiai.tools.pins." + data?.me + "." + kind;
  const [pins, setPins] = useState<Key[]>([]);
  const [editing, edit] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const [offset, align] = useState(0);
  function position(open: boolean) {
    edit(false);
    if (!open || !trigger.current) return;
    const stage = trigger.current.closest(".feiai-flow");
    const card = stage?.querySelector(".react-flow__node.selected")?.getBoundingClientRect();
    if (!stage || !card) return;
    const bounds = stage.getBoundingClientRect();
    const left = trigger.current.getBoundingClientRect().left;
    const width = 226;
    const rightSpace = bounds.right - card.right;
    const leftSpace = card.left - bounds.left - 76;
    if (rightSpace >= width + 24) align(card.right + 12 - left);
    else if (leftSpace >= width + 12) align(card.left - width - 12 - left);
    else align(0);
  }
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) ?? "[]");
      setPins(saved.filter((k: Key) => Object.hasOwn(catalogue, k) && accepts(k, kind)).slice(0, 2));
    } catch {
      setPins([]);
    }
  }, [storage]);
  function pin(k: Key) {
    const next = pins.includes(k) ? pins.filter((x) => x !== k) : [...pins, k];
    if (next.length > 2) return toast.error("最多固定两项，请先取消一项");
    setPins(next);
    localStorage.setItem(storage, JSON.stringify(next));
  }
  return (
    <>
      {kind === "video" && (
        <Popover.Root>
          <Popover.Trigger className={button}>
            截帧
            <ChevronDown size={12} />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content aria-label="截帧" className="glass cv-tool-menu !w-36" sideOffset={7} collisionPadding={12}>
              {(["当前帧", "首帧", "尾帧"] as const).map((mode) => (
                <Popover.Close key={mode} onClick={() => launch("frame", mode)}>
                  <ScanLine size={14} />
                  {mode}
                </Popover.Close>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {pins.map((k) => (
        <button key={k} className={button} onClick={() => launch(k)}>
          {catalogue[k]}
        </button>
      ))}
      <Popover.Root onOpenChange={position}>
        <Popover.Trigger ref={trigger} className={button}>
          创作工具
          <ChevronDown size={12} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            className="glass cv-tool-menu"
            aria-label={editing ? "自定义快捷工具" : "创作工具"}
            align="start"
            sticky="always"
            alignOffset={offset}
            sideOffset={8}
            collisionPadding={{ top: 82, bottom: 16, right: 12, left: 12 }}
          >
            {editing && (
              <button onClick={() => edit(false)}>
                <ArrowLeft size={14} />
                返回<span className="ml-auto text-fg-3">已固定 {pins.length} / 2</span>
              </button>
            )}
            <div key={String(editing)} className="thin-scroll min-h-0 overflow-y-auto overscroll-contain">
              {sections.map(([label, keys]) => {
                const entries = keys.filter((k) => accepts(k, kind) && k !== "frame" && k !== "suite");
                return (
                  entries.length > 0 && (
                    <section key={label}>
                      <h4 className="px-2 py-2 text-[11px] text-fg-3">{label}</h4>
                      {entries.map((k) => {
                        const Icon = icons[k] ?? Wand2;
                        return editing ? (
                          <button key={k} aria-pressed={pins.includes(k)} onClick={() => pin(k)}>
                            <Icon size={15} />
                            {catalogue[k]}
                            {pins.includes(k) ? <Check size={14} className="ml-auto" /> : <Plus size={14} className="ml-auto text-fg-3" />}
                          </button>
                        ) : (
                          <Popover.Close key={k} onClick={() => launch(k)}>
                            <Icon size={15} />
                            {catalogue[k]}
                          </Popover.Close>
                        );
                      })}
                    </section>
                  )
                );
              })}
            </div>
            {!editing && (
              <button className="mt-1 border-t border-line text-fg-2" onClick={() => edit(true)}>
                <SlidersHorizontal size={14} />
                自定义快捷工具
              </button>
            )}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
const options = ["白底主图", "场景展示", "细节特写", "模特展示", "商品视频"];
const angles = ["正面", "侧面", "45°", "俯视", "特写"];
const ideas = ["极简留白", "柔光棚拍", "晨光窗台", "俯拍平铺", "细节微距", "高反差轮廓", "自然户外", "倒影构图", "暗调聚光"];
export function CreativeTools({
  state: { tool, source: current, frameMode },
  select,
  materials,
  products,
  models,
  close,
  refine,
  insert,
  addResults,attachMedia,
  frame,
}: {
  state: CreativeState;
  select: (state: CreativeState) => void;
  materials: Material[];
  products: ProductView[];
  models: ModelView[];
  close: () => void;
  refine: (m: Material, op: string, step?: Step, ref?: string) => void;
  insert: (m: Material, title: string, branches: Branch[]) => void;
  attachMedia:(id:string,title:string,source:Material)=>void;
  addResults: (m: Material, t: TaskView) => void;
  frame: (m: Material, image: EditImageView, continueVideo: boolean) => void;
}) {
  const { data } = useLibrary();
  const key = "feiai.tools." + data?.me;
  const [prefs, setPrefs] = useState<{ recent: Key[]; stars: Key[] }>({ recent: [], stars: [] });
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) setPrefs(JSON.parse(saved));
    } catch {}
  }, [key]);
  const existing = tool === "existing";
  const video = existing || (!!tool && Object.hasOwn(videoNames, tool));
  const product = !!tool && Object.hasOwn(productTools, tool);
  const [category, setCategory] = useState("全部");
  const [preview, mount] = useState<HTMLDivElement | null>(null);
  const [width, resize] = useState(338);
  const [q, search] = useState("");
  const [large, expand] = useState(false);
  const [tab, switchTab] = useState(product ? "商品库" : existing || !materials.some((m) => accepts(tool, m.kind)) ? "团队资产" : "画布");
  const pick = (source?: Material) => {
    warn("");
    query("");
    change("");
    view(false);
    select({ tool, source, frameMode });
  };
  const [assets, load] = useState<AssetView[]>([]);
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  const [step, set] = useState<Step>(() => {
    if (tool === "adapt") return { ...defaults(tool), sizes: ["3:4", "1:1"] };
    return defaults(tool && Object.hasOwn(names, tool) ? (tool as Tool) : "crop");
  });
  const [safe, setSafe] = useState(false);
  const [ref, change] = useState("");
  const [amounts, amount] = useState(tool === "angles" ? [1, 1, 1, 0, 0] : [1, 2, 2, 0, 0]);
  const [ratio, aspect] = useState<Ratio>("3:4");
  const [style, describe] = useState("自然商业摄影");
  const [references, setReferences] = useState<ProductReference[]>([]);
  useEffect(() => setReferences([]), [current?.id]);
  const [detail, view] = useState(false);
  const plan = product || tool === "ideas";
  const title = existing ? "选择已有视频" : tool ? catalogue[tool] : "创作工具";
  const side = !tool || !current || tool === "inspiration" || tool === "shots";
  const modal = !!current && (plan || tool === "light");
  useEffect(() => {
    if (modal) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented && !busy && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, busy, close]);
  useEffect(() => {
    setCategory("全部");
  }, [current?.kind]);
  const allProducts: Material[] = products
    .filter((p) => p.imageUrl && !p.archived)
    .map((p) => ({
      id: p.id,
      label: p.sku + " · " + p.name,
      kind: "product",
      image: p.cutoutUrl ? "cutout" : "original",
      url: p.imageUrl!,
      width: 0,
      height: 0,
    }));
  const [filter, query] = useState("");
  useEffect(() => {
    if (!tool || current || tab !== "团队资产") return;
    load([]);
    let live = true;
    void api<{ items: AssetView[] }>(
      "/api/assets?scope=team&media=" + (video ? "video" : "image") + "&q=" + encodeURIComponent(filter),
    ).then((r) => {
      if (live) {
        if (r.ok) load(r.data.items);
        else warn(r.error);
      }
    });
    return () => {
      live = false;
    };
  }, [tab, video, filter, tool, current]);
  const sourceList =
    tab === "商品库"
      ? allProducts
      : tab === "画布"
        ? materials
        : assets.map((a): Material => ({
            id: a.id,
            label: a.productName ?? a.userPrompt ?? a.model,
            kind: a.type === "video" ? "video" : "result",
            url: a.url,
            poster: a.posterUrl,
            width: a.width ?? 0,
            height: a.height ?? 0,
          }));
  const items = sourceList.filter((m) => accepts(tool, m.kind) && (tab === "团队资产" || m.label.includes(filter)));
  function update(a: typeof prefs) {
    setPrefs(a);
    localStorage.setItem(key, JSON.stringify(a));
  }
  const lists = sections.map(([title, keys]): [string, Key[]] => [
    title,
    keys.filter((k) => {
      if (current && !accepts(k, current.kind)) return false;
      if (category === "商品" && !title.startsWith("商品")) return false;
      if (category === "图片" && !accepts(k, "result")) return false;
      if (category === "视频" && !accepts(k, "video")) return false;
      if (category === "收藏" && !prefs.stars.includes(k)) return false;
      if (category === "最近" && !prefs.recent.includes(k)) return false;
      return (title + catalogue[k] + (k === "inspiration" ? "反推提示词" : "")).includes(q.trim());
    }),
  ]);
  const visible = new Set(lists.flatMap(([, keys]) => keys));
  const recent = !q && (category === "全部" || category === "最近") ? prefs.recent.filter((k) => visible.has(k)) : [];
  function group(title: string, hit: Key[]) {
    if (!hit.length) return null;
    return (
      <section key={title}>
        <div className="mb-2 text-xs text-fg-3">{title}</div>
        <div className="cv-tool-grid grid gap-1.5">
          {hit.map((k) => {
            const Icon = icons[k] ?? (Object.hasOwn(videoNames, k) ? Film : Wand2);
            const starred = prefs.stars.includes(k);
            return (
              <div className="group flex items-center rounded-xl bg-pill hover:bg-hover" key={k}>
                <button
                  className="flex min-h-10 flex-1 items-center gap-1.5 pl-2.5 text-left"
                  onClick={() => select({ tool: k, source: current })}
                >
                  <Icon className="shrink-0 text-fg-2" size={16} />
                  {catalogue[k]}
                </button>
                <button
                  aria-label={(starred ? "取消收藏" : "收藏") + catalogue[k]}
                  aria-pressed={starred}
                  className="px-2 text-fg-3 opacity-30 hover:text-fg group-hover:opacity-100 aria-pressed:opacity-100"
                  onClick={() => update({ ...prefs, stars: starred ? prefs.stars.filter((v) => v !== k) : [...prefs.stars, k] })}
                >
                  <Star size={12} fill={starred ? "currentColor" : "none"} />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    );
  }
  const labels = tool === "suite" ? options : tool === "angles" ? angles : ideas;
  const branches: Branch[] = labels.flatMap((title, i) => {
    const count = tool === "ideas" ? 1 : (amounts[i] ?? 0);
    if (!count) return [];
    const video = title === "商品视频";
    const model = models.find((m) => m.tools.includes(video ? "video" : "free") && m.supportsReference);
    return [
      {
        title,
        video,
        count,
        ratio,
        modelKey: model ? model.providerId + "::" + model.id : undefined,
        prompt: [
          style,
          tool === "angles" ? "从" + title + "角度展示商品，保持真实结构" : video ? "商品缓慢转动，镜头平稳推进" : title,
          "保持商品外观、包装文字与真实颜色",
        ].join("，"),
      },
    ];
  });
  const cost = (b: Branch) =>
    (models.find((m) => m.providerId + "::" + m.id === b.modelKey)?.creditsPerImage ?? 0) * b.count * (b.video ? 5 : 1);
  const productRow = product ? products.find((p) => p.id === current?.id) : undefined;
  async function addPlan() {
    if (!current || busy) return;
    lock(true);
    try {
      insert({ ...current, refs: product ? references : undefined }, title, branches);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const local = isLocal(step);
  const manual = step.fill === "AI 场景" || step.fit === "扩图";
  const quick = tool && ["light", "upscale", "cutout", "remove_text"].includes(tool);
  const quote = estimate([step], models);
  const model = models.find((m) => m.editOps.includes(operation(step)));
  async function precise() {
    if (!current || !tool || busy) return;
    lock(true);
    try {
      let url = ref;
      if (url.startsWith("blob:")) {
        const file = await fetch(url);
        const r = await apiForm<{ url: string }>("/api/uploads", fileForm("file", await file.blob(), "reference.png"));
        if (!r.ok) throw Error(r.error);
        url = r.data.url;
      }
      refine(current, tool, step.tool === tool ? step : undefined, url);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function apply() {
    if (!current || busy) return;
    lock(true);
    warn("");
    try {
      const t = local
        ? await submitStep(current as EditImageView, step, models, ref)
        : await runSeries(
            current as EditImageView,
            [step],
            models,
            () => {},
            () => false,
          );
      if (!t) return;
      addResults(current, t);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const header = (
    <div className="flex shrink-0 items-center gap-2">
      {tool && !existing && (
        <button className="lib-icon" aria-label="返回工具" disabled={busy} onClick={() => select({ source: current })}>
          <ArrowLeft />
        </button>
      )}
      {!modal && <b className="shrink-0 text-sm">{title}</b>}
      <span className="flex-1 truncate text-fg-3">{tool && current?.label}</span>
      {tool && current && (
        <button className="lib-btn" disabled={busy} onClick={() => pick()}>
          换素材
        </button>
      )}
      {!tool && (
        <button className="lib-icon" aria-label={large ? "收起工具" : "展开全部工具"} onClick={() => expand(!large)}>
          {large ? <Minimize2 /> : <Maximize2 />}
        </button>
      )}
      {!modal && (
        <button className="lib-icon" aria-label="关闭创作工具" disabled={busy} onClick={close}>
          <X />
        </button>
      )}
    </div>
  );
  const picture =
    current && !video && !plan && tool !== "inspiration" ? (
      <>
        {local && step.tool === tool ? (
          <Preview image={current as EditImageView} step={step} reference={ref} safe={safe} />
        ) : (
          <img className="max-h-full object-contain" src={current.url} alt="当前图片" />
        )}
      </>
    ) : null;
  const content = (
    <>
      {!tool && (
        <>
          {current && (
            <div className="flex items-center gap-2">
              {current.kind === "video" && !current.poster ? (
                <Film size={18} />
              ) : (
                <img className="size-10 rounded-lg object-cover" src={current.poster ?? current.url} alt="" />
              )}
              <span className="flex-1 truncate">{current.label}</span>
              {current.kind==="video"&&!current.node&&<button className="lib-btn" onClick={()=>attachMedia(current.id,current.label,current)}>添加到画布</button>}
              <button onClick={() => pick()}>清除选择</button>
            </div>
          )}
          <SearchBox value={q} set={search} placeholder="搜索工具或用途" />
          <div className="flex justify-between border-b border-line pb-2">
            {(current ? ["全部", "收藏", "最近"] : ["全部", "商品", "图片", "视频", "收藏", "最近"]).map((c) => (
              <button
                key={c}
                className="rounded-lg px-2 py-1.5 text-fg-2 hover:bg-hover aria-selected:bg-pill-active aria-selected:text-fg"
                aria-selected={c === category}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="thin-scroll min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain" key={q + category}>
            {group("最近使用", recent)}
            {lists.map(([name, keys]) =>
              group(
                name,
                keys.filter((k) => !recent.includes(k)),
              ),
            )}
            {!visible.size && <p className="text-fg-3">{q ? "没有匹配的工具" : "暂无可用工具"}</p>}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {tool && !current && (
        <div className="thin-scroll min-h-0 space-y-3 overflow-y-auto overscroll-contain">
          <p className="text-fg-2">
            {existing
              ? "点击画布上已有的视频，或从团队资产选择视频进行处理。原节点保持不变。"
              : "点击画布上高亮的" + (video ? "视频" : product ? "商品" : "图片") + "，或从下方选择"}
          </p>
          <div className="lib-actions">
            {(product ? ["商品库", "画布"] : video ? ["画布", "团队资产"] : ["画布", "商品库", "团队资产"]).map((t) => (
              <button
                className="lib-tab"
                key={t}
                aria-selected={t === tab}
                onClick={() => {
                  switchTab(t);
                  query("");
                }}
              >
                {t}
              </button>
            ))}
            {!video && !product && (
              <label className="lib-btn cursor-pointer">
                本地上传
                <input
                  type="file"
                  className="sr-only"
                  accept="image/*"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const r = await apiForm<EditImageView>("/api/uploads", fileForm("file", f));
                    if (r.ok) pick({ ...r.data, label: f.name, kind: "upload" });
                    else warn(r.error);
                  }}
                />
              </label>
            )}
          </div>
          <SearchBox value={filter} set={query} placeholder="选择素材" />
          <div className="grid grid-cols-3 gap-3">
            {items.map((m, i) => (
              <button
                key={i}
                onClick={() => {
                  pick(m);
                  warn("");
                }}
                className="min-w-0 text-left"
              >
                <div className="mb-2 aspect-square overflow-hidden rounded-xl bg-pill">
                  {m.kind === "video" && !m.poster ? (
                    <video src={m.url} muted preload="metadata" className="size-full object-contain" />
                  ) : (
                    <img className="size-full object-contain" src={m.poster ?? m.url} alt="" />
                  )}
                </div>
                <div className="truncate">{m.label}</div>
              </button>
            ))}
          </div>
          {!items.length && <p className="text-fg-3">这里暂无可用素材，可切换来源选择。</p>}
        </div>
      )}
      {current &&
        tool &&
        (tool === "inspiration" ? (
          <Methods
            action="inspiration"
            models={models}
            image={current as EditImageView}
            root={current as EditImageView}
            steps={[]}
            close={close}
            reuse={(p, prompt) =>
              insert({ kind: "product", id: p.id, label: p.name, url: p.imageUrl!, width: 0, height: 0 }, "商品复刻", [
                { title: "商品复刻", prompt, count: 1, ratio: "3:4" },
              ])
            }
          />
        ) : plan ? (
          <>
            <div className="flex gap-4">
              <img src={current.url} alt="当前商品" className="size-24 rounded-xl bg-pill object-contain" />
              <div className="flex-1 space-y-3">
                <div className="rt-options">
                  {["自然商业摄影", "极简棚拍", "暖调静物"].map((v) => (
                    <button key={v} aria-pressed={style === v} onClick={() => describe(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                <input
                  aria-label="摄影风格"
                  maxLength={150}
                  className="lib-input"
                  value={style}
                  onChange={(e) => describe(e.target.value)}
                />
                <div className="rt-options">
                  {(["1:1", "3:4", "9:16", "16:9"] as const).map((r) => (
                    <button key={r} aria-pressed={r === ratio} onClick={() => aspect(r)}>
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            {!detail && tool !== "ideas" ? (
              labels.map((name, i) => (
                <div className="flex items-center gap-3" key={name}>
                  <label className="flex flex-1 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={!!amounts[i]}
                      onChange={() => amount(amounts.map((v, j) => (i === j ? (v ? 0 : 1) : v)))}
                    />
                    {name}
                  </label>
                  {!!amounts[i] && (
                    <div className="rt-options">
                      {Array.from({ length: i === 4 && tool === "suite" ? 2 : 4 }, (_, j) => (
                        <button
                          key={j}
                          aria-pressed={amounts[i] === j + 1}
                          onClick={() => amount(amounts.map((v, k) => (k === i ? j + 1 : v)))}
                        >
                          {j + 1} {name === "商品视频" ? "条" : "张"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {branches.map((b) => (
                  <div className="flex items-center gap-2 rounded-xl bg-pill p-3" key={b.title}>
                    {b.video ? <Video size={14} /> : <Images size={14} />} → {b.title} × {b.count}
                    <span className="ml-auto">{b.modelKey ? cost(b) + " 点" : "未配置模型"}</span>
                  </div>
                ))}
              </div>
            )}
            {productRow && (
              <ProductReferences
                key={productRow.id}
                product={productRow}
                selected={references.map((r) => r.id)}
                toggle={(r) => {
                  if (references.some((x) => x.id === r.id)) setReferences(references.filter((x) => x.id !== r.id));
                  else if (references.length < 3) setReferences([...references, r]);
                  else warn("最多引用 3 张商品参考图");
                }}
              />
            )}
            {tool === "angles" && <p>AI 推演角度仅供参考，确认商品结构与包装后才可收录。</p>}
            {branches.some((b) => !b.modelKey) && <p role="alert">请先在模型渠道配置支持商品参考图的生成模型，或取消对应项目。</p>}
            <div className="lib-actions">
              <span className="mr-auto text-fg-2">
                {branches.reduce((n, b) => n + b.count, 0)} 项 · 预计 {branches.reduce((n, b) => n + cost(b), 0)} 点 · 添加不扣点
              </span>
              {tool !== "ideas" && (
                <button className="lib-btn" onClick={() => view(!detail)}>
                  {detail ? "返回配置" : "查看工作流及费用"}
                </button>
              )}
              <button
                disabled={busy || !branches.length || branches.some((b) => !b.modelKey)}
                className="lib-btn primary"
                onClick={() => void addPlan()}
              >
                添加到画布
              </button>
            </div>
          </>
        ) : video ? (
          <VideoTools products={products} attach={(id,title)=>attachMedia(id,title,current)} storyboard={(p,lines,wide)=>insert({kind:"product",id:p.id,label:p.name,url:p.imageUrl!,width:0,height:0,refs:[]},"商品分镜",lines.map((prompt,i)=>({title:"镜头 "+(i+1),video:true,prompt,count:1,ratio:wide?"16:9":"9:16"})))} preview={preview} key={current.id} tool={tool as VideoTool} media={current} frame={frame} frameMode={frameMode} />
        ) : (
          <>
            {modal ? (
              <div className="flex h-[min(32vh,290px)] justify-center rounded-xl bg-pill">{picture}</div>
            ) : (
              preview && createPortal(picture, preview)
            )}
            {step.tool === tool && <Controls s={step} set={set} safe={safe} setSafe={setSafe} reference={ref} changeRef={change} />}
            {tool === "upscale" && (
              <div className="rt-options">
                {[2, 3, 4].map((v) => (
                  <button key={v} aria-pressed={(step.scale ?? 2) === v} onClick={() => set({ ...step, scale: v })}>
                    {v}×
                  </button>
                ))}
              </div>
            )}
            <div className="lib-actions">
              {(tool === "light" || tool === "match") && <Protection s={step} set={set} />}
              <span className="mr-auto text-fg-3">
                {manual
                  ? "在独立精修中继续"
                  : local
                    ? tool === "grid"
                      ? "按原图切分 · 不额外放大"
                      : "本地处理 · 不扣点"
                    : quote.missing
                      ? "未配置对应模型"
                      : model?.name}
              </span>
              <button disabled={busy} className={"lib-btn" + (manual ? " primary" : "")} onClick={precise}>
                进入图片精修
              </button>
              {!modal && (
                <button disabled={busy} className="lib-btn" onClick={close}>
                  取消
                </button>
              )}
              {!manual && (
                <button className="lib-btn primary" disabled={busy || !!quote.missing} onClick={() => void apply()}>
                  {busy ? "处理中…" : quick ? "快捷处理 · " + quote.cost + " 点" : "应用到画布"}
                </button>
              )}
            </div>
          </>
        ))}
    </>
  );
  if (modal)
    return (
      <Modal
        title={title}
        width={720}
        close={() => {
          if (!busy) close();
        }}
      >
        <div className="space-y-4 p-5 text-xs">
          {header}
          {content}
        </div>
      </Modal>
    );
  if (!side)
    return (
      <section aria-label={title} className="cv-tool-work">
        <div className="cv-tool-preview" ref={mount} />
        <div className="glass cv-tool-dock space-y-3 p-4 text-xs">
          {header}
          {content}
        </div>
      </section>
    );
  return (
    <aside
      className="glass cv-tool-panel cv-left flex flex-col gap-3 rounded-2xl p-4 text-xs"
      aria-label={title}
      style={{ width: large && !tool ? 706 : width }}
    >
      <div
        className="cv-resize"
        role="separator"
        aria-label="调整工具宽度"
        tabIndex={0}
        aria-valuenow={large && !tool ? 706 : width}
        aria-valuemin={310}
        aria-valuemax={720}
        onKeyDown={(e) => {
          if (!["Home", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          const old = e.currentTarget.parentElement!.offsetWidth;
          expand(false);
          resize(e.key === "Home" ? 338 : Math.max(310, Math.min(720, old + (e.key === "ArrowLeft" ? -16 : 16))));
        }}
        aria-orientation="vertical"
        onDoubleClick={() => {
          resize(338);
          expand(false);
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          expand(false);
          resize(Math.max(310, Math.min(720, e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left)));
        }}
      />
      {header}
      {tool && current ? <div className="thin-scroll min-h-0 space-y-3 overflow-y-auto overscroll-contain">{content}</div> : content}
    </aside>
  );
}
