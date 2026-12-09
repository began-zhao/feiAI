// 静态托管的单页应用回退：404.html 用同一份页面。
// GitHub Pages、Cloudflare Pages、Netlify 遇到不存在的路径都会返回 404.html，应用照常启动、按地址显示页面。
// 不用 _redirects 之类的重写规则：各家对「重写是否覆盖已有文件」的处理不同，容易把脚本和数据也改写成 index.html。
import { copyFileSync, rmSync } from "node:fs";

copyFileSync("dist/index.html", "dist/404.html");
// pnpm demo:dev 往 public/ 里写的 Service Worker 调试映射会被一起复制过来，生产版不需要
rmSync("dist/sw.js.map", { force: true });
console.log("dist/404.html 已生成");
