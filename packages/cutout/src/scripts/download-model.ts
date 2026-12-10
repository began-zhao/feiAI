/**
 * 提前下载抠图模型（部署时用，避免第一次抠图时等下载）：pnpm --filter @feiai/cutout model:download
 */
import { loadRootEnv } from "@feiai/db";
import { ensureModel } from "../download";
import { CUTOUT_MODELS, configuredModel } from "../models";

loadRootEnv();
const id = process.argv[2] ?? configuredModel();
const model = CUTOUT_MODELS[id];
if (!model) {
  console.log(id === "off" || id === "mock" ? `CUTOUT_MODEL=${id}，不需要下载模型` : `不认识的模型 ${id}，可选：${Object.keys(CUTOUT_MODELS).join("、")}`);
  process.exit(id === "off" || id === "mock" ? 0 : 1);
}
console.log(`模型文件：${await ensureModel(model, console.log)}`);
