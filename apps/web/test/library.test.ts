import {compositionProduct} from "@/lib/recording";
import { describe, expect, it } from "vitest";
import { latestPerCell } from "@feiai/core/shared";
import type { TaskInput } from "@feiai/db";
import type { AssetView, ProductView } from "@/lib/types";
import {
  actionSchema,
  emptyBook,
  fields,
  fromAsset,
  homeSkills,
  libraryView,
  presets,
  reviewThreads,
  reviewState,
  recommended,
  renderPrompt,
  updateBook,
  visibleResults,
  type TeamCase,
} from "@/lib/library";

const me = "10000000-1111-4111-8111-000000000001";
const other = "10000000-1111-4111-8111-000000000002";
const result = "20000000-1111-4111-8111-000000000003";
const team = [
  { id: me, name: "甲" },
  { id: other, name: "乙" },
];
const asset = {
  id: result,
  mine: true,
  type: "image",
  picked: true,
  productName: "咖啡杯",
  sku: "M-1",
  aspectRatio: "3:4",
  userPrompt: "让咖啡杯在{背景}前悬浮",
  url: "/image",
} as AssetView;

describe("技能与团队案例", () => {
  it("五个内置技能不携带商品，保存和渲染时分离商品、变量与手写要求", () => {
    expect(presets([])).toHaveLength(5);
    const s = { ...fromAsset(asset), values: { 背景: "浅灰色" } };
    expect(s.prompt).toBe("让{商品}在{背景}前悬浮");
    expect(fields(s.prompt)).toEqual(["背景"]);
    expect(renderPrompt(s, { name: "保温杯" } as ProductView, "顶部留白")).toBe("让保温杯在浅灰色前悬浮，顶部留白");
    expect(renderPrompt(s)).not.toContain("咖啡杯");
    const action = actionSchema.parse({ type: "skill", skill: { ...s, id: me + ":skill", productId: result } });
    expect(action).not.toHaveProperty("skill.productId");
  });
  it("成员只能维护自己的技能，私有技能和提示词对同事不可见", () => {
    const b = emptyBook();
    const s = { ...presets([])[0]!, id: me + ":one", cover: result };
    expect(updateBook(b, { type: "skill", skill: s }, other, [asset], team)).toBeTruthy();
    updateBook(b, { type: "skill", skill: s }, me, [asset], team);
    updateBook(b, { type: "clip", clip: { name: "灵感", prompt: "柔和" } }, me, [], team);
    const books = { [me]: b };
    expect(visibleResults(other, books)).toEqual([]);
    expect(libraryView(other, team, books, [asset])).toMatchObject({ skills: [], clips: [], cases: [] });
    updateBook(b, { type: "skill", skill: { ...s, team: true } }, me, [asset], team);
    expect(libraryView(other, team, books, [asset]).skills).toHaveLength(1);
  });
  it("精选不发布，主动分享后按成员去重，排除作者的收藏，撤回不改变交付状态", () => {
    const book = emptyBook(),
      viewer = emptyBook(),
      books = { [me]: book, [other]: viewer };
    const read = () => libraryView(me, team, books, [asset]).cases;
    expect(read()).toEqual([]);
    const item = { result, name: "晨光", prompt: "柔光" };
    expect(updateBook(viewer, { type: "publish", item }, other, [{ ...asset, mine: false }], team)).toBeTruthy();
    updateBook(book, { type: "publish", item }, me, [asset], team);
    for (const b of [book, viewer, viewer])
      updateBook(b, { type: "mark", id: "case:" + result, kind: "hearts", on: true }, me, [], team);
    expect(read()[0]).toMatchObject({ views: 1, favs: 1 });
    updateBook(book, { type: "remove", kind: "cases", id: result }, me, [], team);
    expect(read()).toEqual([]);
    expect(asset.picked).toBe(true);
  });
  it("首页按最近使用、团队复用人数和最新共享展示，排除私有技能和重复封面", () => {
    const a = emptyBook(),
      b = emptyBook(),
      books = { [me]: a, [other]: b };
    const defaults = presets([]);
    const share = (id: string, sharedAt: number) => ({ ...defaults[0]!, id: other + ":" + id, team: true, sharedAt });
    const skills = [share("a", 2), share("b", 3), share("c", 4), share("d", 5), share("e", 6)];
    b.skills = [...skills, { ...share("hidden", 7), team: false }];
    for (const id of [skills[0]!.id, skills[1]!.id, defaults[0]!.id, defaults[1]!.id, defaults[0]!.id]) {
      updateBook(a, { type: "mark", kind: "uses", on: true, id }, me, [], team);
    }
    const view = libraryView(me, team, books, []);
    expect(view.skills[0]?.reuses).toBe(1);
    expect(view.skills).toHaveLength(5);
    const ordered = homeSkills([...view.skills, ...defaults], view.recent);
    expect(ordered.slice(0, 6).map((s) => s.id)).toEqual([
      defaults[0]!.id,
      defaults[1]!.id,
      skills[0]!.id,
      skills[1]!.id,
      skills[4]!.id,
      skills[3]!.id,
    ]);
    expect(new Set(ordered.map((x) => x.id)).size).toBe(ordered.length);
    expect(homeSkills(defaults, [])).toEqual(defaults);
    const covers = defaults.map((s, i) => ({ ...s, image: i + ".webp" }));
    const rail = homeSkills(covers, [], new Set(["0.webp", "2.webp"]));
    expect(rail.map((s) => s.image)).toEqual(["1.webp", "3.webp", "4.webp", "0.webp", "2.webp"]);
    expect(
      homeSkills(
        defaults.map((s) => ({ ...s, image: "one.webp" })),
        [],
      ),
    ).toHaveLength(1);
  });
  it("留出新案例和高复用案例的展示位，排序不重复", () => {
    const items = Array.from(
      { length: 12 },
      (_, i) =>
        ({
          result: String(i),
          created: i > 9 ? Date.now() + i : 0,
          views: i > 9 ? 0 : 30,
          favs: i > 9 ? 0 : 25 - i,
          uses: i === 9 ? 50 : 1,
        }) as TeamCase,
    );
    const ranked = recommended(items);
    expect(new Set(ranked.map((c) => c.result)).size).toBe(12);
    expect(ranked[3]?.result).toBe("11");
    expect(ranked[6]?.result).toBe("9");
  });
  it("同一作品可关联多个店铺活动，意见仅归属当前版本", () => {
    const b = emptyBook();
    for (const shop of ["一店", "二店", "二店"])
      updateBook(b, { type: "project", project: { brand: "晨光", shop, campaign: "上新" }, ids: [result] }, me, [asset], team);
    expect(b.projects).toHaveLength(2);
    expect(b.projects[0]?.ids).toEqual([result]);
    expect(updateBook(b, { type: "note", note: { type: "request", text: "确认", result, to: me } }, me, [asset], team)).toBeTruthy();
    updateBook(b, { type: "note", note: { type: "request", text: "确认", result, to: other, x: 0.2, y: 0.4 } }, me, [asset], team);
    expect(libraryView(other, team, { [me]: b }, []).notes).toMatchObject([{ to: other, result, from: me }]);
  });
  it("确认绑定受邀人和版本，回复后仍待确认，确认后补充意见不改变状态", () => {
    const third = "10000000-1111-4111-8111-000000000003";
    const members = [...team, { id: third, name: "丙" }];
    const books: Record<string, ReturnType<typeof emptyBook>> = { [me]: emptyBook(), [other]: emptyBook(), [third]: emptyBook() };
    const post = (id: string, type: "request" | "reply" | "approve", text = "", rid = result) =>
      updateBook(
        books[id]!,
        { type: "note", note: { result: rid, type, text, to: type === "request" ? other : undefined } },
        id,
        [{ ...asset, id: rid }],
        members,
        books,
      );
    const read = () => libraryView(me, members, books, []).notes;
    expect(post(me, "approve")).toBeTruthy();
    expect(post(me, "request")).toBeUndefined();
    expect(post(me, "request")).toBeTruthy();
    expect(post(me, "approve")).toBeTruthy();
    expect(post(third, "reply", "误回复")).toBeTruthy();
    expect(post(third, "approve")).toBeTruthy();
    expect(post(other, "approve", "", third)).toBeTruthy();
    expect(post(me, "reply", "请看反光")).toBeUndefined();
    expect(reviewState(read()).status).toBe("待确认");
    expect(post(other, "reply", "看到了")).toBeUndefined();
    expect(reviewState(read()).status).toBe("有反馈");
    expect(reviewThreads(read(), other)).toMatchObject([{ group: "pending", request: { result, text: "请帮忙看一下这版" } }]);
    expect(reviewThreads(read(), me)).toMatchObject([{ group: "sent", latest: { text: "看到了" } }]);
    expect(post(me, "reply", "补充说明")).toBeUndefined();
    expect(reviewThreads(read(), me)).toMatchObject([{ group: "sent", status: "有反馈" }]);
    expect(reviewThreads(read(), third)).toEqual([]);
    expect(visibleResults(other, books)).toContain(result);
    expect(visibleResults(third, books)).not.toContain(result);
    expect(post(other, "approve")).toBeUndefined();
    expect(post(other, "approve")).toBeTruthy();
    expect(post(me, "reply", "收到")).toBeUndefined();
    expect(reviewState(read()).status).toBe("已确认");
    expect(reviewThreads(read(), other)).toMatchObject([{ group: "done" }]);
  });
  it("图片只收完整坐标，视频只在主动标记时带时间", () => {
    const b = emptyBook();
    const note = { result, type: "request" as const, text: "", to: other };
    const video = { ...asset, type: "video" as const, durationMs: 5000 };
    expect(updateBook(b, { type: "note", note: { ...note, x: 0 } }, me, [asset], team)).toBeTruthy();
    expect(updateBook(b, { type: "note", note: { ...note, time: 2 } }, me, [asset], team)).toBeTruthy();
    expect(updateBook(b, { type: "note", note: { ...note, x: 0, y: 1 } }, me, [video], team)).toBeTruthy();
    expect(updateBook(b, { type: "note", note: { ...note, time: 6 } }, me, [video], team)).toBeTruthy();
    expect(updateBook(b, { type: "note", note: { ...note, time: 0 } }, me, [video], team)).toBeUndefined();
    expect(b.notes[0]?.time).toBe(0);
  });
  it("精修候选不会取代矩阵原任务", () => {
    const input: TaskInput = { productId: me, templateId: "tpl", aspectRatio: "1:1", count: 1, prompt: "图" };
    const source = { input, createdAt: new Date(1) };
    const edit = { input: { ...input, batchSource: result }, createdAt: new Date(2) };
    expect(latestPerCell({ kind: "matrix", templateIds: ["tpl"], workflow: null }, [edit, source]).get(me + "|tpl")).toBe(source);
  });
});

describe("声音与成片交付",()=>{
  it("音频标记时间点沿用协作校验",()=>{
    const b=emptyBook();
    const item={...asset,type:"audio" as const,durationMs:2500};
    const note={type:"request" as const,result,to:other,time:1,text:"此处慢一点"};
    expect(updateBook(b,{type:"note",note:{...note,time:3}},me,[item],team)).toBe("标注位置无效");
    expect(updateBook(b,{type:"note",note},me,[item],team)).toBeFalsy();
    expect(b.notes[0]?.time).toBe(1);
  });
  it("管理员可发布团队品牌预设，个人读音不共享",()=>{
    const b=emptyBook();
    const members=team.map(m=>({...m,role:m.id===me?"admin":"member"}));
    const preset=actionSchema.parse({type:"brandVoice",preset:{name:"品牌",voice:"Cherry",tone:"轻柔推荐"}});
    expect(updateBook(b,preset,other,[],members)).toBeTruthy();
    expect(updateBook(b,preset,me,[],members)).toBeFalsy();
    updateBook(b,{type:"voicePrefs",prefs:{brand:"Cherry",recent:[],stars:[],dictionary:{型号:"读音"}}},me,[],members);
    const view=libraryView(other,members,{[me]:b},[]);
    expect(view.brandVoices[0]?.name).toBe("品牌");
    expect(view.voicePrefs).toBeUndefined();
  });
  it("合成与输入顺序无关，多个商品不误归属",()=>{
    expect(compositionProduct([{}, {productId:"A"}, {productId:"A"}])).toBe("A");
    expect(compositionProduct([{productId:"A"}, {}, {productId:"B"}])).toBeUndefined();
  });
});
