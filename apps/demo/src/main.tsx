import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { PageError } from "./page-error";
import "./index.css";

const root = createRoot(document.getElementById("root")!, {
  // 页面数据加载失败（比如打开了已删除的批次）由页面自己显示提示，不算程序错误
  onCaughtError: (err) => {
    if (!(err instanceof PageError)) console.error(err);
  },
});

/**
 * 接口由 Service Worker 在浏览器里模拟（src/sw），页面要等它接管之后才能请求数据。
 * 强制刷新（Shift + 刷新）时浏览器会绕过 Service Worker，这时请它重新接管页面。
 */
async function boot() {
  if (!("serviceWorker" in navigator)) {
    root.render(<Unsupported />);
    return;
  }
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  if (!navigator.serviceWorker.controller) {
    const claimed = new Promise((resolve) => navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true }));
    const ready = await navigator.serviceWorker.ready;
    ready.active?.postMessage("claim");
    await claimed;
  }
  void reg.update().catch(() => {});
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

function Unsupported() {
  return (
    <main className="grid min-h-dvh place-items-center px-6 text-center text-[13px] text-fg-2">
      当前浏览器不支持 Service Worker（或处于无痕模式），演示站无法运行。请换用最新版的 Chrome、Edge、Safari 或 Firefox。
    </main>
  );
}

void boot();
