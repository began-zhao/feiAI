/**
 * feiAI 开放接口（/api/v1）的轻量客户端。不依赖 monorepo 里的其他包，打包成单文件后只需要 Node 20+。
 * 返回结构见接口文档（/api/v1/openapi.json）。
 */

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  /** 站点根地址，如 https://feiai.example.com（不带 /api/v1） */
  baseUrl: string;
  token: string;
  /** 默认用全局 fetch；Web 端的 /api/mcp 传入进程内转发的实现 */
  fetch?: Fetch;
  userAgent?: string;
}

export class FeiaiApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "FeiaiApiError";
  }
}

export interface ApiResult {
  id: string;
  index: number;
  type: "image" | "video" | "audio" | "text";
  url: string | null;
  mime: string | null;
  width: number | null;
  height: number | null;
  posterUrl: string | null;
  durationMs: number | null;
  text: string | null;
}

export interface ApiTask {
  id: string;
  status: "blocked" | "queued" | "running" | "succeeded" | "failed" | "canceled";
  tool: string;
  provider: string;
  model: string;
  cost: number;
  count: number;
  aspectRatio: string | null;
  duration: number | null;
  prompt: string | null;
  productId: string | null;
  templateId: string | null;
  batchId: string | null;
  edit: { op: string; sourceResultId: string | null; scale: number | null; expand: Record<string, number> | null } | null;
  error: { code: string; message: string; label: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  results: ApiResult[];
}

export interface ApiModel {
  providerId: string;
  providerName: string;
  modelId: string;
  name: string;
  tools: string[];
  creditsPerImage: number;
  supportsReference: boolean;
  editOps: string[];
}

export interface ApiBatch {
  id: string;
  name: string;
  kind: "matrix" | "workflow";
  createdAt: string;
  productIds: string[];
  progress: { total: number; waiting: number; running: number; succeeded: number; failed: number; done: boolean };
  tasks: ApiTask[];
}

export const isTerminal = (t: Pick<ApiTask, "status">) => t.status === "succeeded" || t.status === "failed" || t.status === "canceled";

type Query = Record<string, string | number | boolean | undefined | null>;

export class FeiaiClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: Fetch;
  private readonly userAgent: string;

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
    this.token = opts.token;
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.userAgent = opts.userAgent ?? "feiai-mcp";
  }

  private url(path: string, query?: Query): string {
    const u = new URL(`${this.baseUrl}/api/v1${path}`);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
    return u.toString();
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.token}`, "User-Agent": this.userAgent, Accept: "application/json", ...extra };
  }

  async request<T>(method: string, path: string, opts: { query?: Query; json?: unknown; form?: FormData; signal?: AbortSignal } = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.url(path, opts.query), {
        method,
        headers: this.headers(opts.json !== undefined ? { "Content-Type": "application/json" } : {}),
        body: opts.form ?? (opts.json !== undefined ? JSON.stringify(opts.json) : undefined),
        signal: opts.signal,
      });
    } catch (err) {
      throw new FeiaiApiError(0, "network", `连不上 feiAI（${this.baseUrl}）：${(err as Error).message}`);
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // 不是 JSON（例如反向代理的错误页）
    }
    if (!res.ok) {
      const e = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new FeiaiApiError(res.status, e?.code ?? "http_error", e?.message ?? `请求失败（HTTP ${res.status}）`);
    }
    return body as T;
  }

  /** 下载文件（任务结果的 url）。只允许本站地址，避免把 token 发给别的网站。 */
  async download(url: string, signal?: AbortSignal): Promise<{ data: Uint8Array; mime: string }> {
    const abs = new URL(url, this.baseUrl);
    if (abs.origin !== new URL(this.baseUrl).origin || !abs.pathname.startsWith("/api/v1/files/")) {
      throw new FeiaiApiError(400, "invalid_request", "只能下载 feiAI 返回的文件地址（/api/v1/files/…）");
    }
    const res = await this.fetchImpl(abs.toString(), { headers: this.headers({ Accept: "*/*" }), signal });
    if (!res.ok) throw new FeiaiApiError(res.status, res.status === 404 ? "not_found" : "http_error", `下载失败（HTTP ${res.status}）`);
    return { data: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get("content-type") ?? "application/octet-stream" };
  }

  me() {
    return this.request<{ user: { id: string; name: string; email: string; role: string; credits: number } }>("GET", "/me");
  }
  models(tool?: string) {
    return this.request<{ models: ApiModel[] }>("GET", "/models", { query: { tool } });
  }
  templates(tool?: string) {
    return this.request<{ templates: { id: string; tool: string; name: string; prompt: string; coverUrl: string | null }[] }>("GET", "/templates", {
      query: { tool },
    });
  }
  products(query: { q?: string; category?: string; limit?: number; cursor?: string }) {
    return this.request<{ products: Record<string, unknown>[]; next: string | null }>("GET", "/products", { query });
  }
  workflows() {
    return this.request<{ workflows: Record<string, unknown>[] }>("GET", "/workflows");
  }
  upload(data: Uint8Array, filename: string, mime: string) {
    const form = new FormData();
    form.set("file", new Blob([data as BlobPart], { type: mime }), filename);
    return this.request<{ upload: { id: string; url: string; width: number | null; height: number | null } }>("POST", "/uploads", { form });
  }
  createTask(body: Record<string, unknown>) {
    return this.request<{ task: ApiTask }>("POST", "/tasks", { json: body });
  }
  createEdit(body: Record<string, unknown>) {
    return this.request<{ task: ApiTask }>("POST", "/edits", { json: body });
  }
  task(id: string, wait = 0, signal?: AbortSignal) {
    return this.request<{ task: ApiTask }>("GET", `/tasks/${encodeURIComponent(id)}`, { query: { wait: wait || undefined }, signal });
  }
  tasks(query: { limit?: number; status?: string; batchId?: string; before?: string }) {
    return this.request<{ tasks: ApiTask[]; next: string | null }>("GET", "/tasks", { query });
  }
  createBatch(body: Record<string, unknown>) {
    return this.request<{ batch: { id: string; name: string; kind: string } }>("POST", "/batches", { json: body });
  }
  batch(id: string) {
    return this.request<{ batch: ApiBatch }>("GET", `/batches/${encodeURIComponent(id)}`);
  }

  /** 等任务结束，最多 timeoutS 秒（用服务端长轮询，每次最多 30 秒）。超时返回最新状态。 */
  async waitTask(id: string, timeoutS: number, signal?: AbortSignal): Promise<ApiTask> {
    const deadline = Date.now() + timeoutS * 1000;
    for (;;) {
      const left = Math.ceil((deadline - Date.now()) / 1000);
      const { task } = await this.task(id, Math.max(0, Math.min(30, left)), signal);
      if (isTerminal(task) || left <= 0 || signal?.aborted) return task;
    }
  }
}
