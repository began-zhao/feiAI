/**
 * 演示站首页：介绍 feiAI 是什么，展示示例数据里的真实结果，入口进入演示。
 * 沿用 Graphite Studio 的灰阶和橙色强调，深浅两套主题。
 */
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/icon";
import { ThemeToggle } from "@/components/theme-toggle";
import { REPO_URL } from "./app";
import { navigate } from "./router";

export interface ShowcaseItem {
  url: string;
  posterUrl: string | null;
  type: "image" | "video";
  width: number;
  height: number;
  label: string;
}

const FEATURES: { icon: IconName; title: string; body: string; href: string }[] = [
  {
    icon: "package",
    title: "以商品为中心",
    body: "先选 SKU，再选场景模板。提示词由模板和商品卖点自动拼好，运营不需要会写提示词。",
    href: "/studio",
  },
  {
    icon: "layers",
    title: "批量生产，矩阵挑图",
    body: "几十个商品 × 多个模板一次提交；在「商品 × 模板」矩阵里用键盘挑图，按 SKU 打包下载。",
    href: "/batch",
  },
  {
    icon: "nodes",
    title: "节点画布与工作流",
    body: "把商品、模板、参考图和生成节点连起来，上一步的结果直接喂给下一步；调好后发布成工作流交给批量。",
    href: "/canvas",
  },
  {
    icon: "artboard",
    title: "排版套版",
    body: "做一次版式，文字绑定商品数据。导出时每个 SKU 自动换上自己的标题和卖点，按平台尺寸重排。",
    href: "/layouts",
  },
  {
    icon: "video",
    title: "图生视频",
    body: "用生成好的场景图当首帧，选一个镜头（推近、环绕、光影扫过），出 5 / 10 秒的商品短视频。",
    href: "/studio",
  },
  {
    icon: "key",
    title: "接任意模型 API",
    body: "后台添加火山方舟、阿里云百炼、OpenAI 兼容接口或公司内部网关，按张、按秒设定额度价格。",
    href: "/admin?tab=models",
  },
];

const FLOW = ["工作台试一张", "画布里调流程", "发布为工作流", "批量跑几十个 SKU", "矩阵里挑图", "按平台尺寸打包"];

export function Landing() {
  const [items, setItems] = useState<ShowcaseItem[] | null>(null);
  useEffect(() => {
    void fetch("/api/__demo/showcase")
      .then((r) => r.json())
      .then((d: { items: ShowcaseItem[] }) => setItems(d.items))
      .catch(() => setItems([]));
  }, []);

  const go = (href: string) => (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(href);
  };

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1120px] items-center gap-3 px-6 max-sm:px-4">
          <div className="grid size-[26px] place-items-center rounded-[7px] bg-accent text-[13px] font-bold text-accent-fg">f</div>
          <span className="text-sm font-semibold">feiAI</span>
          <nav className="ml-6 flex gap-5 text-[13px] text-fg-2 max-sm:hidden">
            <a href="#features" className="hover:text-fg">
              功能
            </a>
            <a href="#deploy" className="hover:text-fg">
              部署
            </a>
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-fg">
              GitHub
            </a>
          </nav>
          <div className="flex-1" />
          <ThemeToggle />
          <a
            href="/studio"
            onClick={go("/studio")}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-fg hover:opacity-90"
          >
            进入演示
          </a>
        </div>
      </header>

      <main>
        <section className="mx-auto max-w-[1120px] px-6 pt-20 pb-14 max-sm:px-4 max-sm:pt-12">
          <p className="mb-5 inline-flex h-6 items-center gap-1.5 rounded-full border border-border px-2.5 text-[12px] text-fg-2">
            <span className="size-1.5 rounded-full bg-success" />
            开源 · Apache-2.0 · 部署在公司内网
          </p>
          <h1 className="max-w-[760px] text-[44px] leading-[1.15] font-semibold tracking-tight max-sm:text-[30px]">
            电商团队的 AI 创作工作台
          </h1>
          <p className="mt-5 max-w-[620px] text-[16px] leading-relaxed text-fg-2 max-sm:text-[14.5px]">
            围绕商品（SKU）生成白底图、场景图和商品短视频。批量生产、节点画布、排版套版，一个内部工具把上新素材做完；模型用你自己的 API Key。
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <a
              href="/studio"
              onClick={go("/studio")}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-[14px] font-semibold text-accent-fg hover:opacity-90"
            >
              <Icon name="sparkle" size={16} />
              在线体验
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-4 text-[14px] text-fg-btn hover:bg-hover"
            >
              查看源码
              <Icon name="external" size={14} />
            </a>
          </div>
          <p className="mt-4 text-[12px] text-fg-3">演示站在浏览器里运行，生成结果来自预置的示例数据，不调用 AI 模型，也不需要登录。</p>
        </section>

        <Showcase items={items} />

        <section id="features" className="mx-auto max-w-[1120px] scroll-mt-16 px-6 py-20 max-sm:px-4 max-sm:py-14">
          <h2 className="text-[26px] font-semibold tracking-tight max-sm:text-[22px]">一套流程，从一张图到一整批</h2>
          <ol className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-2 text-[13px] text-fg-2">
            {FLOW.map((s, i) => (
              <li key={s} className="flex items-center gap-2">
                <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-card px-2.5">
                  <span className="text-[11px] text-fg-3 tabular-nums">{i + 1}</span>
                  {s}
                </span>
                {i < FLOW.length - 1 && <Icon name="chevronRight" size={14} className="text-fg-3" />}
              </li>
            ))}
          </ol>
          <ul className="mt-10 grid grid-cols-3 gap-3 max-lg:grid-cols-2 max-sm:grid-cols-1">
            {FEATURES.map((f) => (
              <li key={f.title}>
                <a
                  href={f.href}
                  onClick={go(f.href)}
                  className="group flex h-full flex-col rounded-xl border border-line bg-card p-5 transition-colors hover:border-border hover:bg-hover"
                >
                  <span className="grid size-9 place-items-center rounded-lg bg-control text-fg-2 group-hover:text-fg">
                    <Icon name={f.icon} size={18} />
                  </span>
                  <span className="mt-4 text-[15px] font-semibold">{f.title}</span>
                  <span className="mt-2 flex-1 text-[13px] leading-relaxed text-fg-2">{f.body}</span>
                  <span className="mt-4 inline-flex items-center gap-1 text-[12.5px] text-fg-3 group-hover:text-accent-text">
                    去试试
                    <Icon name="chevronRight" size={13} className="transition-transform group-hover:translate-x-0.5" />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section id="deploy" className="border-t border-line bg-panel">
          <div className="mx-auto grid max-w-[1120px] scroll-mt-16 gap-10 px-6 py-20 max-sm:px-4 max-sm:py-14 lg:grid-cols-[1fr_1.1fr]">
            <div>
              <h2 className="text-[26px] font-semibold tracking-tight max-sm:text-[22px]">部署在自己的服务器上</h2>
              <ul className="mt-6 flex flex-col gap-3 text-[13.5px] leading-relaxed text-fg-2">
                {[
                  "只依赖 Postgres：任务队列、额度账本都在数据库里，不需要 Redis。",
                  "成员账号和额度由管理员分配，按模型、按成员看用量；失败自动退回额度。",
                  "生成的图片和视频写入 AI 生成内容隐式标识（GB 45438-2025）。",
                  "文件存本机目录或任意 S3 兼容存储，桶不需要公开。",
                ].map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <Icon name="check" size={16} className="mt-0.5 shrink-0 text-success" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="min-w-0 rounded-xl border border-border bg-card">
              <div className="flex items-center gap-1.5 border-b border-line px-4 py-2.5 text-[12px] text-fg-3">
                <span className="size-2.5 rounded-full bg-control" />
                <span className="size-2.5 rounded-full bg-control" />
                <span className="size-2.5 rounded-full bg-control" />
                <span className="ml-2">终端</span>
              </div>
              <pre className="overflow-x-auto px-4 py-4 font-mono text-[12.5px] leading-[1.9] text-fg-2">
                <code>
                  <span className="text-fg-3"># Node.js 22+、pnpm、Docker</span>
                  {"\n"}git clone {REPO_URL}.git
                  {"\n"}cd feiAI && cp .env.example .env
                  {"\n"}docker compose up -d
                  {"\n"}pnpm install && pnpm db:setup
                  {"\n"}pnpm dev
                  {"\n"}
                  <span className="text-fg-3"># 打开 http://127.0.0.1:3000，没配模型时用内置 Mock 体验</span>
                </code>
              </pre>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-5 gap-y-2 px-6 py-6 text-[12px] text-fg-3 max-sm:px-4">
          <span>feiAI · Apache-2.0</span>
          <span>示例图片和视频均由 AI 生成，商品与品牌为虚构</span>
          <span className="flex-1" />
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-fg">
            GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}

/** 示例数据里挑出来的结果：图片和视频混排，固定行高按原比例排布。 */
function Showcase({ items }: { items: ShowcaseItem[] | null }) {
  if (items && items.length === 0) return null;
  return (
    <section aria-label="生成示例" className="overflow-hidden">
      <div className="mx-auto max-w-[1120px] px-6 max-sm:px-4">
        <div className="flex flex-wrap gap-2.5">
          {(items ?? Array.from({ length: 8 }, () => null)).map((it, i) =>
            it ? (
              <figure
                key={i}
                data-video-hover={it.type === "video" ? "" : undefined}
                className="relative h-[220px] grow overflow-hidden rounded-xl bg-card max-sm:h-[150px]"
                style={{ aspectRatio: `${it.width} / ${it.height}`, flexBasis: `${(220 * it.width) / it.height}px` }}
              >
                {it.type === "video" ? (
                  <ShowcaseVideo item={it} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- 静态示例图
                  <img src={it.url} alt={it.label} loading="lazy" className="size-full object-cover" />
                )}
                <figcaption className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white">
                  {it.label}
                </figcaption>
              </figure>
            ) : (
              <div key={i} className="skeleton h-[220px] grow basis-[200px] rounded-xl max-sm:h-[150px]" />
            ),
          )}
        </div>
      </div>
    </section>
  );
}

function ShowcaseVideo({ item }: { item: ShowcaseItem }) {
  return (
    <video
      src={item.url}
      poster={item.posterUrl ?? undefined}
      muted
      loop
      autoPlay
      playsInline
      aria-label={item.label}
      className="size-full object-cover"
    />
  );
}
