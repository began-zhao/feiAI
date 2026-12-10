/**
 * 公共夹具：收集页面报错（测试结束时必须为空），以及在页面里调用模拟接口的工具函数。
 * 接口请求要从页面里发出，才会经过 Service Worker。
 */
import { deflateSync } from "node:zlib";
import { test as base, expect, type Page } from "@playwright/test";

/**
 * 在 Node 里生成一张 PNG（不依赖图片库）：纯色背景上一个色块。
 * transparent 为 true 时背景透明（用来当手动上传的透明图）。
 */
export function pngBytes(w = 64, h = 64, opts: { color?: [number, number, number]; transparent?: boolean } = {}): Buffer {
  const [r, g, b] = opts.color ?? [200, 60, 60];
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const inside = x > w / 4 && x < (w * 3) / 4 && y > h / 4 && y < (h * 3) / 4;
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw.set(inside ? [r, g, b, 255] : opts.transparent ? [0, 0, 0, 0] : [245, 242, 235, 255], o);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export interface ApiResult<T = any> {
  status: number;
  body: T;
}

export class Demo {
  readonly errors: string[] = [];
  constructor(readonly page: Page) {
    page.on("pageerror", (e) => this.errors.push(e.message));
    page.on("console", (m) => {
      // 测试会故意触发 4xx（参数错误、不存在的资源），浏览器会为它们打一条日志，不算报错；5xx 由下面的 response 监听记录
      if (m.type() === "error" && !/^Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) {
        this.errors.push(`console: ${m.text()}`);
      }
    });
    page.on("response", (r) => {
      if (r.status() >= 500) this.errors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    });
  }

  /** 打开一个应用页面，等 Service Worker 接管、页面数据加载完。 */
  async open(path: string) {
    await this.page.goto(path);
    await this.page.waitForFunction(() => !!navigator.serviceWorker?.controller);
    // 编辑器页面是全屏的，没有 <main>，所以等应用根节点渲染出内容
    await expect(this.page.locator("#root")).not.toBeEmpty();
  }

  api<T = any>(path: string, init?: { method?: string; body?: unknown; form?: Record<string, string> }): Promise<ApiResult<T>> {
    return this.page.evaluate(
      async ([path, init]) => {
        let body: BodyInit | undefined;
        const headers: Record<string, string> = {};
        if (init?.form) {
          const f = new FormData();
          for (const [k, v] of Object.entries(init.form)) f.set(k, v);
          body = f;
        } else if (init?.body !== undefined) {
          body = JSON.stringify(init.body);
          headers["Content-Type"] = "application/json";
        }
        const r = await fetch(path, { method: init?.method ?? (body ? "POST" : "GET"), body, headers });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [path, init] as const,
    );
  }

  /** 读取一个二进制响应（下载、文件）。 */
  fetchBytes(path: string, init?: { method?: string; form?: Record<string, string>; headers?: Record<string, string> }) {
    return this.page.evaluate(
      async ([path, init]) => {
        let body: FormData | undefined;
        if (init?.form) {
          body = new FormData();
          for (const [k, v] of Object.entries(init.form)) body.set(k, v);
        }
        const r = await fetch(path, { method: init?.method ?? (body ? "POST" : "GET"), body, headers: init?.headers });
        return {
          status: r.status,
          type: r.headers.get("content-type"),
          disposition: r.headers.get("content-disposition"),
          bytes: Array.from(new Uint8Array(await r.arrayBuffer())),
        };
      },
      [path, init] as const,
    );
  }

  pageData<T = any>(name: string, query = ""): Promise<T> {
    return this.api<T>(`/api/__demo/page/${name}${query}`).then((r) => r.body);
  }

  async credits(): Promise<number> {
    return (await this.pageData("me")).user.creditBalance;
  }

  /** 等任务全部结束（成功或失败）。 */
  async waitTasks(ids: string[], timeout = 45_000) {
    let tasks: any[] = [];
    await expect
      .poll(
        async () => {
          tasks = (await this.api(`/api/tasks?ids=${ids.join(",")}`)).body.tasks;
          return tasks.every((t) => t.status === "succeeded" || t.status === "failed");
        },
        { timeout, intervals: [500, 700, 1000] },
      )
      .toBe(true);
    return tasks;
  }

  /** 在页面里画一张 PNG，连同表单字段一起 POST（multipart）。 */
  postPng<T = any>(path: string, fields: Record<string, string>, fileField: string, size: [number, number] = [64, 64]): Promise<ApiResult<T>> {
    return this.page.evaluate(
      async ([path, fields, fileField, [w, h]]) => {
        const c = new OffscreenCanvas(w, h);
        const g = c.getContext("2d")!;
        g.fillStyle = "#c33";
        g.fillRect(0, 0, w, h);
        const f = new FormData();
        for (const [k, v] of Object.entries(fields)) f.set(k, v);
        f.set(fileField, new File([await c.convertToBlob({ type: "image/png" })], "a.png", { type: "image/png" }));
        const r = await fetch(path, { method: "POST", body: f });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [path, fields, fileField, size] as const,
    );
  }
}

export const test = base.extend<{ demo: Demo }>({
  demo: async ({ page }, use) => {
    const demo = new Demo(page);
    await use(demo);
    expect(demo.errors, "页面上不应该有报错").toEqual([]);
  },
});
export { expect };
