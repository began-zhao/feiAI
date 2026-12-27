"use client";

import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Play,
  Copy,
  FileDown,
  Plus,
  Trash2,
  WandSparkles,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { categories, homeSkills, presets, type ListedSkill, type Skill } from "@/lib/library";
import type { TemplateView, WorkflowView } from "@/lib/types";
import { toast } from "../toast";
import { useLibrary } from "./context";
import { blank, SkillForm, Variables } from "./forms";
import { Cover, Favorite, Modal, SearchBox } from "./parts";
import { UseDialog, type Catalog, type Selection } from "./generator";
import { FlowDialog, workflowCover } from "./wall";

function useSkills(templates: TemplateView[]) {
  const { data } = useLibrary();
  return [...(data?.skills ?? []), ...presets(templates)];
}

export function HomeSkills({
  workflow,
  ranking,
  catalog,
  productId,
  apply,
  onTask,
}: {
  workflow?: WorkflowView;
  ranking?: Map<string, number>;
  catalog: Catalog;
  productId?: string;
  apply: (selection: Selection) => void;
  onTask: () => void;
}) {
  const { data, save } = useLibrary();
  const [open, setOpen] = useState<ListedSkill>();
  const avoid = new Set(data?.cases.filter((c) => (ranking?.get(c.result) ?? Infinity) < 5)
    .map((c) => c.asset.posterUrl ?? c.asset.url));
  const cover = workflow && workflowCover(workflow, catalog);
  if (cover) avoid.add(cover);
  const skills = homeSkills(useSkills(catalog.templates), data?.recent ?? [], avoid);
  const rail = useRef<HTMLDivElement>(null);
  const [prev, setPrev] = useState(false);
  const [next, setNext] = useState(false);
  function measure() {
    const el = rail.current;
    if (!el) return;
    setPrev(el.scrollLeft > 2);
    setNext(el.scrollWidth - el.clientWidth - el.scrollLeft > 2);
  }
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(rail.current!);
    return () => observer.disconnect();
  }, [skills.length]);
  return (
    <section className="home-skills" aria-label="常用技能">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold">常用技能</h2>
        <Link className="flex items-center gap-1 text-xs text-fg-3 hover:text-fg" href="/skills">
          全部技能
          <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
      <div className="skill-strip">
        <div className="skill-track" ref={rail} onScroll={measure}>
          {skills.map((s) => {
            const example = s.cover && data?.cases.find((c) => c.result === s.cover);
            const original = example && catalog.products.find((p) => p.id === example.asset.productId)?.originalUrl;
            const image = s.image || catalog.templates.find((t) => t.id === s.templateId)?.coverUrl;
            const before = original && original !== image && image && s.tool !== "video" ? original : undefined;
            return (
              <button
                key={s.id}
                type="button"
                className="skill-tile"
                onClick={() => setOpen(s)}
                title={s.name}
                onMouseEnter={(e) => {
                  const v = e.currentTarget.querySelector("video");
                  if (v && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) void v.play().catch(() => {});
                }}
                onMouseLeave={(e) => {
                  const v = e.currentTarget.querySelector("video");
                  if (v) {
                    v.pause();
                    v.currentTime = 0;
                  }
                }}
              >
                <span className="skill-art" data-compare={!!before}>
                  {image ? <img loading="lazy" src={image} alt="" /> : <WandSparkles className="size-6 text-fg-3" />}
                  {before && (
                    <span className="skill-before">
                      <img loading="lazy" src={before} alt="" />
                    </span>
                  )}
                  {s.video && <video src={s.video} poster={image ?? undefined} muted loop playsInline preload="none" />}
                  {s.tool === "video" && (
                    <span className="skill-play">
                      <Play className="size-2.5 fill-current" />
                    </span>
                  )}
                </span>
                <span className="skill-name">{s.name}</span>
              </button>
            );
          })}
        </div>
        {[-1, 1].map(
          (dir) =>
            (dir < 0 ? prev : next) && (
              <button
                type="button"
                key={dir}
                className={dir < 0 ? "skill-scroll back" : "skill-scroll forward"}
                aria-label={dir < 0 ? "上一组技能" : "下一组技能"}
                onClick={() => {
                  const el = rail.current!;
                  el.scrollBy({ left: dir * el.clientWidth, behavior: "smooth" });
                }}
              >
                {dir < 0 ? <ChevronLeft /> : <ChevronRight />}
              </button>
            ),
        )}
      </div>
      {open && (
        <UseDialog
          motion="skill"
          entry={open}
          initialProduct={productId}
          catalog={catalog}
          close={() => setOpen(undefined)}
          apply={(value) => {
            apply(value);
            void save({ type: "mark", kind: "uses", on: true, id: open.id });
          }}
          onTask={onTask}
        />
      )}
    </section>
  );
}

export function QuickSkills({
  open,
  setOpen,
  templates,
  choose,
  insert,
  current,
  canvas = false,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  templates: TemplateView[];
  choose: (s: ListedSkill) => void;
  insert: (s: string) => void;
  current?: Skill;
  canvas?: boolean;
}) {
  const { data, save } = useLibrary();
  const skills = useSkills(templates);
  const [tab, select] = useState("全部");
  const [q, search] = useState("");
  const list = skills.filter(
    (s) => !s.steps&&
      (s.name + s.prompt + s.category).toLowerCase().includes(q.toLowerCase()) &&
      (tab === "全部" ||
        (tab === "最近" && data?.recent.includes(s.id)) ||
        (tab === "我的" && s.mine) ||
        (tab === "收藏" && data?.hearts.includes(s.id)) ||
        (tab === "团队" && s.team)),
  );
  const clips = data?.clips.filter((c) => (c.name + c.prompt).toLowerCase().includes(q.toLowerCase())) ?? [];
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className="lib-tab !px-2" title="调用技能或收藏的提示词">
          <WandSparkles />
          技能
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} className="lib-menu fade-in">
          <SearchBox value={q} set={search} placeholder="搜索技能或提示词" />
          <div className="my-2 flex justify-between">
            {["全部", "最近", "我的", "团队", "收藏", "提示词"].map((t) => (
              <button className="lib-tab !h-7 !px-2" key={t} aria-selected={tab === t} onClick={() => select(t)}>
                {t}
              </button>
            ))}
          </div>
          <div className="thin-scroll max-h-[min(33vh,284px)] overflow-y-auto">
            {tab === "提示词"
              ? clips.map((c) => (
                  <button
                    className="block w-full rounded-xl p-2 text-left hover:bg-hover"
                    key={c.prompt}
                    onClick={() => {
                      insert(c.prompt);
                      setOpen(false);
                    }}
                  >
                    <div className="text-xs font-medium">{c.name}</div>
                    <div className="lib-muted truncate">{c.prompt}</div>
                  </button>
                ))
              : list.map((s) => (
                  <button
                    key={s.id}
                    className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-hover"
                    onClick={() => {
                      choose(s);
                      setOpen(false);
                      void save({ type: "mark", kind: "uses", id: s.id, on: true });
                    }}
                  >
                    {s.image ? (
                      <img src={s.image} className="size-10 rounded-lg object-cover" alt="" />
                    ) : (
                      <div className="grid size-10 place-items-center rounded-lg bg-pill">
                        <WandSparkles className="size-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{s.name}</div>
                      <div className="lib-muted truncate">
                        {s.category} · {s.ratio} · {s.author}
                      </div>
                    </div>
                    {s.id === current?.id && <Check className="size-4" />}
                  </button>
                ))}
            {!(tab === "提示词" ? clips : list).length && (
              <p className="lib-empty">没有匹配的{tab === "提示词" ? "提示词" : "技能"}</p>
            )}
          </div>
          {!canvas && (
            <Link href="/skills" className="lib-tab mt-2 w-full">
              打开技能库
              <ArrowUpRight />
            </Link>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function SkillChip({
  skill,
  change,
  remove,
  preview,
}: {
  skill: Skill;
  change: (s: Skill) => void;
  remove: () => void;
  preview: string;
}) {
  const [form, setForm] = useState(false);
  return (
    <div className="flex items-center rounded-full bg-pill-active">
      <Popover.Root>
        <Popover.Trigger className="lib-tab !h-7 !pr-1">
          <WandSparkles />
          {skill.name}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content sideOffset={8} className="lib-menu thin-scroll max-h-[70dvh] space-y-4 overflow-auto !p-4">
            <h3 className="text-sm font-medium">{skill.name}</h3>
            <Variables skill={skill} change={change} />
            <div className="space-y-2">
              <div className="lib-muted">本次提示词</div>
              <p className="text-xs leading-5">{preview}</p>
            </div>
            <button className="lib-btn" onClick={() => setForm(true)}>
              另存为我的技能
            </button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <button className="lib-tab !h-7 !px-2" aria-label="移除技能" onClick={remove}>
        <X />
      </button>
      {form && <SkillForm initial={{ ...skill, id: "", team: false }} close={() => setForm(false)} />}
    </div>
  );
}

export function SkillsScreen(catalog: Catalog) {
  const router = useRouter();
  const { data, save } = useLibrary();
  const skills = useSkills(catalog.templates);
  const [tab, select] = useState("全部技能");
  const [cat, filter] = useState("全部");
  const [q, search] = useState("");
  const [opened, open] = useState<string>();
  const [form, edit] = useState<Skill>();
  const [flows, setFlows] = useState<WorkflowView[]>([]);
  const [flow, setFlow] = useState<WorkflowView>();
  const [pack, setPack] = useState(false);
  const [params] = useState(() => (typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(location.search)));
  useEffect(() => {
    open(params.get("skill") ?? undefined);
    void api<{ workflows: WorkflowView[] }>("/api/workflows").then((r) => {
      if (r.ok) setFlows(r.data.workflows);
    });
  }, [params]);
  const match = (text: string) => text.toLowerCase().includes(q.toLowerCase());
  const shown = skills.filter(
    (s) =>
      match(s.name + s.prompt + s.desc) &&
      (cat === "全部" || s.category === cat) &&
      (tab === "全部技能" ||
        (tab === "我的技能" && s.mine) ||
        (tab === "团队共享" && s.team) ||
        (tab === "我的收藏" && data?.hearts.includes(s.id))),
  );
  const wf = flows.filter(
    (w) =>
      match(w.name + w.description) &&
      (cat === "全部" || cat === "工作流") &&
      (tab === "全部技能" ||
        tab === "团队共享" ||
        (tab === "我的技能" && w.mine) ||
        (tab === "我的收藏" && data?.hearts.includes("flow:" + w.id))),
  );
  const active = skills.find((s) => s.id === opened);
  const clips = data?.clips.filter((c) => match(c.name + c.prompt)) ?? [];
  const close = () => {
    open(undefined);
    if (params.has("skill")) history.replaceState(null, "", "/skills");
  };
  return (
    <main className="min-w-0 px-4 pt-6 pb-16 md:px-10">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold">技能库</h1>
        <div className="w-56 max-sm:order-last max-sm:w-full">
          <SearchBox value={q} set={search} placeholder="搜索技能或提示词" />
        </div>
        <button className="lib-icon" aria-label="导入脱敏示例包" title="导入脱敏示例包" onClick={() => setPack(true)}>
          <FileDown />
        </button>
        <button className="lib-btn primary" onClick={() => edit(blank)}>
          <Plus />
          新建技能
        </button>
      </header>
      <nav className="no-scrollbar mt-4 mb-4 flex gap-6 overflow-auto border-b border-line">
        {["全部技能", "我的技能", "团队共享", "我的收藏", "提示词"].map((t) => (
          <button
            className="lib-line"
            key={t}
            aria-selected={t === tab}
            onClick={() => {
              select(t);
              filter("全部");
            }}
          >
            {t}
          </button>
        ))}
      </nav>
      {tab === "提示词" ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {clips.map((c) => (
            <article key={c.prompt} className="flex flex-col gap-4 rounded-2xl border border-line bg-panel p-5">
              <h2 className="flex gap-2 text-sm font-semibold">
                <Bookmark className="size-4" />
                {c.name}
              </h2>
              <p className="flex-1 text-[13px] leading-6 text-fg-2">{c.prompt}</p>
              <div className="lib-actions">
                <button
                  className="lib-btn"
                  onClick={() => {
                    sessionStorage.setItem("fei:clip", c.prompt);
                    router.push("/studio?use=clip");
                  }}
                >
                  插入创作框
                </button>
                <button className="lib-btn" onClick={() => edit({ ...blank, ...c })}>
                  存为技能
                </button>
                <button
                  className="lib-icon"
                  aria-label="复制"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(c.prompt)
                      .then(() => toast.success("已复制"))
                      .catch(() => toast.error("请手动复制"))
                  }
                >
                  <Copy />
                </button>
                <button
                  className="lib-icon"
                  aria-label="取消收藏"
                  onClick={() => void save({ type: "remove", kind: "clips", id: c.prompt })}
                >
                  <Trash2 />
                </button>
              </div>
            </article>
          ))}
          {!clips.length && <p className="lib-empty col-span-full">在作品或案例中收藏提示词后，即可在这里复用。</p>}
        </div>
      ) : (
        <>
          <div className="no-scrollbar mb-6 flex gap-1 overflow-auto">
            {["全部", ...categories, "工作流"].map((c) => (
              <button key={c} className="lib-tab" aria-selected={c === cat} onClick={() => filter(c)}>
                {c}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-7 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {shown.map((s) => (
              <article className="min-w-0" key={s.id}>
                <Cover image={s.image} video={s.video} title={s.name} open={() => open(s.id)}>
                  <div className="absolute top-3 left-3">
                    <Favorite id={s.id} />
                  </div>
                  <span className="pointer-events-none absolute bottom-2 left-2 rounded-lg bg-black/45 px-2 py-1 text-[11px] text-white">
                    {s.steps?s.steps.length+" 步 · "+s.desc:s.tool === "video" ? s.duration + " 秒" : s.ratio}
                  </span>
                </Cover>
                <button className="mt-3 flex w-full items-center gap-2 text-left" onClick={() => open(s.id)}>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-semibold">{s.name}</h3>
                    <span className="lib-muted">
                      {s.category}　·　{s.author}
                    </span>
                  </div>
                  <span className="lib-icon">
                    <ArrowUpRight />
                  </span>
                </button>
              </article>
            ))}
            {wf.map((w) => (
              <article key={w.id}>
                <Cover
                  image={
                    catalog.templates.find(
                      (t) =>
                        t.id ===
                        (w.graph.nodes as { data: { templateId?: string } }[]).find((n) => n.data.templateId)?.data.templateId,
                    )?.coverUrl ?? undefined
                  }
                  title={w.name}
                  open={() => setFlow(w)}
                >
                  <div className="absolute top-3 left-3">
                    <Favorite id={"flow:" + w.id} />
                  </div>
                </Cover>
                <button className="mt-3 text-left" onClick={() => setFlow(w)}>
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Workflow className="size-4" />
                    {w.name}
                  </h3>
                  <span className="lib-muted">工作流 · {w.author}</span>
                </button>
              </article>
            ))}
            {!shown.length && !wf.length && <div className="lib-empty col-span-full">暂无匹配技能</div>}
          </div>
        </>
      )}
      {active && (
        <UseDialog
          key={active.id}
          entry={active}
          catalog={catalog}
          close={close}
          initialProduct={params.get("skill") === active.id ? (params.get("productId") ?? undefined) : undefined}
          initialTask={params.get("skill") === active.id ? (params.get("task") ?? undefined) : undefined}
        />
      )}
      {flow && <FlowDialog flow={flow} close={() => setFlow(undefined)} catalog={catalog} />}
      {form && (
        <SkillForm
          initial={form}
          products={catalog.products}
          models={catalog.models}
          close={() => edit(undefined)}
          saved={(s) => {
            select("我的技能");
            filter("全部");
            search("");
            open(s.id);
          }}
        />
      )}
      {pack && (
        <Modal title="导入脱敏示例包" width={460} close={() => setPack(false)}>
          <div className="space-y-4 p-5">
            <h3 className="text-sm font-medium">窗边柔光 · 商品摄影</h3>
            <p className="lib-muted">
              只导入提示词、可调参数和画幅，不包含商品、品牌、成员或工作记录。团队已发布的工作流可在工作流分类中复制。
            </p>
            <button
              className="lib-btn primary"
              onClick={async () => {
                if (!data) return;
                const skill = {
                  ...blank,
                  id: data.me + ":sample-window",
                  name: "窗边柔光",
                  prompt: "以{商品}为主体，{时段}的窗边自然光，暖木色桌面，保持包装文字清晰。",
                  values: { 时段: "清晨" },
                };
                if (skills.some((s) => s.id === skill.id) || (await save({ type: "skill", skill }, "已导入我的技能"))) {
                  setPack(false);
                  select("我的技能");
                  filter("全部");
                  search("");
                  open(skill.id);
                }
              }}
            >
              导入并查看
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
