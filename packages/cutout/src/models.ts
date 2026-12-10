/**
 * 可用的抠图模型（都是允许商用的开源许可证，模型文件第一次用到时下载）。
 * 选择：环境变量 CUTOUT_MODEL（默认 u2net），off 关闭自动抠图，mock 只给测试用。
 */
export interface CutoutModel {
  id: string;
  label: string;
  license: string;
  /** 默认下载地址 */
  url: string;
  sha256: string;
  bytes: number;
  /** 模型输入的边长（正方形） */
  size: number;
  /** max：先除以图里的最大像素值（rembg 对 U²-Net 的做法）；unit：除以 255 */
  scale: "max" | "unit";
  /** 用哪个输出，以及输出是否已经过 sigmoid */
  output: "first" | "last";
  activation: "minmax" | "sigmoid";
  /** 文档里给部署的人看的内存参考：worker 载入模型并推理时多占的内存 */
  memory: string;
}

const REMBG = "https://github.com/danielgatis/rembg/releases/download/v0.0.0";

export const CUTOUT_MODELS: Record<string, CutoutModel> = {
  u2net: {
    id: "u2net",
    label: "U²-Net",
    license: "Apache-2.0",
    url: `${REMBG}/u2net.onnx`,
    sha256: "8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491",
    bytes: 175_997_641,
    size: 320,
    scale: "max",
    output: "first",
    activation: "minmax",
    memory: "实测约 0.45GB",
  },
  u2netp: {
    id: "u2netp",
    label: "U²-Net（轻量）",
    license: "Apache-2.0",
    url: `${REMBG}/u2netp.onnx`,
    sha256: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8",
    bytes: 4_574_861,
    size: 320,
    scale: "max",
    output: "first",
    activation: "minmax",
    memory: "实测约 0.1GB",
  },
  "birefnet-lite": {
    id: "birefnet-lite",
    label: "BiRefNet lite",
    license: "MIT",
    url: "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx",
    sha256: "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
    bytes: 224_005_088,
    size: 1024,
    scale: "unit",
    output: "last",
    activation: "sigmoid",
    memory: "估计 5–7GB（未实测）",
  },
};

export const DEFAULT_CUTOUT_MODEL = "u2net";

/** 当前配置的模型 id：off / mock / 上面的某个 id。不认识的值报错，避免拼错了悄悄用默认模型。 */
export function configuredModel(): string {
  const id = (process.env.CUTOUT_MODEL ?? "").trim().toLowerCase() || DEFAULT_CUTOUT_MODEL;
  if (id === "off" || id === "mock" || CUTOUT_MODELS[id]) return id;
  throw new Error(`CUTOUT_MODEL=${id} 不认识，可选：${Object.keys(CUTOUT_MODELS).join("、")}、off`);
}

/** 下载地址：CUTOUT_MODEL_URL 优先；HF_ENDPOINT（比如 https://hf-mirror.com）替换 Hugging Face 的域名。 */
export function modelUrl(model: CutoutModel): string {
  const custom = process.env.CUTOUT_MODEL_URL?.trim();
  if (custom) return custom;
  const hf = process.env.HF_ENDPOINT?.trim().replace(/\/+$/, "");
  return hf ? model.url.replace("https://huggingface.co", hf) : model.url;
}
