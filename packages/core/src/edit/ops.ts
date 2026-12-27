/**
 * 图片编辑的操作定义：纯函数，浏览器（编辑器、画布节点、演示站）和服务端共用。
 *
 * 哪个模型能做哪些操作由协议决定（editOpsFor），管理员只需要给模型勾上「图片编辑」：
 * - 百炼 wanx2.1-imageedit：消除、局部重绘、扩图、高清放大、指令编辑、去文字（原生接口）
 * - 百炼 qwen-image、wan2.6 / 2.7-image：指令编辑、去文字
 * - OpenAI gpt-image：消除、局部重绘（带蒙版的 edits）、扩图（补边后当成局部重绘）、指令编辑、去文字
 * - 其余能接收参考图的出图模型（Seedream、Gemini 等）：指令编辑、去文字（用一句指令完成）
 * - 抠图：worker 本机的 U²-Net（见 @feiai/cutout），不调用外部接口、不扣额度
 */
import type { EditOp, TaskEdit } from "@feiai/db";

export type { EditOp, TaskEdit };

export const EDIT_OPS: EditOp[] = ["erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text", "cutout"];

export interface EditOpMeta {
  label: string;
  hint: string;
  /** 需要在图上涂抹出要改的区域 */
  mask: boolean;
  /** 需要写描述 */
  prompt: "required" | "optional" | "none";
  /** 可以一次出几张（放大、抠图的结果是确定的，只出一张） */
  multi: boolean;
  /** 能放进画布 / 工作流（不需要蒙版的操作） */
  canvas: boolean;
}

export const EDIT_META: Record<EditOp, EditOpMeta> = {
  erase: { label: "消除", hint: "涂抹不要的东西（杂物、人、瑕疵），用周围的背景补上", mask: true, prompt: "none", multi: true, canvas: false },
  inpaint: { label: "局部重绘", hint: "涂抹要改的区域，写上换成什么", mask: true, prompt: "required", multi: true, canvas: false },
  outpaint: { label: "扩图", hint: "向四周扩展画面，比如把方图扩成竖版海报；原图部分保持不变", mask: false, prompt: "optional", multi: true, canvas: true },
  upscale: { label: "高清放大", hint: "放大 2～4 倍并补充细节", mask: false, prompt: "none", multi: false, canvas: true },
  instruct: { label: "指令编辑", hint: "用一句话描述怎么改，比如「背景换成海边」「把杯子换成红色」", mask: false, prompt: "required", multi: true, canvas: true },
  remove_text: { label: "去文字", hint: "去掉图上的文字、水印和 Logo", mask: false, prompt: "none", multi: true, canvas: true },
  cutout: { label: "抠图", hint: "去掉背景，得到透明底 PNG（本机处理，不消耗额度）", mask: false, prompt: "none", multi: false, canvas: true },
};

export function centerCrop(width:number,height:number,ratio:string){
  const [a,b]=ratio.split(":").map(Number);
  const w=Math.max(1,Math.min(width,Math.round(height*a!/b!)));
  const h=Math.max(1,Math.min(height,Math.round(width*b!/a!)));
  return {width:w,height:h,left:Math.floor((width-w)/2),top:Math.floor((height-h)/2)};
}

export const isMaskOp = (op: EditOp) => EDIT_META[op].mask;

/** 扩图每边最多扩出原图尺寸的 100%（百炼的上限是 2 倍）。 */
export const MAX_EXPAND = 1;
export const UPSCALE_FACTORS = [2, 3, 4] as const;
/** 放大后的长边上限 */
export const MAX_UPSCALE_SIDE = 8192;
/** 原图边长范围（太小的图编辑效果差，太大的图供应商不收） */
export const MIN_EDIT_SIDE = 64;
export const MAX_EDIT_SIDE = 8192;

export type Expand = NonNullable<TaskEdit["expand"]>;

/** 扩图预设：把原图扩成目标比例（只往缺的方向扩，两边对称）。 */
export function expandToRatio(width: number, height: number, ratio: number): Expand {
  const current = width / height;
  if (Math.abs(current - ratio) < 0.005) return { top: 0, bottom: 0, left: 0, right: 0 };
  if (ratio > current) {
    const side = Math.min(MAX_EXPAND, (height * ratio - width) / width / 2);
    return { top: 0, bottom: 0, left: round3(side), right: round3(side) };
  }
  const side = Math.min(MAX_EXPAND, (width / ratio - height) / height / 2);
  return { top: round3(side), bottom: round3(side), left: 0, right: 0 };
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** 扩图后的画布尺寸，以及原图在里面的位置。 */
export function expandedSize(width: number, height: number, e: Expand) {
  const left = Math.round(width * e.left);
  const top = Math.round(height * e.top);
  return {
    width: left + width + Math.round(width * e.right),
    height: top + height + Math.round(height * e.bottom),
    left,
    top,
  };
}

export const expandIsEmpty = (e: Expand | undefined) => !e || (e.top <= 0 && e.bottom <= 0 && e.left <= 0 && e.right <= 0);

/** 编辑结果的尺寸（用于显示和挑比例）。 */
export function editOutputSize(op: EditOp, width: number, height: number, opts: { expand?: Expand; scale?: number } = {}): { width: number; height: number } {
  if (op === "outpaint" && opts.expand) {
    const e = expandedSize(width, height, opts.expand);
    return { width: e.width, height: e.height };
  }
  if (op === "upscale") return { width: width * (opts.scale ?? 2), height: height * (opts.scale ?? 2) };
  return { width, height };
}

/** 任务的 aspectRatio 字段（导出、列表显示用）：取最接近的标准比例。 */
export function nearestRatio(width: number, height: number): "1:1" | "3:4" | "9:16" | "16:9" {
  const r = width / height;
  const options = [
    ["1:1", 1],
    ["3:4", 3 / 4],
    ["9:16", 9 / 16],
    ["16:9", 16 / 9],
  ] as const;
  let best: (typeof options)[number] = options[0];
  for (const o of options) if (Math.abs(Math.log(r / o[1])) < Math.abs(Math.log(r / best[1]))) best = o;
  return best[0];
}

/**
 * 发给模型的提示词。消除、去文字用固定的指令；局部重绘和指令编辑以用户的描述为主，
 * 加一句「其他保持不变」——指令式模型（Seedream、Gemini）不加这句容易把整张图重画。
 */
export function editPrompt(op: EditOp, userPrompt: string | undefined, protect?: string[]): string {
  const text = userPrompt?.trim() ?? "";
  switch (op) {
    case "erase":
      return "移除涂抹区域里的物体，用周围的背景自然地补全，不要添加新的物体，保持光照和纹理一致";
    case "inpaint":
      return `${text}。只修改涂抹的区域，与周围的光照、透视和风格保持一致`;
    case "outpaint":
      // 实测（百炼 wanx2.1-imageedit）：只说「补全背景和环境」时，模型会在扩出来的区域里再画几个同样的商品
      return text
        ? `向四周自然延展画面：${text}。保持原图内容、光照和透视不变，扩出的区域不要出现新的商品`
        : "沿用原图的背景向四周自然延展，扩出的区域只有背景，不要添加新的商品、物体或文字，保持原图内容、光照和透视不变";
    case "upscale":
      return "高清放大，补充细节，保持内容不变";
    case "instruct":
      return `${text}。除此之外保持画面其他内容、商品外观和构图不变`;
    case "remove_text":
      return protect?.includes("包装文字与 Logo") ? "仅清除画面背景和贴纸中的文字，保留包装上的所有文字与 Logo" : "去掉图片上所有的文字、水印和 Logo，用周围的内容自然补全，保持其他内容不变";
    case "cutout":
      return "抠图";
  }
}

/** 协议（和模型名）支持哪些编辑操作。抠图只由本机提供，不在这里。 */
export function editOpsFor(protocol: string, model: string): EditOp[] {
  switch (protocol) {
    case "mock":
      return ["erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text"];
    case "dashscope":
      if (/imageedit/i.test(model)) return ["erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text"];
      // 千问 / 万相出图模型（和 protocols/dashscope.ts 的 isImageModel 一致）
      return /^(qwen-image|wan2\.[6-9]-image)/i.test(model) ? ["instruct", "remove_text"] : [];
    case "openai-images":
      return /gpt-image/i.test(model) ? ["erase", "inpaint", "outpaint", "instruct", "remove_text"] : ["instruct", "remove_text"];
    case "openai-chat-image":
    case "ark":
      return ["instruct", "remove_text"];
    case "local":
      return ["cutout"];
    default:
      return [];
  }
}

/** 编辑任务的签名附加项（画布判断是否需要重跑）。 */
export function editSigExtra(edit: { op: EditOp; expand?: Expand; scale?: number }): string {
  if (edit.op === "outpaint" && edit.expand) {
    const e = edit.expand;
    return `outpaint:${e.top},${e.bottom},${e.left},${e.right}`;
  }
  if (edit.op === "upscale") return `upscale:${edit.scale ?? 2}`;
  return edit.op;
}
