import { mkdir, copyFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";

const require = createRequire(import.meta.url);
const directory = join(process.cwd(), "public", "ocr");
await mkdir(directory, { recursive: true });
const lib = dirname(require.resolve("tesseract.js/package.json"));
const core = dirname(createRequire(require.resolve("tesseract.js")).resolve("tesseract.js-core"));
for (const name of ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"])
  await copyFile(join(core, name), join(directory, name));
await copyFile(join(lib, "dist", "worker.min.js"), join(directory, "worker.min.js"));
for (const lang of ["eng", "chi_sim"]) {
  const data = dirname(require.resolve("@tesseract.js-data/" + lang));
  const file = lang + ".traineddata.gz";
  await copyFile(join(data, "4.0.0_best_int", file), join(directory, file));
}
