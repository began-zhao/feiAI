/**
 * 提前下载排版用的全部字体（约 25MB），适合内网或离线部署：在能联网的机器上执行后，
 * 把 FONT_DIR（默认 data/fonts）整个目录拷到服务器即可。不执行也可以，第一次用到时会自动下载。
 *   pnpm fonts:download
 */
import { allFontFiles } from "../layout";
import { fontData, fontDir } from "../layout-fonts";

console.log(`字体目录：${fontDir()}`);
let failed = 0;
for (const file of allFontFiles()) {
  try {
    const data = await fontData(file);
    console.log(`✓ ${file}  ${(data.length / 1024 / 1024).toFixed(1)}MB`);
  } catch (err) {
    failed++;
    console.error(`✗ ${(err as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
