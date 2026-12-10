/**
 * 部署后的冒烟测试：登录 → 建 API Token → 通过开放接口生成一张 Mock 图 → 下载 → 调一次远程 MCP。
 * 需要 Worker 在跑，并且 Mock 演示模型可用（MOCK_PROVIDER=on，或者还没有配置真实模型）。
 *   node scripts/smoke.mjs <地址> <管理员邮箱> <密码> [--cutout]
 * 例：node scripts/smoke.mjs http://localhost:3000 admin@feiai.local 'xxxx'
 * 会留下一个名为 smoke 的 Token（最后自动吊销）和一张 Mock 图（消耗 8 点额度）。
 * --cutout：再用生成的图建一个商品，等 Worker 自动抠图完成（第一次会下载抠图模型）。
 */
const args = process.argv.slice(2);
const withCutout = args.includes("--cutout");
const [base = "http://localhost:3000", email = "admin@feiai.local", password = process.env.ADMIN_PASSWORD] = args.filter((a) => !a.startsWith("--"));
if (!password) {
  console.error("用法：node scripts/smoke.mjs <地址> <邮箱> <密码> [--cutout]");
  process.exit(2);
}
const origin = new URL(base).origin;

function step(name) {
  process.stdout.write(`· ${name} … `);
}
function ok(detail = "") {
  console.log(`通过${detail ? `（${detail}）` : ""}`);
}
async function call(path, init = {}, expect = 200) {
  const res = await fetch(`${origin}${path}`, init);
  if (res.status !== expect) throw new Error(`${init.method ?? "GET"} ${path} 返回 ${res.status}：${(await res.text()).slice(0, 300)}`);
  return res;
}

try {
  step("健康检查");
  const health = await (await call("/api/health")).json();
  ok(`版本 ${health.version}`);

  step("登录");
  const login = await call("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email, password }),
  });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  ok();

  step("新建 API Token");
  const session = { cookie, origin, "content-type": "application/json" };
  const { token, row } = await (await call("/api/tokens", { method: "POST", headers: session, body: JSON.stringify({ name: "smoke", expiresInDays: 30 }) }, 201)).json();
  const auth = { authorization: `Bearer ${token}` };
  ok(row.prefix);

  try {
    step("GET /api/v1/me");
    const { user } = await (await call("/api/v1/me", { headers: auth })).json();
    ok(`${user.email}，额度 ${user.credits}`);

    step("选模型");
    const { models } = await (await call("/api/v1/models?tool=free", { headers: auth })).json();
    const model = models.find((m) => m.providerId === "mock") ?? models[0];
    if (!model) throw new Error("没有可用的模型（Mock 被关闭了？设置 MOCK_PROVIDER=on）");
    ok(`${model.providerId}/${model.modelId}`);

    step("创建任务并等待完成");
    const created = await call(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ tool: "free", providerId: model.providerId, modelId: model.modelId, userPrompt: "冒烟测试", aspectRatio: "1:1", count: 1 }),
      },
      201,
    );
    let { task } = await created.json();
    const deadline = Date.now() + 120_000;
    while (task.status === "queued" || task.status === "running") {
      if (Date.now() > deadline) throw new Error(`任务 ${task.id} 两分钟还没完成，Worker 在跑吗？`);
      ({ task } = await (await call(`/api/v1/tasks/${task.id}?wait=20`, { headers: auth })).json());
    }
    if (task.status !== "succeeded") throw new Error(`任务失败：${task.error ?? task.status}`);
    ok(`${task.results.length} 张`);

    step("下载结果");
    const file = await fetch(task.results[0].url, { headers: auth });
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (file.status !== 200 || bytes.length < 100) throw new Error(`下载 ${task.results[0].url} 返回 ${file.status}，${bytes.length} 字节`);
    ok(`${file.headers.get("content-type")}，${bytes.length} 字节`);

    step("远程 MCP tools/list");
    const mcp = await call("/api/mcp", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    const { result } = await mcp.json();
    if (!result?.tools?.length) throw new Error("MCP 没有返回工具");
    ok(`${result.tools.length} 个工具`);

    if (withCutout) {
      step("新建商品并自动抠图");
      const form = new FormData();
      const sku = `SMOKE-${Date.now()}`;
      form.set("sku", sku);
      form.set("name", "冒烟测试商品");
      form.set("image", new Blob([bytes], { type: file.headers.get("content-type") ?? "image/jpeg" }), "smoke.jpg");
      const { product } = await (await call("/api/products", { method: "POST", headers: { cookie, origin }, body: form }, 201)).json();
      if (product.cutoutStatus === "none") throw new Error("商品没有排队抠图（网页的 CUTOUT_MODEL 是 off？）");
      let p = product;
      const until = Date.now() + 300_000;
      while (p.cutoutStatus === "pending" || p.cutoutStatus === "running") {
        if (Date.now() > until) throw new Error(`抠图五分钟还没完成（状态 ${p.cutoutStatus}），看看 Worker 日志`);
        await new Promise((r) => setTimeout(r, 2000));
        const { products } = await (await call(`/api/products?q=${sku}`, { headers: { cookie } })).json();
        p = products.find((x) => x.id === product.id) ?? p;
      }
      if (p.cutoutStatus !== "done") throw new Error(`抠图失败：${p.cutoutError ?? p.cutoutStatus}`);
      const cut = await fetch(`${origin}${p.cutoutUrl}`, { headers: { cookie } });
      if (cut.status !== 200) throw new Error(`下载透明图返回 ${cut.status}`);
      ok(cut.headers.get("content-type") ?? "");
    }
  } finally {
    await fetch(`${origin}/api/tokens/${row.id}`, { method: "DELETE", headers: session });
  }
  console.log("全部通过");
} catch (err) {
  console.log("失败");
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
