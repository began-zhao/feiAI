import { createWorker, OEM, PSM } from "tesseract.js";
import { imageOf, surface } from "./raster";

export async function readText(url: string) {
  const image = await imageOf(url);
  const scale = Math.min(2, 2048 / Math.max(image.width, image.height));
  const ctx = surface(image.width * scale, image.height * scale);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  const base = location.origin + "/ocr";
  const worker = await createWorker(["chi_sim", "eng"], OEM.LSTM_ONLY, {
    workerPath: base + "/worker.min.js",
    corePath: base,
    langPath: base,
    workerBlobURL: false,
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(ctx.canvas);
    return data.text
      .split(/\n+/)
      .map((t) => t.trim())
      .filter(Boolean);
  } finally {
    await worker.terminate();
  }
}
