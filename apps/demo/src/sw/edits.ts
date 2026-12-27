/**
 * 图片编辑，对应 packages/core/src/edits.ts 和 apps/web/src/lib/edit-views.ts。
 *
 * 演示站不调用任何模型：编辑结果在浏览器里用 OffscreenCanvas 画出来（效果看得出来，但明显是示意，
 * 右下角有「演示」角标），和正式版 Mock 模型的效果一致。模拟 worker 完成编辑任务时只登记要画的图，
 * 每个请求处理完之前统一画好（renderPending），所以页面看到任务完成时图已经在了。
 */
import { centerCrop, EDIT_META, MAX_EDIT_SIDE, MIN_EDIT_SIDE, expandedSize, type EditOp } from "@feiai/core/edit-ops";
import { fileUrl } from "@feiai/core/shared";
import { AppError, buildEditSpec } from "@feiai/core/task-spec";
import type { CreateEditBody } from "@feiai/core/validation";
import type { Task } from "@feiai/db";
import type { EditHistoryView, EditImageView } from "@/lib/types";
import { readFile } from "./files";
import { HttpError } from "./http";
import { files } from "./idb";
import { DEMO_MAX_SIDE, enqueueTasks, resultsOf, type TaskWithResults } from "./sim";
import type { DemoState } from "./store";
import { taskView } from "./views";

export const MAX_MASK_BYTES = 5 * 1024 * 1024;

interface EditSource {
  key: string;
  resultId?: string;
  productId?: string;
  width: number;
  height: number;
}

async function sizeOf(key: string, known?: { width: number | null; height: number | null }): Promise<{ width: number; height: number }> {
  if (known?.width && known.height) return { width: known.width, height: known.height };
  const blob = await readFile(key);
  if (!blob) throw new AppError("not_found", "图片不存在或无权使用");
  try {
    const bmp = await createImageBitmap(blob);
    const size = { width: bmp.width, height: bmp.height };
    bmp.close();
    return size;
  } catch {
    throw new AppError("invalid", "图片文件无法识别");
  }
}

/** 找到原图并读出尺寸。作品库的结果都能编辑；上传的图只能用自己的。 */
export async function resolveEditSource(s: DemoState, source: CreateEditBody["source"], local = false): Promise<EditSource> {
  let key: string | null | undefined;
  let resultId: string | undefined;
  let productId: string | undefined;
  let known: { width: number | null; height: number | null } | undefined;
  if (source.kind === "result") {
    const r = s.data.results.find((x) => x.id === source.id);
    if (!r) throw new AppError("not_found", "图片不存在");
    if (r.type !== "image") throw new AppError("invalid", "只能编辑图片");
    key = r.storageKey;
    resultId = r.id;
    productId = s.data.tasks.find((t) => t.id === r.taskId)?.input.productId;
    known = r;
  } else if (source.kind === "upload") {
    const u = s.data.uploads.find((x) => x.id === source.id && x.userId === s.data.meId);
    key = u?.storageKey;
    known = u;
  } else {
    const p = s.data.products.find((x) => x.id === source.id);
    if (!p) throw new AppError("not_found", "商品不存在");
    key = source.image === "cutout" ? p.cutoutImageKey : p.originalImageKey;
    if (!key) throw new AppError("invalid", source.image === "cutout" ? "这个商品还没有透明图" : "这个商品还没有商品图");
    productId = p.id;
  }
  if (!key) throw new AppError("not_found", "图片不存在或无权使用");
  const size = await sizeOf(key, known);
  if (!local && Math.min(size.width, size.height) < MIN_EDIT_SIDE) throw new AppError("invalid", `图片太小了，边长至少 ${MIN_EDIT_SIDE} 像素`);
  if (Math.max(size.width, size.height) > MAX_EDIT_SIDE) throw new AppError("invalid", `图片太大了，边长不能超过 ${MAX_EDIT_SIDE} 像素`);
  return { key, resultId, productId, ...size };
}

/** 提交一次编辑。mask：消除、局部重绘时浏览器画的蒙版（白色是要改的区域）。 */
export async function createEditTask(s: DemoState, body: CreateEditBody, mask?: Blob): Promise<Task> {
  const source = await resolveEditSource(s, body.source);
  const meta = EDIT_META[body.op as EditOp];
  if (meta.mask && !mask) throw new AppError("invalid", "先在图上涂抹要修改的区域");
  const args = {
    op: body.op,
    providerId: body.providerId,
    modelId: body.modelId,
    sourceKey: source.key,
    sourceResultId: source.resultId,
    origin:
      body.source.kind === "result"
        ? undefined
        : { kind: body.source.kind, id: body.source.id, ...(body.source.kind === "product" ? { image: body.source.image ?? "original" } : {}) },
    productId: source.productId,
    expand: body.expand,
    scale: body.scale,
    userPrompt: body.prompt,
    protect: body.studio?.protect,
    count: body.count,
    width: source.width,
    height: source.height,
  };
  buildEditSpec({ ...args, maskKey: meta.mask ? "pending" : undefined }, s.data.models);
  let maskKey: string | undefined;
  if (meta.mask) {
    if (mask!.size > MAX_MASK_BYTES) throw new HttpError(400, "蒙版文件太大");
    maskKey = `edits/${s.data.meId}/${crypto.randomUUID()}.png`;
    await files.put(maskKey, { data: new Blob([mask!], { type: "image/png" }), mime: "image/png" });
  }
  const spec = buildEditSpec({ ...args, maskKey }, s.data.models);
  if (body.studio) spec.input.edit!.studio = body.studio;
  return enqueueTasks(s, [spec])[0]!;
}

/** 一张图的编辑记录：往上找到最初那张图，再往下列出所有编辑任务。 */
export function editHistory(s: DemoState, resultId: string, limit = 60): { rootResultId: string | null; versions: TaskWithResults[] } {
  const taskOf = (rid: string) => {
    const r = s.data.results.find((x) => x.id === rid);
    return r ? s.data.tasks.find((t) => t.id === r.taskId) : undefined;
  };
  let root = resultId;
  let rootTask: Task | undefined;
  for (let depth = 0; depth < 50; depth++) {
    const t = taskOf(root);
    if (!t) break;
    if (t.tool !== "edit" || !t.sourceResultId) {
      rootTask = t;
      break;
    }
    root = t.sourceResultId;
  }
  const found: Task[] = [];
  let frontier = new Set([root]);
  if (rootTask?.tool === "edit") {
    found.push(rootTask);
    frontier = new Set(s.data.results.filter((r) => r.taskId === rootTask!.id).map((r) => r.id));
  }
  while (frontier.size && found.length < limit) {
    const next = s.data.tasks.filter((t) => t.sourceResultId && frontier.has(t.sourceResultId));
    if (next.length === 0) break;
    found.push(...next);
    const ids = new Set(next.map((t) => t.id));
    frontier = new Set(s.data.results.filter((r) => ids.has(r.taskId)).map((r) => r.id));
  }
  const list = found.slice(0, limit).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const res = resultsOf(
    s,
    list.map((t) => t.id),
  );
  return { rootResultId: rootTask?.tool === "edit" ? null : root, versions: list.map((t) => ({ ...t, results: res.get(t.id) ?? [] })) };
}

/** 编辑页的原图（地址、尺寸、说明）。没有权限或不存在时返回 null。 */
export async function loadEditSource(s: DemoState, source: CreateEditBody["source"]): Promise<EditImageView | null> {
  try {
    const src = await resolveEditSource(s, source,true);
    let label = "上传的图片";
    if (source.kind === "product") {
      const p = s.data.products.find((x) => x.id === source.id);
      label = `${p?.sku ?? "商品"} · ${source.image === "cutout" ? "透明图" : "商品图"}`;
    } else if (source.kind === "result") label = "作品库图片";
    return { kind: source.kind, id: source.id, image: source.image, url: fileUrl(src.key)!, width: src.width, height: src.height, label };
  } catch (err) {
    if (err instanceof AppError) return null;
    throw err;
  }
}

export function loadEditHistory(s: DemoState, resultId: string): EditHistoryView {
  const h = editHistory(s, resultId);
  const versions = h.versions.map(taskView);
  let root: EditImageView | null = null;
  if (h.rootResultId) {
    const r = s.data.results.find((x) => x.id === h.rootResultId);
    if (r?.storageKey) root = { kind: "result", id: r.id, url: fileUrl(r.storageKey)!, width: r.width ?? 0, height: r.height ?? 0, label: "原图",picked:r.picked };
  } else if (h.versions[0]) {
    const t = h.versions[0];
    const key = t.input.referenceImageKeys?.[0];
    const o = t.input.edit?.origin;
    if (key && o && (o.kind!=="upload"||t.userId===s.data.meId))
      root = {
        kind: o.kind,
        id: o.id,
        image: o.image,
        url: fileUrl(key)!,
        width: t.input.edit?.width ?? 0,
        height: t.input.edit?.height ?? 0,
        label: o.kind === "product" ? (o.image === "cutout" ? "商品透明图" : "商品图") : "上传的图片",
      };
  }
  return { root, versions };
}

// ---------------------------------------------------------------- 模拟出图

/** 把登记的图画出来存进 IndexedDB，写上实际尺寸。原图没了就让结果指向原图（不会出现坏图）。 */
export async function renderPending(s: DemoState): Promise<void> {
  const queue = s.renders ?? [];
  if (queue.length === 0) return;
  s.renders = [];
  const byTask = new Map(s.data.tasks.map((t) => [t.id, t]));
  for (const job of queue) {
    const r = s.data.results.find((x) => x.id === job.resultId);
    const t = byTask.get(job.taskId);
    if (!r || !t) continue;
    try {
      const out = await renderEdit(t, job.index);
      await files.put(r.storageKey!, { data: out.blob, mime: out.blob.type });
      r.width = out.width;
      r.height = out.height;
      r.mime = out.blob.type;
    } catch (err) {
      console.warn("[demo] 编辑结果渲染失败", err);
      const key = t.input.referenceImageKeys?.[0];
      if (key) r.storageKey = key;
    }
  }
}

const TINTS = ["#E8B04B", "#5FA8D3", "#9BC17A", "#D97B66"];

type Ctx2D = OffscreenCanvasRenderingContext2D;

function canvas(w: number, h: number): [OffscreenCanvas, Ctx2D] {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持 OffscreenCanvas");
  return [c, ctx];
}

/** 大半径模糊：缩得很小再放大（不依赖 ctx.filter，Safari 也能用）。 */
function blurred(src: CanvasImageSource, w: number, h: number, radius: number): OffscreenCanvas {
  const k = Math.max(1, Math.round(radius));
  const [small, sctx] = canvas(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)));
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(src, 0, 0, small.width, small.height);
  const [big, bctx] = canvas(w, h);
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(small, 0, 0, w, h);
  return big;
}

/** 蒙版（白色是要改的区域，任意尺寸）→ 只在蒙版里保留 layer 的内容。 */
async function clipToMask(layer: OffscreenCanvas, maskKey: string) {
  const blob = await readFile(maskKey);
  if (!blob) throw new Error("蒙版已被删除");
  const bmp = await createImageBitmap(blob);
  const [m, mctx] = canvas(layer.width, layer.height);
  mctx.drawImage(bmp, 0, 0, m.width, m.height);
  bmp.close();
  const img = mctx.getImageData(0, 0, m.width, m.height);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i + 3] = img.data[i]!;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
  }
  mctx.putImageData(img, 0, 0);
  const ctx = layer.getContext("2d")!;
  ctx.globalCompositeOperation = "destination-in";
  ctx.drawImage(m, 0, 0);
  ctx.globalCompositeOperation = "source-over";
}

async function renderEdit(t: Task, index: number): Promise<{ blob: Blob; width: number; height: number }> {
  const edit = t.input.edit;
  const key = t.input.referenceImageKeys?.[0];
  if (!edit || !key) throw new Error("缺少编辑参数");
  const blob = await readFile(key);
  if (!blob) throw new Error("原图已被删除");
  const src = await createImageBitmap(blob);
  const sw = src.width;
  const sh = src.height;
  const tint = TINTS[index % TINTS.length]!;
  let out: OffscreenCanvas;

  if(edit.op==="cutout"){
    const [c,ctx]=canvas(sw,sh);
    ctx.drawImage(src,0,0);
    const image=ctx.getImageData(0,0,sw,sh);
    const p=image.data;
    const visit=(i:number)=>{
      if(i<0||i>=p.length||!p[i+3]||Math.hypot(p[i]!-p[0]!,p[i+1]!-p[1]!,p[i+2]!-p[2]!)>46)return;
      p[i+3]=0;queue.push(i);
    };
    const queue:number[]=[];
    for(let x=0;x<sw;x++){visit(x*4);visit(((sh-1)*sw+x)*4)}
    for(let y=0;y<sh;y++){visit(y*sw*4);visit(((y+1)*sw-1)*4)}
    while(queue.length){
      const i=queue.pop()!;
      visit(i-4*sw);visit(i+4*sw);
      if(i%(4*sw)>0)visit(i-4);
      if(i%(4*sw)<4*sw-4)visit(i+4);
    }
    ctx.putImageData(image,0,0);out=c;
  } else if (edit.op === "outpaint" && edit.expand) {
    const e = expandedSize(sw, sh, edit.expand);
    const k = Math.min(1, DEMO_MAX_SIDE / Math.max(e.width, e.height));
    const [c, ctx] = canvas(Math.round(e.width * k), Math.round(e.height * k));
    // 补出的区域：拉伸铺满再模糊，看起来像画面延伸出去
    ctx.drawImage(blurred(src, c.width, c.height, Math.max(c.width, c.height) / 24), 0, 0);
    ctx.drawImage(src, e.left * k, e.top * k, sw * k, sh * k);
    out = c;
  } else if (edit.op === "upscale") {
    const scale = edit.scale ?? 2;
    const k = Math.min(scale, DEMO_MAX_SIDE / Math.max(sw, sh));
    const [c, ctx] = canvas(Math.round(sw * k), Math.round(sh * k));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, c.width, c.height);
    out = c;
  } else {
    const [c, ctx] = canvas(sw, sh);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, sw, sh);
    ctx.drawImage(src, 0, 0);
    if ((edit.op === "erase" || edit.op === "inpaint") && edit.maskKey) {
      const patch = blurred(src, sw, sh, Math.max(12, Math.max(sw, sh) / 25));
      if (edit.op === "inpaint") {
        const pctx = patch.getContext("2d")!;
        pctx.globalAlpha = 0.65;
        pctx.fillStyle = tint;
        pctx.fillRect(0, 0, sw, sh);
        pctx.globalAlpha = 1;
      }
      await clipToMask(patch, edit.maskKey);
      ctx.drawImage(patch, 0, 0);
    } else if (edit.op === "instruct" || edit.op === "remove_text") {
      ctx.globalAlpha = edit.op === "instruct" ? 0.25 : 0.1;
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, sw, sh);
      ctx.globalAlpha = 1;
    }
    out = c;
  }
  src.close();
  if(edit.studio?.tool==="light"){
    const {ratio,soft,strength,direction}=edit.studio;
    const angle=Number(direction??0)*Math.PI/180;
    const x=Math.cos(angle)*out.width/2,y=Math.sin(angle)*out.height/2;
    const light=out.getContext("2d")!;
    const g=light.createLinearGradient(out.width/2+x,out.height/2+y,out.width/2-x,out.height/2-y);
    g.addColorStop(0,"white");g.addColorStop(1,"black");
    light.globalCompositeOperation="soft-light";light.globalAlpha=Number(strength??60)/100*(1-Number(soft??0)/200);
    light.fillStyle=g;light.fillRect(0,0,out.width,out.height);light.globalAlpha=1;light.globalCompositeOperation="source-over";
    if(typeof ratio==="string"&&ratio!=="原图"){
      const r=centerCrop(out.width,out.height,ratio);
      const [cropped,context]=canvas(r.width,r.height);
      context.drawImage(out,-r.left,-r.top);out=cropped;
    }
  }

  // 右下角角标
  const meta = EDIT_META[edit.op];
  const label = `演示 · ${edit.studio?.tool==="light"?"智能打光":meta.label}${meta.multi && t.input.count > 1 ? ` ${index + 1}/${t.input.count}` : ""}`;
  const ctx = out.getContext("2d")!;
  const fs = Math.max(14, Math.round(Math.min(out.width, out.height) / 36));
  ctx.font = `600 ${fs}px Inter, "Noto Sans SC", "PingFang SC", sans-serif`;
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = "rgba(0,0,0,.55)";
  ctx.beginPath();
  ctx.roundRect(out.width - tw - fs * 1.6, out.height - fs * 2.4, tw + fs, fs * 1.7, fs * 0.4);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(label, out.width - tw - fs * 1.1, out.height - fs * 1.55);

  return { blob: await out.convertToBlob({ type: edit.op==="cutout"?"image/png":"image/jpeg", quality: 0.9 }), width: out.width, height: out.height };
}
