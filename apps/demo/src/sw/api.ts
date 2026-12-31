/**
 * 模拟服务端的路由，逐个对应 apps/web/src/app/api 下的接口：参数校验用同一份 zod schema，
 * 返回的数据结构一致，前端组件不需要知道自己跑在演示站里。
 */
import type { GraphEdge, GraphNode } from "@feiai/core/canvas-graph";
import type { LayoutDoc } from "@feiai/core/layout";
import { batchSourceOf,cellKeyOf, fileUrl } from "@feiai/core/shared";
import { AppError } from "@feiai/core/task-spec";
import {
  createApiTokenSchema,
  adjustCreditsSchema,
  assetQuerySchema,
  createBatchSchema,
  batchVersionSchema,
  createCanvasSchema,
  createEditSchema,
  createLayoutSchema,
  createMemberSchema,
  createProductSchema,referenceSchema,
  createTaskSchema,
  createTemplateSchema,
  importItemsSchema,
  productLookupSchema,
  productQuerySchema,
  updateProductSchema,
  updateTemplateSchema,
  createWorkflowBatchSchema,
  exportAssetsSchema,
  exportOptionsSchema,
  pickSchema,
  publishWorkflowSchema,
  rerunCellSchema,
  runCanvasSchema,
  updateCanvasSchema,
  updateLayoutSchema,
  updateMemberSchema,
} from "@feiai/core/validation";
import { toAssetView, toBatchSummaryView, toLayoutSummaryView, toProductView, toTemplateRowView, toTemplateView, toWorkflowView } from "@/lib/view-model";
import { z } from "zod";
import type { DemoUser } from "./dataset";
import { exportZip } from "./export";
import {compositionProduct,recording,recordingSpec} from "@/lib/recording";
import {files as mediaFiles} from "./idb";
import { saveImage, serveFile, serveFont } from "./files";
import { HttpError, handleError, json } from "./http";
import { layoutPreview } from "./layout";
import * as C from "./catalog";
import * as E from "./edits";
import * as L from "./logic";
import { loadPage } from "./pages";
import { batchValues,retouchBatch,localSpec, localBody } from "@/lib/local-edit";
import { enqueueTasks, advance, cancelStudioTask, me, tasksWhere } from "./sim";
import { resetState, withState, type DemoState } from "./store";
import { actionSchema, emptyBook, libraryView, references, updateBook, visibleResults, type Books } from "@/lib/library";
import { taskView } from "./views";
import * as T from "./tokens";

type Ctx = { req: Request; url: URL; params: string[]; s: DemoState };
type Handler = (c: Ctx) => Response | Promise<Response>;

const routes: { method: string; pattern: RegExp; handler: Handler; state?: false }[] = [];
const on = (method: string, path: string, handler: Handler, opts: { state?: false } = {}) =>
  routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, "([^/]+)").replace(/\*$/, "(.+)")}$`), handler, ...opts });

const id = (v: string | undefined) => z.uuid("无效的 id").parse(v);
const MAX_GRAPH_BYTES = 1024 * 1024;

async function bodyText(req: Request): Promise<string> {
  const text = await req.text();
  if (text.length > MAX_GRAPH_BYTES) throw new HttpError(413, "画布内容太大，请拆分成多个画布");
  return text;
}

const DEMO_CUTOUT = "演示站不运行自动抠图（需要在服务器上跑抠图模型），可以手动上传透明图。";
const DEMO_ONLY = "演示站不会连接真实的模型服务，模型渠道只能查看。部署自己的 feiAI 后，在这里填写 API Key 接入模型。";

// ---------------------------------------------------------------- 演示站自己的接口

on("GET", "/api/__demo/page/:name", async ({ url, params, s }) => json(await loadPage(s, params[0]!, url.searchParams)));

on("GET", "/api/__demo/showcase", ({ s }) => {
  const items = s.data.showcase.flatMap((rid) => {
    const r = s.data.results.find((x) => x.id === rid);
    const t = r && s.data.tasks.find((x) => x.id === r.taskId);
    if (!r?.storageKey || !t) return [];
    const p = t.input.productId ? s.data.products.find((x) => x.id === t.input.productId) : undefined;
    const tpl = t.input.templateId ? s.data.templates.find((x) => x.id === t.input.templateId) : undefined;
    return [
      {
        url: fileUrl(r.storageKey)!,
        posterUrl: fileUrl(r.posterKey),
        type: r.type,
        width: r.width,
        height: r.height,
        label: [p?.name, tpl?.name].filter(Boolean).join(" · "),
      },
    ];
  });
  return json({ items });
});

// ---------------------------------------------------------------- 登录（演示站不需要）

on("POST", "/api/auth/login", () => json({ ok: true }));
on("POST", "/api/auth/logout", () => json({ ok: true }));
on("POST", "/api/auth/password", () => json({ error: "演示站没有登录，不需要修改密码" }, 400));

// ---------------------------------------------------------------- 任务

on("GET", "/api/tasks", ({ url, s }) => {
  const meId = s.data.meId;
  const raw = url.searchParams.get("ids");
  if (raw) {
    const ids = new Set(z.array(z.uuid("id 无效")).max(100).parse(raw.split(",").filter(Boolean)));
    return json({ tasks: tasksWhere(s, (t) => t.userId === meId && ids.has(t.id)).map(taskView) });
  }
  const includeAll = url.searchParams.get("all") === "1";
  return json({
    tasks: tasksWhere(s, (t) => t.userId === meId && (includeAll || (!t.batchId && !t.canvasId && !t.input.mediaEdit)), includeAll ? 20 : 30).map(taskView),
  });
});

on("POST", "/api/tasks/:id/cancel", ({ s, params }) => {
  const refunded = cancelStudioTask(s, id(params[0]));
  if (refunded === null) throw new HttpError(409, "任务已结束，无法取消");
  return json({ refunded });
});

on("POST", "/api/tasks", async ({ req, s }) => {
  const body = createTaskSchema.parse(await req.json());
  const task = L.createTask(s, body);
  return json({ id: task.id }, 201);
});

on("POST", "/api/batches/:id/versions",async ({req,params,s})=>{
  const batch=L.ownBatch(s,id(params[0]));
  const {result,replace}=batchVersionSchema.parse(await req.json());
  const h=E.editHistory(s,result);
  const rootResultId=batchSourceOf(result,batch.id,h.rootResultId,h.versions);
  const taskOf=(rid:string|null)=>s.data.tasks.find(t=>t.id===s.data.results.find(r=>r.id===rid)?.taskId);
  const source=taskOf(rootResultId);
  const edit=taskOf(result);
  if(!rootResultId||source?.batchId!==batch.id||!cellKeyOf(batch,source.input)||!edit||edit.userId!==s.data.meId||
    edit.tool!=="edit"||edit.status!=="succeeded"||edit.canvasId||edit.batchId&&edit.batchId!==batch.id)
    throw new HttpError(400,"精修版本与原批次不匹配");
  const {productId,templateId,nodeId}=source.input;
  edit.input={...edit.input,productId,templateId,nodeId,batchSource:rootResultId};
  edit.batchId=batch.id;
  if(replace){L.setPicked(s,rootResultId,false);L.setPicked(s,result,true);}
  return json({ok:true});
});

on("PATCH", "/api/results/:id", async ({ req, params, s }) => {
  L.setPicked(s, id(params[0]), pickSchema.parse(await req.json()).picked);
  return json({ ok: true });
});

// ---------------------------------------------------------------- 商品、上传、作品库

on("GET", "/api/products", ({ url, s }) => {
  const page = C.listProducts(s, productQuerySchema.parse(Object.fromEntries(url.searchParams)));
  return json({ products: page.items.map(toProductView), next: page.next });
});

const splitPoints = (v: FormDataEntryValue | null) =>
  (typeof v === "string" ? v : "")
    .split(/[,，、;；\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
const formFile = (form: FormData, key: string) => {
  const v = form.get(key);
  return v instanceof Blob && v.size > 0 ? v : undefined;
};
const needFile = (form: FormData, key: string) => {
  const f = formFile(form, key);
  if (!f) throw new HttpError(400, "请选择图片");
  return f;
};

on("POST", "/api/products", async ({ req, s }) => {
  const form = await req.formData();
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const body = createProductSchema.parse({
    sku: str("sku"),
    name: str("name"),
    category: str("category") || undefined,
    sellingPoints: splitPoints(form.get("sellingPoints")),
  });
  const product = await C.createProduct(s, body, formFile(form, "image"));
  return json({ product: toProductView(product) }, 201);
});

on("POST", "/api/products/lookup", async ({ req, s }) => {
  const { skus } = productLookupSchema.parse(await req.json());
  return json({ products: C.lookupProducts(s, skus) });
});

on("POST", "/api/products/import", async ({ req, s }) => {
  const form = await req.formData();
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("items") ?? ""));
  } catch {
    throw new HttpError(400, "items 不是有效的 JSON");
  }
  const items = importItemsSchema.parse(raw);
  const files = new Map<string, Blob>();
  for (const it of items) {
    const f = it.image ? formFile(form, it.image) : undefined;
    if (it.image && f) files.set(it.image, f);
  }
  return json({ results: await C.importProducts(s, items, files) });
});

on("POST", "/api/products/cutout", () => json({ error: DEMO_CUTOUT }, 400));

on("GET", "/api/products/:id", ({ params, s }) => json({ product: toProductView(C.getProduct(s, id(params[0]))) }));

on("PATCH", "/api/products/:id", async ({ req, params, s }) => {
  const patch = updateProductSchema.parse(await req.json());
  return json({ product: toProductView(C.updateProduct(s, id(params[0]), patch)) });
});

on("GET","/api/products/:id/references",({s,params})=>json({items:s.productRefs?.[id(params[0])]??[]}));
on("POST","/api/products/:id/references",async({s,params,req})=>{
  const pid=id(params[0]);
  if(C.getProduct(s,pid).archivedAt)throw new HttpError(404,"商品不可用");
  const form=await req.formData();
  const body=referenceSchema.parse(Object.fromEntries(form));
  const rows=(s.productRefs??={})[pid]??=[];
  let url:string;
  if(body.result){
    const r=s.data.results.find(x=>x.id===body.result);
    if(!r?.storageKey||r.type!=="image"||s.data.tasks.find(t=>t.id===r.taskId)?.input.productId!==pid)throw new HttpError(400,"请选择当前商品的图片");
    if(rows.some(row=>row.result===r.id))return json({ok:true});
    url=fileUrl(r.storageKey)!;
  }else{
    const f=form.get("image");
    if(!(f instanceof Blob))throw new HttpError(400,"请上传实拍图");
    url=fileUrl((await saveImage(f,ext=>"products/"+pid+"/refs/"+crypto.randomUUID()+"."+ext)).key)!;
  }
  rows.push({id:crypto.randomUUID(),angle:body.angle,url,result:body.result});
  return json({ok:true},201);
});
on("DELETE","/api/products/:id/references",({s,params,url})=>{
  const pid=id(params[0]);
  if(s.productRefs)s.productRefs[pid]=s.productRefs[pid]?.filter(r=>r.id!==url.searchParams.get("ref"))??[];
  return json({ok:true});
});
on("PUT", "/api/products/:id/image", async ({ req, params, s }) => {
  const p = await C.setProductImage(s, id(params[0]), needFile(await req.formData(), "image"));
  return json({ product: toProductView(p) });
});

on("POST", "/api/products/:id/cutout", () => json({ error: DEMO_CUTOUT }, 400));

on("PUT", "/api/products/:id/cutout", async ({ req, params, s }) => {
  const p = await C.setProductCutout(s, id(params[0]), needFile(await req.formData(), "image"));
  return json({ product: toProductView(p) });
});

on("DELETE", "/api/products/:id/cutout", ({ params, s }) => json({ product: toProductView(C.clearProductCutout(s, id(params[0]))) }));

// ---------------------------------------------------------------- 模板

on("GET", "/api/templates", ({ s }) => json({ templates: C.listTemplates(s, me(s)).map(toTemplateRowView) }));

on("POST", "/api/templates", async ({ req, s }) => {
  const t = C.createTemplate(s, me(s), createTemplateSchema.parse(await req.json()));
  return json({ template: toTemplateView(t) }, 201);
});

on("PATCH", "/api/templates/:id", async ({ req, params, s }) => {
  const t = C.updateTemplate(s, me(s), id(params[0]), updateTemplateSchema.parse(await req.json()));
  return json({ template: toTemplateView(t) });
});

on("PUT", "/api/templates/:id/cover", async ({ req, params, s }) => {
  const t = await C.setTemplateCover(s, me(s), id(params[0]), needFile(await req.formData(), "image"));
  return json({ template: toTemplateView(t) });
});

on("DELETE", "/api/templates/:id/cover", ({ params, s }) => json({ template: toTemplateView(C.clearTemplateCover(s, me(s), id(params[0]))) }));

on("POST", "/api/templates/:id/duplicate", ({ params, s }) => json({ template: toTemplateView(C.duplicateTemplate(s, me(s), id(params[0]))) }, 201));

on("POST", "/api/uploads", async ({ req, s }) => {
  const file = (await req.formData()).get("file");
  if (!(file instanceof Blob) || file.size === 0) throw new HttpError(400, "请选择图片");
  const uid = crypto.randomUUID();
  const saved = await saveImage(file, (ext) => `uploads/${s.data.meId}/${uid}.${ext}`);
  s.data.uploads.push({ id: uid, userId: s.data.meId, storageKey: saved.key, mime: saved.mime, width: saved.width, height: saved.height, createdAt: new Date() });
  return json({ id: uid, url: fileUrl(saved.key), width: saved.width, height: saved.height }, 201);
});

on("GET","/api/vision",()=>json({model:null}));
on("GET", "/api/films", () => json({ online: false, demo: true, jobs: [] }));
on("POST", "/api/films", () => json({ error: "演示站只提供本机 WebM 导出" }, 400));
on("GET", "/api/admin/audio", () => json({ demo: true, routes: [] }));
on("PUT", "/api/admin/audio", () => json({ error: DEMO_ONLY }, 400));
on("GET", "/api/audio", ({ s }) =>
  json({
    demo: true,
    sample:
      s.data.results.find(
        (r) =>
          r.type === "video" &&
          r.storageKey?.endsWith(".mp4") &&
          s.data.tasks.some((t) => t.id === r.taskId && t.input.productId?.endsWith("0004")),
      )?.id ?? s.data.results.find((r) => r.type === "video" && r.storageKey)?.id,
    model: null,
    voices: ["惠惠", "康康", "瑶瑶", "Zira"],
    profiles:[["惠惠","女声","青年","中文","轻柔"],["康康","男声","成年","中文","沉稳"],["瑶瑶","女声","成年","中文","清晰"],["Zira","女声","成年","英语","清晰"]].map(([id,gender,age,language,traits])=>({id,gender,age,language,traits})),
    price: 0,
  }),
);
on("POST", "/api/audio", () => json({ error: "演示站仅支持本地示例" }, 400));
on("POST","/api/vision",()=>json({error:"演示站仅提供免费本地分析"},400));
on("POST","/api/media/local",async({s,req})=>{
  const {body,bytes,result,ext}=await recording(await req.formData());
  if(body.sources?.some(id=>!s.data.results.some(r=>r.id===id&&r.storageKey)))throw new HttpError(404,"成片素材已失效");
  const original=s.data.results.find(r=>r.id===(body.source??body.sources?.[0])&&(!body.source||r.type==="video")&&r.storageKey);
  const source=s.data.tasks.find(t=>t.id===original?.taskId);
  if(body.source&&(!original||!source))throw new HttpError(404,"原片已失效，请重新选择视频");
  const spec=recordingSpec(body,source?.input,body.source?original?.durationMs??null:null,result);
  if(body.sources){
    const ids=new Set(body.sources);
    const sources=new Set(s.data.results.filter(r=>ids.has(r.id)).map(r=>r.taskId));
    spec.input.productId=compositionProduct(s.data.tasks.filter(t=>sources.has(t.id)).map(t=>t.input));
  }
  const task=enqueueTasks(s,[spec])[0]!;
  task.status="succeeded";
  task.finishedAt=new Date();
  const storageKey="results/"+task.id+"/0."+ext;
  await mediaFiles.put(storageKey,{data:new Blob([bytes],{type:result.mime}),mime:result.mime});
  s.data.results.push({...result,id:crypto.randomUUID(),taskId:task.id,index:0,storageKey,posterKey:null,text:null,favorite:false,picked:false,createdAt:new Date()});
  return json({task:taskView(tasksWhere(s,t=>t.id===task.id)[0]!)},201);
});

// 图片编辑（对应 apps/web/src/app/api/edits）
on("POST","/api/edits/local", async ({req,s})=>{
  const form=await req.formData();
  const body=localBody.parse(JSON.parse(String(form.get("body"))));
  const source=await E.resolveEditSource(s,body.source,true);
  if(body.step.tool==="replace"&&body.replacement){
    const product=s.data.products.find(p=>fileUrl(p.cutoutImageKey)===body.replacement&&!p.archivedAt);
    if(!product)throw new HttpError(400,"替换商品已变更，请重新选择");
    source.productId=product.id;
  }
  const files=form.getAll("file").filter((file):file is File=>file instanceof Blob);
  if(!files.length || files.length>36) throw new HttpError(400,"请选择 1–36 张图片");
  const saved=[];
  for(const file of files) saved.push(await saveImage(file,ext=>`results/${s.data.meId}/${crypto.randomUUID()}.${ext}`));
  const task=enqueueTasks(s,[localSpec(body,source,saved)])[0]!;
  task.status="succeeded";
  task.finishedAt=new Date();
  saved.forEach((f,index)=>s.data.results.push({id:crypto.randomUUID(),taskId:task.id,index,type:"image",storageKey:f.key,mime:f.mime,width:f.width,height:f.height,posterKey:null,durationMs:null,text:null,favorite:false,picked:false,createdAt:new Date()}));
  return json({task:taskView(tasksWhere(s,t=>t.id===task.id)[0]!)},201);
});

on("GET","/api/edits",({s})=>json({balance:me(s).creditBalance}));
on("POST", "/api/edits", async ({ req, s }) => {
  const form = await req.formData();
  const raw = form.get("body");
  if (typeof raw !== "string") throw new HttpError(400, "缺少参数");
  const body = createEditSchema.parse(JSON.parse(raw));
  const file = form.get("mask");
  const mask = file instanceof Blob && file.size > 0 ? file : undefined;
  if (mask && mask.size > E.MAX_MASK_BYTES) throw new HttpError(400, "蒙版文件太大");
  const task = await E.createEditTask(s, body, mask);
  return json({ task: taskView(tasksWhere(s, (t) => t.id === task.id)[0]!) }, 201);
});

on("GET", "/api/edits/history", ({ url, s }) => json(E.loadEditHistory(s, id(url.searchParams.get("result") ?? undefined))));

function demoLibrary(s: DemoState) {
  const { meId, users, showcase, tasks, results } = s.data;
  const team = users.filter(u => !u.disabled).map(({id,name,role}) => ({id,name,role}));
  const media = (ids: string[]) => L.assetsByIds(s,ids).map(a => toAssetView(a,meId));
  if (!s.books) {
    const books: Books = {};
    for (const a of media(showcase)) {
      const owner = tasks.find(t => t.id === results.find(r => r.id === a.id)?.taskId)?.userId;
      if (!owner) continue;
      const book = books[owner] ??= emptyBook();
      book.cases.push({ result:a.id, name:a.templateName || a.productName || "自由创作",
        prompt:a.userPrompt || a.templateName || "自然柔光，保留主体细节", created:Date.parse(a.createdAt) });
    }
    s.books = books;
  }
  return { meId, team, media, books: s.books };
}

on("GET", "/api/library", ({ s }) => {
  const { meId, team, media, books } = demoLibrary(s);
  return json(libraryView(meId, team, books, media(visibleResults(meId, books))));
});
on("POST", "/api/library", async ({ s, req }) => {
  const { meId, team, media, books } = demoLibrary(s);
  const action = actionSchema.parse(await req.json());
  const error = updateBook(books[meId] ??= emptyBook(), action, meId, media(references(action)), team, books);
  if (error) throw new HttpError(400, error);
  return json({ ok:true });
});

on("GET", "/api/assets", ({ url, s }) => {
  const ids = url.searchParams.getAll("result");
  if (ids.length) {
    const assets = L.assetsByIds(s,z.array(z.uuid()).max(100).parse(ids));
    return json({items:assets.map(a=>toAssetView(a,s.data.meId)),next:null});
  }
  const p = assetQuerySchema.parse(Object.fromEntries(url.searchParams));
  const { items, next } = L.listAssets(s, {
    userId: p.scope === "mine" ? s.data.meId : undefined,
    tool: p.tool,
    media: p.media,
    q: p.q,
    pickedOnly: p.picked === "1",
    cursor: p.cursor,
  });
  return json({ items: items.map((a) => toAssetView(a, s.data.meId)), next });
});

const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", video: "商品视频" };

on("POST", "/api/exports", async ({ req, s }) => {
  const form = await req.formData();
  const list = (k: string) => String(form.get(k) ?? "").split(",").filter(Boolean);
  const opts = exportAssetsSchema.parse({
    folders: form.get("folders") ? JSON.parse(String(form.get("folders"))) : undefined,
    resultIds: list("resultIds"),
    presets: list("presets"),
    fit: form.get("fit") || undefined,
    layoutId: form.get("layoutId") || undefined,
  });
  const rows = L.assetsByIds(s, opts.resultIds);
  if (rows.length === 0) throw new HttpError(404, "没有找到要导出的作品");
  return exportZip(
    s,
    `作品导出-${new Date().toISOString().slice(0, 10)}`,
    rows.map((r) => ({ id: r.id, storageKey: r.storageKey, folder: opts.folders?.[r.id] ?? r.sku ?? "未关联商品", base: r.templateName ?? TOOL_LABEL[r.tool] ?? r.tool, productId: r.productId })),
    opts,
  );
});

// ---------------------------------------------------------------- 批量

on("GET", "/api/batches", ({ s }) => json({ batches: L.listBatches(s).map(toBatchSummaryView) }));

on("POST","/api/batches/retouch",async({s,req})=>{
  const body=retouchBatch.parse(await req.json());
  const rows=s.data.tasks.filter(t=>body.ids.includes(t.id));
  const values=batchValues(body,rows,s.data.meId);
  if(!values)throw new HttpError(400,"请选择本人完成且未归入批次的商品精修任务，每个商品一次");
  const id=crypto.randomUUID();
  s.data.batches.push({...values,id,createdAt:new Date()});
  for(const row of rows)row.batchId=id;
  return json({id},201);
});
on("POST", "/api/batches", async ({ req, s }) => {
  const body = (await req.json()) as { kind?: unknown };
  const batch =
    body?.kind === "workflow" ? L.createWorkflowBatch(s, createWorkflowBatchSchema.parse(body)) : L.createBatch(s, createBatchSchema.parse(body));
  return json({ id: batch.id }, 201);
});

on("GET", "/api/batches/:id", ({ params, s }) => {
  const q = new URLSearchParams({ id: id(params[0]) });
  return json({ batch: (loadPage(s, "batch", q) as { initial: unknown }).initial });
});

on("POST", "/api/batches/:id/auto-pick", ({ params, s }) => json({ picked: L.autoPickFirst(s, id(params[0])) }));

on("POST", "/api/batches/:id/rerun", async ({ req, params, s }) => {
  const body = rerunCellSchema.parse(await req.json());
  const task = L.rerunCell(s, id(params[0]), body.productId, body.column);
  return json({ id: task.id }, 201);
});

on("GET", "/api/batches/:id/download", ({ url, params, s }) => {
  const opts = exportOptionsSchema.parse({
    presets: (url.searchParams.get("presets") || "original").split(",").filter(Boolean),
    fit: url.searchParams.get("fit") || undefined,
    layoutId: url.searchParams.get("layout") || undefined,
  });
  const { batch, files } = L.pickedFiles(s, id(params[0]));
  if (files.length === 0) throw new HttpError(400, "还没有勾选任何图片");
  return exportZip(s, batch.name, files, opts);
});

// ---------------------------------------------------------------- 画布与工作流

on("GET", "/api/canvases", ({ s }) => json({ canvases: L.listCanvases(s) }));

on("POST", "/api/canvases", async ({ req, s }) => {
  const body = createCanvasSchema.parse(await req.json().catch(() => ({})));
  return json({ id: L.createCanvas(s, body.name).id }, 201);
});

on("GET", "/api/canvases/:id", ({ params, s }) => json({ canvas: L.ownCanvas(s, id(params[0])) }));

on("PATCH", "/api/canvases/:id", async ({ req, params, s }) => {
  const cid = id(params[0]);
  const patch = updateCanvasSchema.parse(JSON.parse(await bodyText(req)));
  return json({ updatedAt: L.updateCanvas(s, cid, patch as Parameters<typeof L.updateCanvas>[2]) });
});

on("DELETE", "/api/canvases/:id", ({ params, s }) => {
  L.deleteCanvas(s, id(params[0]));
  return json({ ok: true });
});

on("POST", "/api/canvases/:id/duplicate", ({ params, s }) => {
  const src = L.ownCanvas(s, id(params[0]));
  return json({ id: L.createCanvas(s, `${src.name} 副本`.slice(0, 60), structuredClone(src.graph)).id }, 201);
});

on("POST", "/api/canvases/:id/run", async ({ req, params, s }) => {
  const cid = id(params[0]);
  const body = runCanvasSchema.parse(JSON.parse(await bodyText(req)));
  const graph = body.graph as { nodes: GraphNode[]; edges: GraphEdge[] };
  const r = L.runCanvas(s, cid, graph, body.mode, body.nodeIds, body.expected);
  return json({ runs: r.runs, skipped: r.skipped, tasks: r.tasks.map(taskView) }, 201);
});

on("POST", "/api/canvases/:id/workflow", async ({ req, params, s }) => {
  const cid = id(params[0]);
  const body = publishWorkflowSchema.parse(JSON.parse(await bodyText(req)));
  const wf = L.publishWorkflow(s, cid, {
    groupId: body.groupId,
    name: body.name,
    description: body.description,
    graph: body.graph as { nodes: GraphNode[]; edges: GraphEdge[] },
    form: body.form,
  });
  return json({ id: wf.id, version: wf.version }, 201);
});

on("GET", "/api/workflows", ({ s }) =>
  json({
    workflows: L.listWorkflows(s).map(toWorkflowView),
    isAdmin: me(s).role === "admin",
  }),
);

on("DELETE", "/api/workflows/:id", ({ params, s }) => {
  L.deleteWorkflow(s, id(params[0]));
  return json({ ok: true });
});

on("POST", "/api/workflows/:id/fork", ({ params, s }) => json({ id: L.forkWorkflow(s, id(params[0])).id }, 201));

// ---------------------------------------------------------------- 排版

on("GET", "/api/layouts", ({ s }) => json({ layouts: L.listLayouts(s).map(toLayoutSummaryView) }));

on("POST", "/api/layouts", async ({ req, s }) => json({ id: L.createLayout(s, createLayoutSchema.parse(await req.json())).id }, 201));

on("GET", "/api/layouts/:id", ({ params, s }) => {
  const row = L.getLayout(s, id(params[0]));
  return json({ id: row.id, name: row.name, doc: row.doc, sample: row.sample, updatedAt: row.updatedAt });
});

on("PATCH", "/api/layouts/:id", async ({ req, params, s }) => {
  const lid = id(params[0]);
  const body = updateLayoutSchema.parse(await req.json());
  const row = L.updateLayout(s, lid, { ...body, doc: body.doc as LayoutDoc | undefined });
  return json({ updatedAt: row.updatedAt });
});

on("DELETE", "/api/layouts/:id", ({ params, s }) => {
  L.deleteLayout(s, id(params[0]));
  return json({ ok: true });
});

on("POST", "/api/layouts/:id/duplicate", ({ params, s }) => json({ id: L.duplicateLayout(s, id(params[0])).id }, 201));

on("GET", "/api/layouts/:id/preview", ({ url, params, s }) => {
  const row = L.getLayout(s, id(params[0]));
  const size = z.coerce.number().int().min(64).max(1600).catch(480).parse(url.searchParams.get("size") ?? 480);
  return layoutPreview(s, row, size);
});

// ---------------------------------------------------------------- 管理后台

function requireAdmin(s: DemoState) {
  const u = me(s);
  if (u.role !== "admin") throw new HttpError(403, "需要管理员权限");
  return u;
}

on("GET", "/api/admin/users", ({ s }) => {
  requireAdmin(s);
  return json({ members: L.listMembers(s) });
});

on("POST", "/api/admin/users", async ({ req, s }) => {
  const admin = requireAdmin(s);
  const body = createMemberSchema.parse(await req.json());
  const email = body.email.trim().toLowerCase();
  if (s.data.users.some((u) => u.email === email)) throw new AppError("invalid", `${email} 已经是成员了`);
  const user: DemoUser = {
    id: crypto.randomUUID(),
    email,
    name: body.name.trim(),
    role: body.role,
    departmentId: admin.departmentId,
    creditBalance: body.initialCredits,
    disabled: false,
    lastLoginAt: null,
    createdAt: new Date(),
  };
  s.data.users.push(user);
  return json({ id: user.id, email, password: L.demoPassword() }, 201);
});

on("PATCH", "/api/admin/users/:id", async ({ req, params, s }) => {
  const admin = requireAdmin(s);
  const uid = id(params[0]);
  const patch = updateMemberSchema.parse(await req.json());
  if (admin.id === uid && (patch.disabled === true || patch.role === "member")) {
    throw new AppError("invalid", "不能停用自己，也不能取消自己的管理员身份");
  }
  const u = s.data.users.find((x) => x.id === uid);
  if (!u) throw new AppError("not_found", "成员不存在");
  if (patch.role !== undefined) u.role = patch.role;
  if (patch.disabled !== undefined) u.disabled = patch.disabled;
  if (patch.name !== undefined) u.name = patch.name.trim();
  return json({ ok: true });
});

on("POST", "/api/admin/users/:id/credits", async ({ req, params, s }) => {
  requireAdmin(s);
  const body = adjustCreditsSchema.parse(await req.json());
  const u = s.data.users.find((x) => x.id === id(params[0]));
  if (!u || u.creditBalance + body.delta < 0) throw new AppError("invalid", "成员不存在，或扣减后额度会小于 0");
  u.creditBalance += body.delta;
  return json({ balance: u.creditBalance });
});

on("POST", "/api/admin/users/:id/password", ({ params, s }) => {
  const admin = requireAdmin(s);
  const uid = id(params[0]);
  if (uid === admin.id) throw new HttpError(400, "请在右上角菜单里修改自己的密码");
  if (!s.data.users.some((u) => u.id === uid)) throw new AppError("not_found", "成员不存在");
  return json({ password: L.demoPassword() });
});

// ---------------------------------------------------------------- API Token

on("GET", "/api/tokens", ({ s }) => json({ tokens: T.myTokens(s) }));
on("POST", "/api/tokens", async ({ req, s }) => json(T.createToken(s, createApiTokenSchema.parse(await req.json())), 201));
on("DELETE", "/api/tokens/:id", ({ params, s }) => {
  T.revokeToken(s, id(params[0]));
  return json({ ok: true });
});

// 模型渠道：演示站只能查看
for (const m of ["POST", "PATCH", "DELETE"]) {
  on(m, "/api/admin/channels", () => json({ error: DEMO_ONLY }, 400));
  on(m, "/api/admin/channels/*", () => json({ error: DEMO_ONLY }, 400));
}
on("GET", "/api/admin/channels/*", () => json({ error: DEMO_ONLY }, 400));

// ---------------------------------------------------------------- 入口

/** 不需要读写演示状态的请求 */
const STATELESS: { method: string; pattern: RegExp; handler: (req: Request, m: RegExpExecArray) => Promise<Response> }[] = [
  { method: "GET", pattern: /^\/api\/files\/(.+)$/, handler: (req, m) => serveFile(req, decodeURIComponent(m[1]!)) },
  { method: "GET", pattern: /^\/api\/fonts\/([^/]+)$/, handler: (_req, m) => serveFont(decodeURIComponent(m[1]!)) },
];

export async function handleApi(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  try {
    for (const r of STATELESS) {
      const m = r.method === req.method ? r.pattern.exec(path) : null;
      if (m) return await r.handler(req, m);
    }
    if (req.method === "POST" && path === "/api/__demo/reset") {
      await resetState();
      return json({ ok: true });
    }

    let allowed: string[] = [];
    for (const r of routes) {
      const m = r.pattern.exec(path);
      if (!m) continue;
      if (r.method !== req.method) {
        allowed.push(r.method);
        continue;
      }
      const params = m.slice(1).map((p) => decodeURIComponent(p));
      return await withState(async (s) => {
        advance(s);
        await E.renderPending(s);
        const res = await r.handler({ req, url, params, s });
        // 写操作之后再推进一次：比如刚提交的任务立即开始「运行」
        if (req.method !== "GET") advance(s);
        // 刚完成的编辑任务：返回之前把图画好，页面看到完成时图已经在了
        await E.renderPending(s);
        return res;
      });
    }
    allowed = [...new Set(allowed)];
    if (allowed.length) return json({ error: "不支持的请求方法" }, 405);
    return json({ error: "接口不存在" }, 404);
  } catch (err) {
    return handleError(err);
  }
}
