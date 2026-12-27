import { useState, useEffect } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Aperture,
  Bookmark,
  Crop,
  Ellipsis,
  Frame,
  Grid3X3,
  Image as ImageIcon,
  Layers,
  Palette,
  Pencil,
  Pin,
  RefreshCw,
  Scan,
  SlidersHorizontal,
  Sun,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/client";
import type { AssetView, ProductView, ModelView } from "@/lib/types";
import { SearchBox } from "../library/parts";
import { useLibrary } from "../library/context";
import { useToolRail } from "../use-tool-rail";
import { names, lights, sizes, type Step, type Tool } from "./raster";

const extras = { inspiration: "灵感分析", layers: "图层分离", library: "使用精修技能", send: "送入画布" };
export const labels = { ...names, ...extras };
export type Choice = keyof typeof labels;
const groups: [string, Choice[]][] = [
  ["基础处理", ["crop", "adjust", "adapt", "grid"]],
  ["商品精修", ["cutout", "background", "shadow", "light", "match", "replace"]],
  ["AI 编辑", ["repair", "erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text"]],
  ["创作延伸", ["inspiration", "layers", "library", "send"]],
];
export const extraIcons = {
  crop: Crop,
  adjust: SlidersHorizontal,
  adapt: Frame,
  grid: Grid3X3,
  background: ImageIcon,
  shadow: Aperture,
  light: Sun,
  match: Palette,
  replace: RefreshCw,
  repair: Pencil,
  inspiration: Scan,
  layers: Layers,
  library: Bookmark,
  send: Workflow,
};
export function Rail({
  area,
  ops,
  active,
  choose,
  models,
}: {
  area: HTMLDivElement | null;
  ops: { op: Tool; short: string; icon: LucideIcon }[];
  active: Choice;
  choose: (k: Choice) => void;
  models: ModelView[];
}) {
  const { data } = useLibrary();
  const key = "feiai:edit:pins:" + data?.me;
  const [pins, set] = useState<Choice[]>();
  const [open, show] = useState(false);
  const rail = useToolRail(open);
  const [q, search] = useState("");
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      set(Array.isArray(saved) ? saved.filter((x) => Object.hasOwn(labels, x)) : undefined);
    } catch {
      set(undefined);
    }
  }, [key]);
  const list = pins ?? ops.map((o) => o.op);
  function save(a: Choice[]) {
    set(a);
    localStorage.setItem(key, JSON.stringify(a));
  }
  const pick = (k: Choice) => {
    show(false);
    choose(k);
  };
  const icon = (k: Choice) => ops.find((o) => o.op === k)?.icon ?? extraIcons[k as keyof typeof extraIcons];
  return (
    <div
      role="radiogroup"
      aria-label="精修操作"
      {...rail}
      className="rt-rail hover-rail-wrap glass-sm z-30 flex gap-1 p-1.5 text-xs md:absolute md:top-1/2 md:left-4 md:-translate-y-1/2 md:flex-col md:rounded-2xl"
    >
      {list.map((k) => {
        const o = ops.find((o) => o.op === k),
          Icon = icon(k);
        return (
          <button
            key={k}
            role="radio"
            aria-checked={active === k}
            aria-label={o?.op === "cutout" ? "抠图" : labels[k]}
            onClick={() => pick(k)}
            className={
              "group flex h-9 shrink-0 items-center rounded-xl font-medium transition-colors " +
              (active === k ? "bg-pill-active text-fg" : "text-fg-3 hover:bg-hover hover:text-fg") +
              (o && !models.some((m) => m.editOps.some((x) => x === k)) ? " opacity-50" : "")
            }
          >
            <span className="grid size-9 shrink-0 place-items-center">
              <Icon size={16} />
            </span>
            <span className="hover-rail-label">{o?.short ?? labels[k]}</span>
          </button>
        );
      })}
      <Popover.Root
        open={open}
        onOpenChange={(v) => {
          show(v);
          search("");
        }}
      >
        {area && (
          <Popover.Anchor
            virtualRef={{
              current: {
                getBoundingClientRect: () => {
                  const rect = area.getBoundingClientRect();
                  return new DOMRect(rect.left + (window.innerWidth >= 768 ? 78 : 10), rect.top, 0, rect.height);
                },
              },
            }}
          />
        )}
        <Popover.Trigger
          aria-label="更多工具"
          className="flex h-9 shrink-0 items-center rounded-xl text-fg-2 hover:bg-hover data-[state=open]:bg-pill-active data-[state=open]:text-fg"
        >
          <span className="grid size-9 place-items-center">
            <Ellipsis size={16} />
          </span>
          <span className="hover-rail-label">更多工具</span>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="right"
            align="center"
            collisionBoundary={area}
            collisionPadding={{ top: 16, bottom: 12, right: 10, left: 8 }}
            className="glass rt-picker z-50 flex w-[min(320px,92vw)] flex-col overflow-hidden rounded-2xl p-4 text-xs text-fg"
            style={{ maxHeight: "min(590px,var(--radix-popover-content-available-height))" }}
          >
            <div className="mb-3 flex items-center gap-3">
              <b className="mr-auto text-sm">更多工具</b>
              <button className="text-fg-3 hover:text-fg" onClick={() => save(ops.map((o) => o.op))}>
                恢复默认
              </button>
              <Popover.Close aria-label="关闭更多工具">
                <X size={15} />
              </Popover.Close>
            </div>
            <SearchBox value={q} set={search} placeholder="搜索工具" />
            <div className="thin-scroll mt-1 min-h-0 overflow-y-auto overscroll-contain">
              {groups.map(([title, items]) => {
                const hit = items.filter((k) =>
                  (
                    title +
                    labels[k] +
                    (k === "repair" ? "污点划痕褶皱反光" : k === "inspiration" ? "提示词反推" : k === "layers" ? "模板排版" : "")
                  ).includes(q.trim()),
                );
                return hit.length ? (
                  <section key={title}>
                    <div className="mt-4 mb-1 text-[11px] text-fg-3">{title}</div>
                    <div className="grid grid-cols-2 gap-x-2">
                      {hit.map((k) => {
                        const Icon = icon(k);
                        return (
                          <div key={k} className="flex rounded-xl hover:bg-hover">
                            <button className="flex h-9 flex-1 items-center gap-2 pl-2" onClick={() => pick(k)}>
                              <Icon size={15} />
                              {labels[k]}
                            </button>
                            <button
                              aria-pressed={list.includes(k)}
                              aria-label={(list.includes(k) ? "取消固定" : "固定") + labels[k]}
                              className="px-2 text-fg-3 opacity-45 hover:opacity-100 aria-pressed:opacity-100"
                              onClick={() => save(list.includes(k) ? list.filter((x) => x !== k) : [...list, k])}
                            >
                              <Pin size={12} fill={list.includes(k) ? "currentColor" : "none"} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null;
              })}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
export function Protection({ s, set }: { s: Step; set: (s: Step) => void }) {
  return (
    <Popover.Root>
      <Popover.Trigger className="lib-btn">商品保护 · {s.protect?.length ?? 0}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" sideOffset={10} className="glass z-[80] w-60 rounded-2xl p-4 text-xs text-fg">
          {(["主体", "包装文字与 Logo", "原色", "结构"] as const)
            .filter((v) => s.tool !== "match" || v === "原色")
            .map((v) => (
              <label className="flex h-8 items-center gap-2" key={v}>
                <input
                  type="checkbox"
                  checked={s.protect?.includes(v) ?? false}
                  onChange={(e) => set({ ...s, protect: e.target.checked ? [...(s.protect ?? []), v] : s.protect?.filter((x) => x !== v) })}
                />
                {v}
              </label>
            ))}
          <p className="mt-2 text-fg-3">
            {s.tool === "match"
              ? "减弱高饱和区域的色调偏移，保留原有轮廓和文字形状。"
              : "AI 编辑会附加保护要求，请核对成图中的包装与文字。"}
          </p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function Controls({
  s,
  set,
  reference,
  changeRef,
  safe,
  setSafe,
}: {
  s: Step;
  set: (v: Step) => void;
  reference: string;
  changeRef: (v: string) => void;
  safe: boolean;
  setSafe: (v: boolean) => void;
}) {
  const { tool: t } = s;
  const custom = (t === "adapt" ? s.sizes : [s.ratio])?.find((v) => v && v !== "原图" && !sizes.some((size) => size === v));
  const [editing, customize] = useState(!!custom);
  const [pair, resize] = useState((custom ?? "5:4").split(":"));
  const pickRatio = (value: string) => {
    if (t === "crop") patch({ ratio: value });
    else patch({ sizes: s.fit === "扩图" ? [value] : [...new Set([...(s.sizes ?? []).filter((v) => v !== custom), value])] });
  };
  const [assets, load] = useState<AssetView[]>([]);
  const [products, stock] = useState<ProductView[]>([]);
  const [file, setFile] = useState<File>();
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    changeRef(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (t === "match" || t === "background")
      void api<{ items: AssetView[] }>("/api/assets?scope=team").then((r) => r.ok && load(r.data.items));
    if (t === "replace") void api<{ products: ProductView[] }>("/api/products?limit=200").then((r) => r.ok && stock(r.data.products));
  }, [t]);
  const patch = (part: Partial<Step>) => set({ ...s, ...part });
  const opts = (k: keyof Step, items: readonly string[]) => (
    <div className="rt-options">
      {items.map((v) => (
        <button
          key={v}
          aria-pressed={s[k] === v}
          onClick={() => {
            if (k === "ratio") customize(false);
            patch({
              [k]: v,
              ...(v === "扩图" ? { sizes: [s.sizes?.[0] ?? "3:4"] } : {}),
              ...(v === "裁剪" || v === "扩图" ? { zoom: Math.max(100, s.zoom ?? 100) } : {}),
            });
          }}
        >
          {v}
        </button>
      ))}
    </div>
  );
  const range = (k: keyof Step, label: string, min = 0, max = 100) => (
    <label className="inline-flex items-center gap-2">
      {label}
      <input
        type="range"
        className="w-20 accent-current"
        min={min}
        max={max}
        value={Number(s[k])}
        onChange={(e) => patch({ [k]: +e.target.value })}
      />
      <span className="w-6 tabular-nums text-fg-3">{Number(s[k])}</span>
    </label>
  );
  return (
    <div className="rt-controls">
      {t === "crop" && (
        <>
          {opts("ratio", ["原图", ...sizes])}
          <button className="lib-btn" onClick={() => patch({ rotate: ((s.rotate ?? 0) + 3) % 4 })}>
            左转 90°
          </button>
          <button className="lib-btn" onClick={() => patch({ rotate: ((s.rotate ?? 0) + 1) % 4 })}>
            旋转 90°
          </button>
          <button className="lib-btn" aria-pressed={s.flip} onClick={() => patch({ flip: !s.flip })}>
            水平镜像
          </button>
          <button className="lib-btn" aria-pressed={s.flipY} onClick={() => patch({ flipY: !s.flipY })}>
            垂直镜像
          </button>
        </>
      )}
      {t === "adjust" && (
        <>
          {range("brightness", "亮度")}
          {range("contrast", "对比度")}
          {range("saturation", "饱和度")}
          {range("warmth", "色温")}
          {range("sharpen", "锐化")}
        </>
      )}
      {t === "adapt" && (
        <>
          <div className="rt-options">
            {sizes.map((size) => (
              <button
                key={size}
                aria-pressed={s.sizes?.includes(size)}
                onClick={() =>
                  patch({
                    sizes:
                      s.fit === "扩图"
                        ? [size]
                        : s.sizes?.includes(size) && s.sizes.length > 1
                          ? s.sizes.filter((v) => v !== size)
                          : [...new Set([...(s.sizes ?? []), size])],
                  })
                }
              >
                {size}
              </button>
            ))}
          </div>
          {opts("fit", ["裁剪", "留白", "扩图"])}
          <label>
            <input type="checkbox" checked={safe} onChange={() => setSafe(!safe)} /> 安全区 5%
          </label>
          {s.fit === "扩图" && <small>AI 扩图逐个比例提交</small>}
        </>
      )}
      {(t === "adapt" || t === "crop") && (
        <>
          <button
            className="lib-btn"
            aria-pressed={!!custom}
            onClick={() => {
              if (custom) {
                patch(t === "crop" ? { ratio: "原图" } : { sizes: s.sizes!.length > 1 ? s.sizes!.filter((v) => v !== custom) : ["3:4"] });
                customize(false);
              } else {
                customize(true);
                pickRatio(pair.join(":"));
              }
            }}
          >
            自定义
          </button>
          {(custom || editing) &&
            pair.map((value, i) => (
              <label key={i}>
                {i ? "高" : "宽"}{" "}
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={value}
                  className="w-14 rounded-lg bg-pill p-1"
                  onBlur={() => {
                    if (!value) resize((custom ?? "5:4").split(":"));
                  }}
                  onChange={(ev) => {
                    const next = pair.map((v, j) => (j === i ? ev.target.value : v));
                    if (next.some((v) => v && !/^(?:[1-9]\d?|100)$/.test(v))) return;
                    resize(next);
                    if (next.every(Boolean)) pickRatio(next.join(":"));
                  }}
                />
              </label>
            ))}
        </>
      )}
      {t === "grid" && (
        <>
          <div className="rt-options">
            {[2, 3, 4, 5].map((n) => (
              <button key={n} aria-pressed={s.cols === n && s.rows === n} onClick={() => patch({ cols: n, rows: n })}>
                {n}×{n}
              </button>
            ))}
          </div>
          {(["cols", "rows"] as const).map((k) => (
            <label key={k}>
              {k === "cols" ? "列" : "行"}{" "}
              <input
                className="w-12 rounded-lg bg-pill p-1.5"
                type="number"
                min={1}
                max={10}
                value={s[k] ?? ""}
                onChange={(e) => patch({ [k]: e.target.value ? +e.target.value : undefined })}
              />
            </label>
          ))}
          <span className="text-fg-3">直接切分 · {(s.cols ?? 0) * (s.rows ?? 0)} 张</span>
        </>
      )}
      {t === "background" && opts("fill", ["透明", "白色", "纯色", "渐变", "上传背景", "AI 场景"])}
      {(s.fit === "留白" || s.fill === "纯色" || s.fill === "渐变") && (
        <input className="rt-color" aria-label="背景颜色" type="color" value={s.color} onChange={(e) => patch({ color: e.target.value })} />
      )}
      {s.fill === "渐变" && (
        <input
          className="rt-color"
          aria-label="渐变终点"
          type="color"
          value={s.endColor}
          onChange={(e) => patch({ endColor: e.target.value })}
        />
      )}
      {["crop", "background", "adapt", "replace"].includes(t) && s.fill !== "AI 场景" && s.fit !== "扩图" && (
        <>
          {range("zoom", "大小", t === "crop" || s.fit === "裁剪" ? 100 : 10, 250)}
          {range("x", "水平")}
          {range("y", "垂直")}
        </>
      )}
      {t === "shadow" && opts("style", ["接触阴影", "投影", "悬浮", "倒影"])}
      {s.fill === "AI 场景" && opts("scene", ["柔光展台", "日落窗景", "林间晨光", "自定义"])}
      {t === "replace" && opts("style", ["自然商业摄影", "极简棚拍", "暖调静物"])}
      {t === "light" && opts("style", lights)}
      {(t === "light" || t === "replace") && (
        <Popover.Root>
          <Popover.Trigger className="lib-btn">画幅 · {s.ratio ?? "原图"}</Popover.Trigger>
          <Popover.Portal>
            <Popover.Content className="glass z-[90] rounded-2xl p-2 text-xs text-fg" sideOffset={8}>
              {["原图", ...sizes].map((v) => (
                <Popover.Close key={v} className="block w-full rounded-xl px-5 py-2 hover:bg-hover" onClick={() => patch({ ratio: v })}>
                  {v}
                </Popover.Close>
              ))}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {t === "repair" && opts("style", ["污点", "划痕", "褶皱", "反光"])}
      {(t === "light" || t === "shadow") && (
        <>
          {range("strength", "强度")}
          {range("direction", "方向", -180, 180)}
          {range("soft", "柔和度")}
        </>
      )}
      {t === "match" && (
        <>
          {range("strength", "明暗")}
          {range("tone", "色调")}
        </>
      )}
      {(t === "match" || s.fill === "上传背景" || t === "replace") && (
        <>
          <Popover.Root>
            <Popover.Trigger className="lib-btn">
              {reference && <img alt="" className="size-6 rounded object-cover" src={reference} />}
              {t === "replace" ? "选择透明商品" : "选择参考图"}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                side="top"
                className="glass thin-scroll z-[80] grid max-h-64 w-80 grid-cols-4 gap-2 overflow-y-auto rounded-2xl p-3 text-xs text-fg"
              >
                {(t === "replace"
                  ? products.filter((p) => p.cutoutUrl).map((p) => ({ url: p.cutoutUrl!, id: p.id, title: p.sku }))
                  : assets.filter((a) => a.type === "image").map((a) => ({ url: a.url, id: a.id, title: a.productName ?? "作品" }))
                ).map((v) => (
                  <Popover.Close key={v.id} onClick={() => changeRef(v.url)}>
                    <img src={v.url} className="aspect-square w-full rounded-lg object-contain" alt={v.title} />
                  </Popover.Close>
                ))}
                {t === "replace" && !products.some((p) => p.cutoutUrl) && <span className="col-span-4">暂无透明商品图，可上传 PNG</span>}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <label className="lib-btn cursor-pointer">
            上传图片
            <input
              className="sr-only"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
          {t === "replace" && <span className="text-fg-3">使用透明主体和重新处理的背景合成</span>}
        </>
      )}
    </div>
  );
}
