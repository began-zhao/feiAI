import { studioStep } from "@feiai/core/validation";
import { z } from "zod";
import type { AssetView, ProductView, TemplateView } from "./types";

export const ratios = ["1:1", "3:4", "9:16", "16:9"] as const;
export const categories = ["商品摄影", "场景生成", "模特展示", "图片处理", "视频制作"] as const;
const title = z.string().trim().min(1).max(80);
const prompt = z.string().trim().min(1).max(1000);
const key = z.string().min(1).max(150);
const skillSchema = z.object({
  steps: z.array(studioStep).min(1).max(60).optional(),
  id: key,
  name: title,
  category: z.enum(categories),
  prompt,
  desc: z.string().max(300),
  values: z.record(z.string().max(16), z.string().max(100)),
  tool: z.enum(["scene", "white_bg", "free", "video"]),
  ratio: z.enum(ratios),
  model: z.string().max(250),
  duration: z.union([z.literal(5), z.literal(10)]),
  cover: z.uuid().optional(),
  templateId: z.uuid().optional(),
  team: z.boolean(),
});
export type Skill = z.infer<typeof skillSchema>;
export type ListedSkill = Skill & {
  author: string;
  mine: boolean;
  image?: string;
  video?: string;
  sharedAt?: number;
  reuses?: number;
};
const project = z.object({ brand: title, shop: title, campaign: title });
export type Project = z.infer<typeof project>;
const clip = z.object({ name: title, prompt });
const publication = z.object({ result: z.uuid(), name: title, prompt, skill: key.optional() });
const note = z.object({
  result: z.uuid(),
  text: z.string().trim().max(500),
  to: z.uuid().optional(),
  type: z.enum(["request", "reply", "approve"]),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  time: z.number().min(0).optional(),
});
const voicePrefs=z.object({
  brand:z.string().max(100),stars:z.array(z.string().max(100)).max(200),recent:z.array(z.string().max(100)).max(10),
  dictionary:z.record(z.string().min(1).max(60),z.string().min(1).max(100)).refine(dict=>Object.keys(dict).length<=200),
});
const brandVoice=z.object({name:title,voice:z.string().trim().min(1).max(100),tone:z.enum(["简洁直述","轻柔推荐","重点先行"]),updated:z.number().optional()});
export const actionSchema = z.discriminatedUnion("type", [
  z.object({type:z.literal("voicePrefs"),prefs:voicePrefs}),
  z.object({type:z.literal("brandVoice"),preset:brandVoice,remove:z.boolean().optional()}),
  z.object({ type: z.literal("skill"), skill: skillSchema }),
  z.object({ type: z.literal("clip"), clip }),
  z.object({ type: z.literal("publish"), item: publication }),
  z.object({ type: z.literal("remove"), kind: z.enum(["skills", "cases", "clips"]), id: prompt }),
  z.object({ type: z.literal("mark"), kind: z.enum(["hearts", "views", "uses"]), id: key, on: z.boolean() }),
  z.object({ type: z.literal("project"), project, ids: z.array(z.uuid()).min(1).max(500), remove: z.boolean().optional() }),
  z.object({ type: z.literal("note"), note }),
]);
export type Action = z.infer<typeof actionSchema>;
export interface Notebook {
  voicePrefs?:z.infer<typeof voicePrefs>;
  brandVoices?:z.infer<typeof brandVoice>[];
  skills: (Skill & { sharedAt?: number })[];
  clips: z.infer<typeof clip>[];
  cases: (z.infer<typeof publication> & { created: number })[];
  hearts: string[];
  views: string[];
  uses: string[];
  projects: (Project & { ids: string[] })[];
  notes: (z.infer<typeof note> & { created: number })[];
}
export const emptyBook = (): Notebook => ({
  skills: [],
  clips: [],
  cases: [],
  hearts: [],
  views: [],
  uses: [],
  projects: [],
  notes: [],
});
export type Member = { id: string; name: string; role?: string };
export type Books = Record<string, Notebook>;
export const sameProject = (a: Project, b: Project) => a.brand === b.brand && a.shop === b.shop && a.campaign === b.campaign;

type ReviewNote = Notebook["notes"][number] & { author: string; from: string };

function teamNotes(books: Books, members: Member[], result?: string) {
  return members
    .flatMap(({ id, name }) =>
      (books[id]?.notes ?? []).filter((n) => !result || n.result === result).map((n) => ({ ...n, author: name, from: id })),
    )
    .sort((a, b) => a.created - b.created);
}

export function reviewState(notes: ReviewNote[]) {
  const request = notes.findLast((n) => n.type === "request");
  const responses = request ? notes.filter((n) => n.created >= request.created && n.from === request.to) : [];
  const approved = responses.some((n) => n.type === "approve");
  const status = approved ? "已确认" : responses.some((n) => n.type === "reply") ? "有反馈" : "待确认";
  return { request, approved, status };
}

export function reviewThreads(notes: ReviewNote[], me: string) {
  const threads = new Map<string, ReviewNote[]>();
  for (const n of notes) {
    if (n.type === "request") threads.set(n.result, [n]);
    else threads.get(n.result)?.push(n);
  }
  return Array.from(threads.values())
    .flatMap((thread) => {
      const { request, approved, status } = reviewState(thread);
      if (!request || (request.to !== me && request.from !== me)) return [];
      const group = approved ? "done" : request.to === me ? "pending" : "sent";
      return [{ request, group, status, latest: thread[thread.length - 1]! }];
    })
    .sort((a, b) => b.latest.created - a.latest.created);
}

export function updateBook(
  book: Notebook,
  a: Action,
  me: string,
  assets: AssetView[],
  members: Member[],
  books: Books = { [me]: book },
) {
  const ids = new Set(assets.map((x) => x.id));
  switch (a.type) {
    case "voicePrefs":
      book.voicePrefs=a.prefs;
      break;
    case "brandVoice": {
      if(!members.some(m=>m.id===me && m.role==="admin"))return "仅管理员可管理团队品牌声音";
      const list=(book.brandVoices??[]).filter(v=>v.name!==a.preset.name);
      if(!a.remove)list.unshift({...a.preset,updated:Date.now()});
      book.brandVoices=list;
      break;
    }
    case "skill": {
      const s = a.skill;
      if (s.cover && !ids.has(s.cover)) return "封面不存在";
      if (!s.id.startsWith(me + ":")) return "请另存为我的技能";
      const existing = book.skills.find((x) => x.id === s.id);
      const sharedAt = s.team ? (existing?.team ? existing.sharedAt : Date.now()) : undefined;
      book.skills = [{ ...s, sharedAt }, ...book.skills.filter((x) => x.id !== s.id)];
      break;
    }
    case "clip":
      book.clips = [a.clip, ...book.clips.filter((x) => x.prompt !== a.clip.prompt)];
      break;
    case "publish":
      if (!assets.some((x) => x.id === a.item.result && x.mine)) return "只能分享自己的作品";
      book.cases = [{ ...a.item, created: Date.now() }, ...book.cases.filter((c) => c.result !== a.item.result)];
      break;
    case "remove":
      if (a.kind === "skills") book.skills = book.skills.filter((x) => x.id !== a.id);
      if (a.kind === "cases") book.cases = book.cases.filter((x) => x.result !== a.id);
      if (a.kind === "clips") book.clips = book.clips.filter((x) => x.prompt !== a.id);
      break;
    case "mark": {
      const set = new Set(book[a.kind]);
      if (a.kind === "uses") set.delete(a.id);
      if (a.on) set.add(a.id);
      else set.delete(a.id);
      book[a.kind] = [...set];
      if (a.on && a.kind === "hearts" && a.id.startsWith("case:") && !book.views.includes(a.id)) book.views.push(a.id);
      break;
    }
    case "project": {
      if (!a.ids.every((id) => ids.has(id))) return "所选作品已失效";
      const prev = book.projects.find((x) => sameProject(x, a.project));
      const next = new Set(prev?.ids);
      for (const id of a.ids) a.remove ? next.delete(id) : next.add(id);
      book.projects = book.projects.filter((x) => x !== prev);
      if (next.size) book.projects.unshift({ ...a.project, ids: [...next] });
      break;
    }
    case "note": {
      const n = a.note;
      const asset = assets.find((a) => a.id === n.result);
      if (!asset) return "作品不存在";
      if (
        (n.x == null) !== (n.y == null) ||
        (n.x != null && asset.type !== "image") ||
        (n.time != null && (asset.type === "image" || (asset.durationMs != null && n.time * 1000 > asset.durationMs + 100)))
      )
        return "标注位置无效";
      const notes = teamNotes(books, members, n.result);
      const { request, approved } = reviewState(notes);
      if (n.type === "request") {
        if (request) return "当前版本已发起确认";
        if (!members.some((m) => m.id === n.to && m.id !== me)) return "请选择同事";
      } else {
        if (!request || n.to || (me !== request.from && me !== request.to)) return "仅本次协作成员可以回复";
        if (n.type === "approve" && (me !== request.to || approved)) return "仅受邀同事可确认一次";
        if (n.type === "reply" && !n.text) return "请输入回复";
      }
      book.notes.push({
        ...n,
        text: n.text || (n.type === "request" ? "请帮忙看一下这版" : "可以用"),
        created: Math.max(Date.now(), (notes.at(-1)?.created ?? 0) + 1),
      });
      break;
    }
  }
}
export function references(a: Action) {
  switch (a.type) {
    case "skill":
      return a.skill.cover ? [a.skill.cover] : [];
    case "publish":
      return [a.item.result];
    case "project":
      return a.ids;
    case "note":
      return [a.note.result];
    default:
      return [];
  }
}
export function visibleResults(me: string, books: Books) {
  const ids = new Set<string>();
  for (const [id, b] of Object.entries(books)) {
    for (const c of b.cases) ids.add(c.result);
    for (const n of b.notes) if (n.type === "request" && (id === me || n.to === me)) ids.add(n.result);
    for (const s of b.skills) if (s.cover && (s.team || id === me)) ids.add(s.cover);
  }
  return [...ids];
}

export function libraryView(me: string, members: Member[], books: Books, media: AssetView[]) {
  const mine = books[me] ?? emptyBook();
  const assets = new Map(media.map((a) => [a.id, a]));
  const skills: ListedSkill[] = [];
  const reuse = new Map<string, number>();
  for (const { id } of members) {
    for (const k of books[id]?.uses ?? []) {
      if (!k.startsWith("case:") && !k.startsWith(id + ":")) reuse.set(k, (reuse.get(k) ?? 0) + 1);
    }
  }
  const counts = new Map<string, { views: number; favs: number; uses: number }>();
  for (const [id, b] of Object.entries(books)) {
    for (const kind of ["views", "hearts", "uses"] as const) {
      for (const k of b[kind]) {
        if (!k.startsWith("case:")) continue;
        const rid = k.slice(5);
        if (books[id]?.cases.some((c) => c.result === rid)) continue;
        const total = counts.get(rid) ?? { views: 0, favs: 0, uses: 0 };
        total[kind === "hearts" ? "favs" : kind]++;
        counts.set(rid, total);
      }
    }
  }
  const projects: (Notebook["projects"][number] & { mine: boolean })[] = [];
  const cases = members.flatMap(({ id, name }) => {
    const b = books[id];
    if (!b) return [];
    for (const s of b.skills) {
      if (!s.team && id !== me) continue;
      const cover = s.cover && assets.get(s.cover);
      skills.push({
        ...s,
        reuses: s.team ? (reuse.get(s.id) ?? 0) : 0,
        author: name,
        mine: id === me,
        image: cover ? (cover.posterUrl ?? cover.url) : undefined,
        video: cover && cover.type === "video" ? cover.url : undefined,
      });
    }
    projects.push(...b.projects.map((p) => ({ ...p, mine: id === me })));
    return b.cases.flatMap((c) => {
      const asset = assets.get(c.result);
      if (!asset) return [];
      const stats = counts.get(c.result) ?? { views: 0, favs: 0, uses: 0 };
      return [{ ...c, asset: { ...asset, userPrompt: c.prompt }, author: name, ...stats }];
    });
  });
  const notes = teamNotes(books, members);
  const reviews = reviewThreads(notes, me).flatMap(({ request, group, status, latest }) => {
    const asset = assets.get(request.result);
    if (!asset) return [];
    const peer = request.from === me ? request.to : request.from;
    return [{
      result: asset.id, group, status, latest, peer: members.find((m) => m.id === peer)?.name ?? "团队成员",
      title: asset.productName || asset.templateName || asset.sku || "自由创作",
      image: asset.posterUrl ?? (asset.type === "image" ? asset.url : null),
    }];
  });
  return {
    me,
    members,
    skills,
    cases,
    projects,
    notes,
    reviews,
    voicePrefs:mine.voicePrefs,
    brandVoices:members.flatMap(m=>m.role==="admin"?(books[m.id]?.brandVoices??[]).map(p=>({...p,owner:m.id})):[]).sort((a,b)=>(b.updated??0)-(a.updated??0)),
    clips: mine.clips,
    hearts: mine.hearts,
    recent: mine.uses.filter((k) => !k.startsWith("case:")),
  };
}
export type Library = ReturnType<typeof libraryView>;
export type TeamCase = Library["cases"][number];

export function homeSkills(skills: ListedSkill[], recent: string[], avoid = new Set<string>()) {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const builtins = skills.filter((s) => s.id.startsWith("builtin-"));
  const team = skills.filter((s) => s.team);
  const used = [...recent].reverse().flatMap((id) => byId.get(id) ?? []);
  const popular = [...team].sort((a, b) => (b.reuses ?? 0) - (a.reuses ?? 0));
  const latest = [...team].sort((a, b) => (b.sharedAt ?? 0) - (a.sharedAt ?? 0));
  const ordered = new Set<ListedSkill>();
  const fill = (pool: ListedSkill[], limit: number) => {
    for (const s of pool) {
      if (ordered.size >= limit) break;
      if (s.image && [...ordered].some((item) => item.image === s.image)) continue;
      ordered.add(s);
    }
  };
  fill([...used, ...builtins], 2);
  fill(
    popular.filter((s) => s.reuses),
    4,
  );
  fill(latest, 6);
  fill([...builtins, ...team], 12);
  // 只换技能的展示位置，案例的推荐排序保持不变。
  const items = [...ordered];
  const repeated = (s: ListedSkill) => !!s.image && avoid.has(s.image);
  return [...items.filter((s) => !repeated(s)), ...items.filter(repeated)];
}

export function recommended(items: TeamCase[], now = Date.now()) {
  const avg = items.reduce((a, c) => a + c.favs, 0) / (items.reduce((a, c) => a + c.views, 0) || 1);
  const score = (c: TeamCase) => (c.favs + 5 * avg) / (c.views + 5);
  const ranked = [...items].sort((a, b) => score(b) - score(a));
  const latest = ranked.filter((c) => now - c.created < 7 * 86400000 && c.views < 5).sort((a, b) => b.created - a.created);
  const popular = [...ranked].sort((a, b) => b.uses - a.uses);
  const seen = new Set<string>();
  return ranked.map((_, i) => {
    const pool = [3, 8].includes(i % 10) ? latest : i % 10 === 6 ? popular : ranked;
    const c = pool.find((x) => !seen.has(x.result)) ?? ranked.find((x) => !seen.has(x.result))!;
    seen.add(c.result);
    return c;
  });
}

export function fields(text: string) {
  return [...new Set(Array.from(text.matchAll(/\{([^{}\n]{1,16})\}/g), (m) => m[1]!))].filter((k) => k !== "商品");
}
export function renderPrompt(skill: Skill, product?: ProductView, extra = "") {
  const base = skill.prompt.replace(/\{([^{}\n]{1,16})\}/g, (m, k) =>
    k === "商品" ? (product?.name ?? (skill.tool === "free" ? "主体" : "参考图中的商品")) : skill.values[k]?.trim() || m,
  );
  return [base, extra.trim()].filter(Boolean).join(/[。！？；，]$/.test(base) ? "" : "，");
}
export function anonymize(text: string, products: Pick<ProductView, "name" | "sku">[]) {
  for (const p of products) for (const v of [p.name, p.sku]) if (v) text = text.replaceAll(v, "{商品}");
  return text;
}
export function fromAsset(a: AssetView, text?: string): Skill {
  const prompt = text || a.userPrompt || a.templateName || "保留商品细节和包装文字，柔和光影";
  return {
    id: "",
    name: a.templateName || a.productName || "我的技能",
    team: false,
    desc: "",
    values: {},
    cover: a.id,
    templateId: a.templateId ?? undefined,
    model: a.tool === "edit" ? "" : a.provider + "::" + a.model,
    category: a.type === "video" ? "视频制作" : "商品摄影",
    prompt: anonymize(prompt, [{ name: a.productName || "", sku: a.sku || "" }]),
    tool: a.type === "video" ? "video" : a.tool === "white_bg" ? "white_bg" : "scene",
    ratio: ratios.find((r) => r === a.aspectRatio) ?? "1:1",
    duration: (a.durationMs ?? 0) > 5000 ? 10 : 5,
  };
}
export function presets(templates: TemplateView[]): ListedSkill[] {
  const specs = [
    ["淘宝纯净白底", "white_bg", "1:1", "标准电商白底，保留产品自然接触投影", 0],
    ["小红书晨光种草", "scene", "3:4", "{时段}窗边斜射光，自然生活气息，适合笔记首图", 0],
    ["5s 抖店主图视频", "video", "9:16", "镜头平稳推进聚焦产品细节，光斑柔和流动", 0],
    ["高级大理石棚拍", "scene", "1:1", "冷调洞石台面，商业杂志级硬光阴影", 1],
    ["法式奶油礼盒风", "scene", "3:4", "暖米色柔光微水泥背景，顶部留白 25%", 2],
  ] as const;
  return specs.map(([name, tool, ratio, prompt, i], index) => {
    const tpl = templates.filter((t) => t.tool === tool)[i];
    return {
      id: "builtin-" + index,
      name,
      tool,
      ratio,
      prompt: "以{商品}为主体，" + prompt,
      duration: 5,
      values: prompt.includes("{时段}") ? { 时段: "清晨" } : ({} as Record<string, string>),
      category: tool === "video" ? "视频制作" : tool === "white_bg" ? "商品摄影" : "场景生成",
      desc: "选择本次商品，沿用技能的构图和光影。",
      model: "",
      team: false,
      mine: false,
      author: "内置",
      image: tpl?.coverUrl ?? undefined,
    };
  });
}
