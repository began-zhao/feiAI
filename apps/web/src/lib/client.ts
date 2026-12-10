/** 浏览器端调用 API 的小工具：统一处理 JSON 和错误信息，401 时回到登录页。 */
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status: number; body?: Record<string, unknown> };

export async function api<T = unknown>(url: string, init?: { method?: string; body?: unknown }): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: init?.method ?? (init?.body === undefined ? "GET" : "POST"),
      headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    return { ok: false, error: "网络连接失败", status: 0 };
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (res.status === 401 && !url.startsWith("/api/auth/")) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (!res.ok) return { ok: false, error: json.error ?? `请求失败（${res.status}）`, status: res.status, body: json };
  return { ok: true, data: json };
}

/** multipart/form-data 请求（上传图片），返回值和 api() 一样。 */
export async function apiForm<T = unknown>(url: string, form: FormData, method = "POST"): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, { method, body: form });
  } catch {
    return { ok: false, error: "网络连接失败", status: 0 };
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (res.status === 401) window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
  if (!res.ok) return { ok: false, error: json.error ?? `请求失败（${res.status}）`, status: res.status, body: json };
  return { ok: true, data: json };
}

/** 单个文件的 FormData */
export function fileForm(name: string, file: Blob, fileName?: string): FormData {
  const f = new FormData();
  f.append(name, file, fileName);
  return f;
}
