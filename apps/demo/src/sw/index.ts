/**
 * 演示站的「服务端」：Service Worker 拦截同源的 /api/* 请求，在浏览器里模拟 apps/web 的接口。
 * 其余请求（页面、脚本、预置文件）照常交给静态托管。
 */
import { handleApi } from "./api";

// 项目的 tsconfig 用 DOM 类型（这里要复用页面代码），Service Worker 的全局对象只声明用到的部分
interface ExtendableEvent extends Event {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  request: Request;
  respondWith(r: Response | Promise<Response>): void;
}
interface ExtendableMessageEvent extends ExtendableEvent {
  data: unknown;
}
interface SwScope {
  addEventListener(type: "install" | "activate", fn: (e: ExtendableEvent) => void): void;
  addEventListener(type: "fetch", fn: (e: FetchEvent) => void): void;
  addEventListener(type: "message", fn: (e: ExtendableMessageEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
}

const sw = self as unknown as SwScope;

sw.addEventListener("install", (e) => e.waitUntil(sw.skipWaiting()));
sw.addEventListener("activate", (e) => e.waitUntil(sw.clients.claim()));
// 页面第一次打开时还没有被接管，它会发 claim 过来，接管后才开始请求接口
sw.addEventListener("message", (e) => {
  if (e.data === "claim") e.waitUntil(sw.clients.claim());
});

sw.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== sw.location.origin || !url.pathname.startsWith("/api/")) return;
  e.respondWith(handleApi(e.request));
});
