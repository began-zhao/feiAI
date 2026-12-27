import {Vision,frameSample} from "./vision";
import { methodId, copyPrompt } from "./browser";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import type { ListedSkill } from "@/lib/library";
import type { EditImageView, ModelView, ProductView, TaskView } from "@/lib/types";
import { Modal, SearchBox } from "../library/parts";
import { useLibrary } from "../library/context";
import { toast } from "../toast";
import { names, type Step, stats, imageOf, hasAlpha } from "./raster";
import { estimate, needsInput, runSeries, toLayout } from "./process";
import type { Bindings } from "./process";

export type Action = "skill" | "flow" | "library" | "send" | "layers" | "layout" | "inspiration";
export const titles: Record<Action, string> = {
  skill: "保存为技能",
  flow: "保存工作流",
  library: "使用精修技能",
  send: "送入画布",
  layers: "图层分离",
  layout: "送入模板排版",
  inspiration: "灵感分析",
};
export function Methods({
  action,
  steps,
  image,
  root,
  models,
  close,
  start,
  initial,
  cutout,
  reuse,
}: {
  action: Action;
  steps: Step[];
  image: EditImageView;
  root: EditImageView;
  models: ModelView[];
  close: () => void;
  start?: (steps: Step[], auto: boolean, bindings?: Bindings) => void;
  initial?: string;
  cutout?: () => Promise<void>;
  reuse?: (product: ProductView, prompt: string) => void;
}) {
  const { data, save } = useLibrary();
  const router = useRouter();
  const [q, search] = useState("");
  const [name, rename] = useState(
    action === "inspiration"
      ? "商品摄影灵感"
      : steps
          .map((s) => names[s.tool])
          .join(" · ")
          .slice(0, 60),
  );
  const [team, share] = useState(false);
  const [skill, choose] = useState<ListedSkill | undefined>(data?.skills.find((s) => s.id === initial));
  const [bindings, bind] = useState<Bindings>({});
  const files = useRef<string[]>([]);
  useEffect(() => () => files.current.forEach((url) => URL.revokeObjectURL(url)), []);
  const [batch, batchMode] = useState(false);
  const [balance, setBalance] = useState<number>();
  const [items, stock] = useState<ProductView[]>([]);
  const [ids, select] = useState<string[]>([]);
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  const [progress, report] = useState("");
  const [canvases, list] = useState<{ id: string; name: string }[]>([]);
  const [palette, colors] = useState<string[]>([]);
  const [prompt, write] = useState("");
  const [fields, edit] = useState(["", "", "", ""]);
  const [composing, compose] = useState(false);
  const [recognized,setRecognized]=useState<string[]>([]);
  const [reading,setReading]=useState(false);
  const [title, setTitle] = useState("商品展示");
  const [bg, setBg] = useState("浅色棚拍");
  const [subject, setSubject] = useState("");
  const [transparent, setTransparent] = useState(false);
  const ended = useRef(false);
  useEffect(() => {
    ended.current = false;
    if (action === "layers")
      void imageOf(image.url)
        .then((img) => setTransparent(hasAlpha(img)))
        .catch(() => warn("无法读取图片"));
    if (action === "send")
      void api<{ canvases: { id: string; name: string }[] }>("/api/canvases").then((r) => (r.ok ? list(r.data.canvases) : warn(r.error)));
    if (action === "inspiration")
      void imageOf(image.url)
        .then((img) => {
          const a = stats(img);
          colors(a.palette);
          const f = [
            (Math.abs(a.x - 32) < 4 ? "居中" : a.x < 32 ? "偏左" : "偏右") + (a.y > 36 ? "靠下" : "") + "构图",
            Math.abs(a.light) < 6 ? "均衡布光" : a.light > 0 ? "左侧主光" : "右侧主光",
            (a.rgb[0]! > a.rgb[2]! + 8 ? "暖色" : a.rgb[2]! > a.rgb[0]! + 8 ? "冷色" : "中性") +
              "，主色 " +
              a.palette.slice(0, 3).join("、"),
            "简洁背景，突出真实材质，商业摄影",
          ];
          edit(f);
          write("{商品}，" + f.join("，"));
        })
        .catch(() => warn("图片读取失败"));
    return () => {
      ended.current = true;
    };
  }, [action, image.url]);
  useEffect(() => {
    let active = true;
    if (batch || composing || action === "layers")
      void api<{ products: ProductView[] }>("/api/products?limit=200&q=" + encodeURIComponent(q)).then((r) => {
        if (active) {
          if (r.ok) stock(r.data.products);
          else warn(r.error);
        }
      });
    return () => {
      active = false;
    };
  }, [batch, composing, q, action]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const plan = skill?.steps ?? steps;
  const { cost, missing } = estimate(plan, models);
  useEffect(() => {
    if (!batch) return;
    void api<{ balance: number }>("/api/edits").then((r) => (r.ok ? setBalance(r.data.balance) : warn(r.error)));
  }, [batch]);
  const manual =
    plan.some((s) => ["erase", "inpaint", "repair"].includes(s.tool)) ||
    plan.slice(0, -1).some((s) => s.outputIndex === undefined && (s.tool === "grid" || (s.sizes?.length ?? 0) > 1));
  const canAuto = !missing && !manual;
  const incomplete = plan.some((s, i) => needsInput(s) && !bindings[i]?.url && !bindings[i]?.text?.trim());
  const inputs = plan.map((s, i) => {
    if (!needsInput(s) || !canAuto) return null;
    const text = s.tool === "instruct" || s.fill === "AI 场景";
    const label = text ? "编辑指令" : s.tool === "replace" ? "替换商品透明图" : s.tool === "match" ? "参考图" : "背景图";
    return (
      <label key={i} className="lib-field">
        第 {i + 1} 步 · {label}（仅本次使用）
        {text ? (
          <input
            className="lib-input"
            value={bindings[i]?.text ?? ""}
            maxLength={700}
            onChange={(e) => bind({ ...bindings, [i]: { text: e.target.value } })}
          />
        ) : (
          <input
            className="lib-input"
            type="file"
            accept="image/png,image/webp,image/jpeg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const url = URL.createObjectURL(f);
              files.current.push(url);
              bind({ ...bindings, [i]: { url } });
            }}
          />
        )}
      </label>
    );
  });
  const shareOption = (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={team} onChange={() => share(!team)} />
      分享给团队
    </label>
  );
  const saveSkill = () =>
    run(async () => {
      if (!data || !name.trim()) throw Error("请填写名称");
      const analysis = action === "inspiration";
      const text = analysis ? prompt : steps.map((s) => names[s.tool]).join(" → ");
      if (
        await save(
          {
            type: "skill",
            skill: {
              id: data.me + ":" + methodId(),
              name,
              category: analysis ? "商品摄影" : "图片处理",
              desc: analysis ? "参考图重建描述" : action === "skill" ? "精修技能" : "精修工作流",
              prompt: text,
              steps: analysis ? undefined : steps,
              team,
              tool: "free",
              model: "",
              values: {},
              duration: 5,
              ratio: "1:1",
            },
          },
          "已保存至技能库",
        )
      )
        close();
    });
  const nameField = <input className="lib-input" aria-label="名称" value={name} maxLength={60} onChange={(e) => rename(e.target.value)} />;
  async function send(id?: string, product?: ProductView) {
    if (product && reuse) return reuse(product, prompt.replaceAll("{商品}", product.name));
    const back = new URLSearchParams(location.search).get("returnTo");
    if (product && back) id = back.match(/^\/canvas\/([\w-]+)(?:[?#]|$)/)?.[1];
    if (!id) {
      const res = await api<{ id: string }>("/api/canvases", { body: { name: product ? "商品复刻" : "精修方案" } });
      if (!res.ok) throw Error(res.error);
      id = res.data.id;
    }
    sessionStorage.setItem(
      "feiai.studio.add." + id,
      JSON.stringify(product ? { product: product.id, prompt: prompt.replaceAll("{商品}", product.name) } : { image }),
    );
    router.push("/canvas/" + id);
  }
  const sequence = (
    <div className="space-y-2">
      {plan.map((s, i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl bg-pill px-3 py-2.5">
          <span className="text-fg-3">{String(i + 1).padStart(2, "0")}</span>
          {names[s.tool]}
          <span className="ml-auto text-fg-3">
            {[
              s.style,
              s.fill,
              s.scene,
              s.ratio,
              s.sizes?.join(" / "),
              s.cols && s.cols + "×" + s.rows,
              s.outputIndex !== undefined && "第 " + (s.outputIndex + 1) + " 张",
              needsInput(s) && "使用时补充",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
      ))}
    </div>
  );
  const batchRun = () =>
    run(async () => {
      const balance = await api<{ balance: number }>("/api/edits");
      if (!balance.ok) throw Error(balance.error);
      if (balance.data.balance < ids.length * cost) throw Error("额度不足，当前剩余 " + balance.data.balance + " 点");
      const done: string[] = [],
        errors: string[] = [];
      for (const id of ids) {
        if (ended.current) return;
        const p = items.find((x) => x.id === id);
        if (!p?.imageUrl) continue;
        report("正在处理 " + p.sku + " · " + (done.length + errors.length + 1) + " / " + ids.length);
        try {
          const img = await imageOf(p.imageUrl);
          const last = await runSeries(
            {
              kind: "product",
              id,
              image: p.cutoutUrl ? "cutout" : "original",
              url: p.imageUrl,
              width: img.width,
              height: img.height,
              label: p.name,
            },
            plan,
            models,
            () => {},
            () => ended.current,
            bindings,
          );
          if (last) done.push(last.id);
        } catch (e) {
          errors.push(p.sku + " · " + (e as Error).message);
        }
      }
      if (ended.current) return;
      report("");
      if (!done.length) throw Error(errors.join("；") || "暂无可用商品");
      const r = await api<{ id: string }>("/api/batches/retouch", { body: { name: skill!.name, ids: done } });
      if (!r.ok) throw Error(r.error);
      if (errors.length) toast.error("已跳过 " + errors.join("；"));
      sessionStorage.setItem("feiai.batch.back." + r.data.id, location.pathname + location.search);
      router.push("/batch/" + r.data.id);
    });
  const content = (
      <div className={"space-y-4 text-xs leading-5" + (reuse ? "" : " p-5")}>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {action === "inspiration" && !composing && (
          <>
            <div className="flex items-center gap-3">
              <img className="size-20 rounded-xl object-contain" src={image.url} alt="分析素材" />
              <div>
                <div className="mb-2 flex gap-1">
                  {palette.map((v) => (
                    <span key={v} className="size-6 rounded-lg border border-line" title={v} style={{ background: v }} />
                  ))}
                </div>
                基于画面明暗与配色重建，风格为建议值，无法还原原始提示词。
              </div>
            </div>
            <Vision frames={async()=>[frameSample(await imageOf(image.url))]} apply={text=>{edit([]);write(text)}}/>
            {fields.map((v, i) => (
              <label key={i} className="flex items-center gap-2">
                <span className="w-20 shrink-0">{["构图", "光影", "配色", "背景与材质"][i]}</span>
                <input
                  className="lib-input"
                  value={v}
                  onChange={(e) => {
                    const a = [...fields];
                    a[i] = e.target.value;
                    edit(a);
                    write("{商品}，" + a.join("，"));
                  }}
                />
              </label>
            ))}
            <textarea
              aria-label="重建提示词"
              className="lib-input"
              rows={3}
              maxLength={1000}
              value={prompt}
              onChange={(e) => write(e.target.value)}
            />
            {nameField}
            {shareOption}
            <div className="lib-actions">
              <button
                className="lib-btn"
                onClick={() =>
                  void run(async () => {
                    await copyPrompt(prompt);
                    toast.success("已复制");
                  })
                }
              >
                复制提示词
              </button>
              <button className="lib-btn" onClick={saveSkill} disabled={busy || !prompt.trim()}>
                保存为技能
              </button>
              <button className="lib-btn primary" onClick={() => compose(true)}>
                使用我的商品
              </button>
            </div>
          </>
        )}
        {(action === "skill" || action === "flow") && (
          <>
            {nameField}
            {sequence}
            <p className="text-fg-3">只保存当前分支的方法和参数。商品、参考图、私人指令与涂抹区域需在使用时指定。</p>
            {shareOption}
            <button className="lib-btn primary" disabled={busy || !steps.length || !name.trim()} onClick={saveSkill}>
              保存到技能库
            </button>
          </>
        )}
        {action === "library" && !skill && (
          <>
            <SearchBox value={q} set={search} placeholder="搜索精修技能或工作流" />
            {!data?.skills.some((x) => x.steps) && <p>还没有精修技能。应用一次操作后，可从右上角保存。</p>}
            {data?.skills
              .filter((s) => s.steps && s.name.includes(q))
              .map((s) => (
                <button
                  key={s.id}
                  className="flex w-full justify-between rounded-xl bg-pill p-3 hover:bg-hover"
                  onClick={() => {
                    choose(s);
                    search("");
                  }}
                >
                  {s.name}
                  <span>
                    {s.steps!.length} 步 · {s.author}
                  </span>
                </button>
              ))}
          </>
        )}
        {skill && !batch && start && (
          <>
            {sequence}
            {inputs}
            <p>{missing ? missing + " 暂无可用模型" : manual ? "含手工输入或多项输出，请逐步确认。" : "预计 " + cost + " 点 · 保留原图"}</p>
            <div className="lib-actions">
              <button
                className="lib-btn"
                onClick={() => {
                  choose(undefined);
                  bind({});
                }}
              >
                返回
              </button>
              <button className="lib-btn" onClick={() => start(plan, false)}>
                逐步确认
              </button>
              <button
                className="lib-btn"
                disabled={!canAuto}
                onClick={() => {
                  batchMode(true);
                  search("");
                }}
              >
                批量处理
              </button>
              <button
                className="lib-btn primary"
                disabled={!canAuto || incomplete}
                onClick={() => {
                  files.current = [];
                  start(plan, true, bindings);
                }}
              >
                自动执行 · {cost} 点
              </button>
            </div>
          </>
        )}
        {(batch || composing) && (
          <>
            {batch && (
              <>
                <button
                  className="lib-btn"
                  disabled={busy}
                  onClick={() => {
                    batchMode(false);
                    select([]);
                    warn("");
                  }}
                >
                  返回步骤
                </button>
                {inputs}
              </>
            )}
            {!busy && (
              <SearchBox
                value={q}
                set={(v) => {
                  search(v);
                  select([]);
                }}
                placeholder="搜索商品或 SKU"
              />
            )}
            <div className="thin-scroll max-h-72 overflow-y-auto">
              {items.map((p) => (
                <button
                  className="flex w-full items-center gap-3 rounded-xl p-2 hover:bg-hover disabled:opacity-50"
                  key={p.id}
                  disabled={busy || !p.imageUrl}
                  onClick={() =>
                    composing
                      ? void run(() => send(undefined, p))
                      : select(ids.includes(p.id) ? ids.filter((v) => v !== p.id) : [...ids, p.id])
                  }
                >
                  {batch && <input type="checkbox" checked={ids.includes(p.id)} readOnly />}
                  {p.imageUrl && <img src={p.imageUrl} className="size-10 rounded-lg object-contain" alt="" />}
                  {p.sku} · {p.name}
                  {!p.imageUrl && " · 缺少商品图"}
                </button>
              ))}
            </div>
            {batch && (
              <>
                <p>{progress || "已选 " + ids.length + " 个商品 · " + plan.length + " 步 · 预计 " + cost * ids.length + " 点"}</p>
                <p className="text-fg-3">
                  {balance !== undefined && (
                    <>
                      剩余 {balance} 点。{balance < ids.length * cost && <span className="text-danger">额度不足，请减少商品数量。</span>}
                    </>
                  )}{" "}
                  {ids.length > 100 && <span className="text-danger">每批最多 100 个商品。</span>}
                  优先使用透明图。处理期间请保持本页打开，单个失败不影响其他商品。
                </p>
                <button
                  disabled={busy || incomplete || !ids.length || ids.length > 100 || (balance !== undefined && balance < ids.length * cost)}
                  className="lib-btn primary"
                  onClick={batchRun}
                >
                  开始批量精修
                </button>
              </>
            )}
          </>
        )}
        {action === "send" && (
          <>
            <button className="lib-btn primary" disabled={busy} onClick={() => void run(() => send())}>
              新建画布
            </button>
            {canvases.map((c) => (
              <button
                key={c.id}
                className="block w-full rounded-xl bg-pill p-3 text-left"
                disabled={busy}
                onClick={() => void run(() => send(c.id))}
              >
                {c.name}
              </button>
            ))}
          </>
        )}
        {(action === "layout" || action === "layers") && cutout && (
          <>
            {action === "layers" ? (
              <>
                <div
                  className="flex flex-col items-center rounded-xl p-3"
                  style={{
                    background:
                      bg === "暗调渐变"
                        ? "linear-gradient(#343B48,#11141B)"
                        : bg === "暖色渐变"
                          ? "linear-gradient(#FDF4ED,#D5B9A2)"
                          : "#F3F4F6",
                    color: bg === "暗调渐变" ? "white" : "#292524",
                  }}
                >
                  <b className="mb-2 max-w-full truncate text-lg">{title}</b>
                  <img className="max-h-40 object-contain" src={subject || image.url} alt="商品主体" />
                </div>
                <label className="lib-field">
                  可编辑标题
                  <input className="lib-input" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <button className="lib-btn" disabled={busy||reading} onClick={()=>void run(async()=>{
                  setReading(true);
                  try{
                    const {readText}=await import("./ocr");
                    const lines=await readText(image.url);
                    setRecognized(lines);
                    if(!lines.length)throw Error("未识别到清晰文字，可手动填写标题");
                  }finally{setReading(false)}
                })}>{reading?"正在本地识别…":"识别图片文字"}</button>
                {recognized.length>0&&<div className="thin-scroll max-h-32 overflow-y-auto">
                  <p className="text-fg-3">点选一行作为标题，请核对文字与数字</p>
                  {recognized.map((line,i)=><button className="block w-full truncate rounded-lg p-2 text-left hover:bg-hover" key={i} onClick={()=>setTitle(line.slice(0,80))}>{line}</button>)}
                </div>}
                <div className="rt-options">
                  {["浅色棚拍", "暖色渐变", "暗调渐变"].map((v) => (
                    <button key={v} aria-pressed={bg === v} onClick={() => setBg(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                <div className="thin-scroll flex gap-2 overflow-x-auto">
                  {[{ id: "current", name: "当前版本", cutoutUrl: "" }, ...items.filter((p) => p.cutoutUrl)].map((p) => (
                    <button
                      className="size-14 shrink-0 rounded-lg border border-line bg-pill p-1 aria-pressed:border-current"
                      key={p.id}
                      aria-pressed={subject === p.cutoutUrl}
                      onClick={() => setSubject(p.cutoutUrl!)}
                    >
                      <img className="size-full object-contain" alt={p.name} src={p.cutoutUrl || image.url} />
                    </button>
                  ))}
                </div>
                <p>标题、商品和背景可在排版中独立编辑，保留原图作隐藏参考。可手填标题或在本机识别原图文字。</p>
                {!subject && !transparent ? (
                  <button className="lib-btn primary" disabled={busy} onClick={() => void run(cutout)}>
                    {busy ? "抠图中…" : "抠图后继续分层"}
                  </button>
                ) : (
                  <button
                    className="lib-btn primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => router.push(await toLayout(image, root, { title, subject: subject || image.url, bg })))
                    }
                  >
                    送入模板排版
                  </button>
                )}
              </>
            ) : (
              <>
                <img className="mx-auto max-h-56 rounded-xl" src={image.url} alt="当前版本" />
                <button
                  className="lib-btn primary"
                  disabled={busy}
                  onClick={() => void run(async () => router.push(await toLayout(image, root.id === image.id ? undefined : root)))}
                >
                  送入模板排版
                </button>
              </>
            )}
          </>
        )}
      </div>
  );
  if (reuse) return content;
  return (
    <Modal
      title={batch ? "批量精修 · 运行预检" : (skill?.name ?? titles[action])}
      width={510}
      close={() => {
        if (!busy) close();
      }}
    >
      {content}
    </Modal>
  );
}
