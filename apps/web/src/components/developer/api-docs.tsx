import { TaskPlayground, type PlaygroundData } from "./task-playground";
import { Fragment, useEffect, useRef } from "react";
import { C, CodeBlock, CopyButton } from "./code";

/**
 * 把 OpenAPI 文档渲染成接口说明页（不依赖外部的 Swagger / Redoc 脚本，内网离线也能看）。
 * 只处理 packages/core/src/api/openapi.ts 里用到的写法：$ref、object、array、enum、oneOf、anyOf。
 */

type Json = Record<string, any>;
type Op = Json & { method: string; path: string };

const METHOD_CLS: Record<string, string> = {
  get: "bg-success-soft text-success-text",
  post: "bg-sky-500/12 text-sky-400 [[data-theme=light]_&]:text-sky-700",
  delete: "bg-danger-soft text-danger",
};

function deref(spec: Json, s: Json | undefined): Json {
  let cur = s ?? {};
  for (let i = 0; i < 5 && cur.$ref; i++) cur = spec.components.schemas[String(cur.$ref).split("/").pop()!] ?? {};
  return cur;
}

const refName = (s: Json | undefined) => (s?.$ref ? String(s.$ref).split("/").pop() : null);

function typeLabel(spec: Json, raw: Json): string {
  const s = deref(spec, raw);
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.enum) return s.enum.map((v: unknown) => JSON.stringify(v)).join(" | ");
  if (s.anyOf || s.oneOf) return (s.anyOf ?? s.oneOf).map((x: Json) => typeLabel(spec, x)).join(" | ");
  const t = Array.isArray(s.type) ? s.type : [s.type];
  return t
    .filter(Boolean)
    .map((x: string) => {
      if (x === "array") return `${refName(s.items) ?? typeLabel(spec, s.items ?? {})}[]`;
      if (x === "string" && s.format === "uuid") return "uuid";
      if (x === "string" && s.format === "date-time") return "时间";
      if (x === "string" && s.format === "binary") return "文件";
      if (x === "object" && s.additionalProperties) return "object（键值对）";
      return x;
    })
    .join(" | ");
}

function constraints(s: Json): string[] {
  const out: string[] = [];
  if (s.minimum !== undefined && s.maximum !== undefined) out.push(`${s.minimum}–${s.maximum}`);
  else if (s.maximum !== undefined) out.push(`最大 ${s.maximum}`);
  if (s.maxLength !== undefined) out.push(`最多 ${s.maxLength} 字`);
  if (s.minItems !== undefined || s.maxItems !== undefined) out.push(`${s.minItems ?? 0}–${s.maxItems ?? "∞"} 个`);
  if (s.default !== undefined && !(typeof s.default === "object" && Object.keys(s.default).length === 0)) out.push(`默认 ${JSON.stringify(s.default)}`);
  return out;
}

interface Row {
  name: string;
  depth: number;
  type: string;
  required: boolean;
  desc: string;
  extra: string[];
}

/** 把 schema 展开成「字段 → 类型 → 说明」的行，嵌套对象缩进显示。 */
function flatten(spec: Json, raw: Json, depth = 0, seen = new Set<string>()): Row[] {
  const s = deref(spec, raw);
  const props: Record<string, Json> = s.properties ?? {};
  const req = new Set<string>(s.required ?? []);
  const rows: Row[] = [];
  for (const [name, p] of Object.entries(props)) {
    const r = deref(spec, p);
    const ref = refName(p) ?? refName(r.items);
    rows.push({ name, depth, type: typeLabel(spec, p), required: req.has(name), desc: p.description ?? r.description ?? "", extra: constraints(r) });
    if (depth >= 2 || (ref && seen.has(ref))) continue;
    const child = r.type === "array" || (Array.isArray(r.type) && r.type.includes("array")) ? deref(spec, r.items) : r;
    if (child.properties) rows.push(...flatten(spec, child, depth + 1, ref ? new Set([...seen, ref]) : seen));
  }
  return rows;
}

function FieldTable({ rows, showRequired = true }: { rows: Row[]; showRequired?: boolean }) {
  if (rows.length === 0) return null;
  const name = (r: Row) => (
    <>
      <span className="font-mono text-[12px]">
        {r.depth > 0 && <span className="text-fg-3">└ </span>}
        {r.name}
      </span>
      {showRequired && r.required && <span className="ml-1.5 text-[11px] text-danger">必填</span>}
    </>
  );
  const desc = (r: Row) => (
    <>
      {r.desc}
      {r.extra.length > 0 && <span className={`text-fg-3 ${r.desc ? "ml-1" : ""}`}>（{r.extra.join("，")}）</span>}
    </>
  );
  return (
    <>
      {/* 手机：每个字段一张卡片，说明不用横向滑动 */}
      <ul className="divide-y divide-line rounded-xl border border-line sm:hidden">
        {rows.map((r, i) => (
          <li key={i} className="px-3 py-2.5 text-[12.5px]" style={{ paddingLeft: 12 + r.depth * 14 }}>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span>{name(r)}</span>
              <span className="font-mono text-[11px] break-all text-fg-3">{r.type}</span>
            </div>
            {(r.desc || r.extra.length > 0) && <div className="mt-1 leading-relaxed text-fg-2">{desc(r)}</div>}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto rounded-xl border border-line sm:block">
        <table className="w-full min-w-[560px] text-left text-[12.5px]">
          <thead className="bg-panel text-[11.5px] text-fg-3">
            <tr>
              <th className="w-[34%] px-3 py-2 font-medium">字段</th>
              <th className="w-[22%] px-3 py-2 font-medium">类型</th>
              <th className="px-3 py-2 font-medium">说明</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line align-top">
                <td className="px-3 py-2" style={{ paddingLeft: 12 + r.depth * 16 }}>
                  {name(r)}
                </td>
                <td className="px-3 py-2 font-mono text-[11.5px] break-words text-fg-2">{r.type}</td>
                <td className="px-3 py-2 leading-relaxed text-fg-2">{desc(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** 很小的 Markdown：段落、`- ` 列表、`代码`、**加粗**。 */
function Md({ text, className = "" }: { text: string; className?: string }) {
  const inline = (line: string) =>
    line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("`") ? <C key={i}>{part.slice(1, -1)}</C> : part.startsWith("**") ? <strong key={i} className="font-semibold text-fg">{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
    );
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length} className="list-disc space-y-1 pl-5">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("- ")) list.push(line.slice(2));
    else {
      flush();
      if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    }
  }
  flush();
  return <div className={`space-y-2 text-[13px] leading-relaxed text-fg-2 ${className}`}>{blocks}</div>;
}

function operations(spec: Json): Op[] {
  const ops: Op[] = [];
  for (const [path, item] of Object.entries<Json>(spec.paths)) {
    for (const method of ["get", "post", "delete"]) if (item[method]) ops.push({ ...item[method], method, path });
  }
  return ops;
}

function curlFor(base: string, op: Op): string {
  const path = op.path.replace(/\{(\w+)\}/g, (_, k) => `<${k}>`);
  const lines = [`curl${op.method === "get" ? "" : ` -X ${op.method.toUpperCase()}`} "${base}${path}"`, `  -H "Authorization: Bearer $FEIAI_TOKEN"`];
  const content = op.requestBody?.content ?? {};
  if (content["application/json"]) {
    const ex = content["application/json"].example;
    lines.push(`  -H "Content-Type: application/json"`);
    if (ex) lines.push(`  -d '${JSON.stringify(ex, null, 2).replace(/\n/g, "\n  ")}'`);
  } else if (content["multipart/form-data"]) {
    lines.push(`  -F "file=@product.png"`);
  }
  if (op.operationId === "getTask") lines[0] = `curl "${base}${path}?wait=30"`;
  if (op.operationId === "getFile") lines.push(`  -o result.png`);
  return lines.join(" \\\n");
}

function Operation({ spec, base, op }: { spec: Json; base: string; op: Op }) {
  const params: Json[] = op.parameters ?? [];
  const content: Json = op.requestBody?.content ?? {};
  const okEntry = Object.entries<Json>(op.responses).find(([code]) => code.startsWith("2"));
  const okJson = okEntry?.[1].content?.["application/json"];
  const errCodes = Object.keys(op.responses).filter((c) => !c.startsWith("2"));
  const bodyJson = content["application/json"];
  const bodySchema = bodyJson ? deref(spec, bodyJson.schema) : null;

  return (
    <section id={op.operationId} className="scroll-mt-44 border-t border-line pt-7 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex h-6 items-center rounded-md px-2 font-mono text-[11.5px] font-semibold uppercase ${METHOD_CLS[op.method]}`}>
          {op.method}
        </span>
        <code className="font-mono text-[13.5px] font-medium break-all">{op.path}</code>
      </div>
      <h3 className="mt-2 text-[16px] font-semibold">{op.summary}</h3>
      {op.description && <Md text={op.description} className="mt-1.5 max-w-[720px]" />}

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {params.length > 0 && (
            <div>
              <h4 className="mb-2 text-[12px] font-medium text-fg-3">{params.some((p) => p.in === "path") ? "路径和查询参数" : "查询参数"}</h4>
              <FieldTable
                rows={params.map((p) => ({
                  name: p.name,
                  depth: 0,
                  type: typeLabel(spec, p.schema ?? {}),
                  required: Boolean(p.required),
                  desc: p.description ?? "",
                  // 参数的说明里已经写了范围和默认值
                  extra: [],
                }))}
              />
            </div>
          )}
          {bodySchema && (
            <div>
              <h4 className="mb-2 text-[12px] font-medium text-fg-3">请求体（JSON）</h4>
              {bodySchema.oneOf ? (
                bodySchema.oneOf.map((v: Json, i: number) => (
                  <div key={i} className={i > 0 ? "mt-3" : ""}>
                    <div className="mb-1.5 text-[12px] text-fg-2">
                      {i === 0 ? "方式一" : "方式二"}：{refName(v) === "CreateWorkflowBatch" ? "工作流批次" : "商品 × 模板矩阵"}
                    </div>
                    <FieldTable rows={flatten(spec, v)} />
                  </div>
                ))
              ) : (
                <FieldTable rows={flatten(spec, bodySchema)} />
              )}
            </div>
          )}
          {!bodyJson && content["multipart/form-data"] && (
            <div>
              <h4 className="mb-2 text-[12px] font-medium text-fg-3">请求体（multipart/form-data）</h4>
              <FieldTable rows={flatten(spec, content["multipart/form-data"].schema)} />
            </div>
          )}
          {okJson && (
            <details className="group">
              <summary className="cursor-pointer text-[12px] font-medium text-fg-3 select-none hover:text-fg">
                返回字段（HTTP {okEntry![0]}）
                <span className="ml-1 text-fg-3 group-open:hidden">· 展开</span>
              </summary>
              <div className="mt-2">
                <FieldTable rows={flatten(spec, okJson.schema)} showRequired={false} />
              </div>
            </details>
          )}
          {errCodes.length > 0 && (
            <p className="text-[12px] text-fg-3">
              可能的错误：
              {errCodes.map((c, i) => (
                <span key={c}>
                  {i > 0 && "、"}
                  <span className="font-mono">{c}</span> {op.responses[c].description}
                </span>
              ))}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <CodeBlock label="请求示例" code={curlFor(base, op)} />
          {okJson?.example && <CodeBlock label={`返回示例（${okEntry![0]}）`} code={JSON.stringify(okJson.example, null, 2)} />}
        </div>
      </div>
    </section>
  );
}

const ERRORS: [string, number, string][] = [
  ["unauthorized", 401, "没带 Token，或 Token 无效、过期、被吊销"],
  ["forbidden", 403, "账号已停用"],
  ["not_found", 404, "不存在，或不是你的（任务、上传、批次只能看自己的）"],
  ["invalid_request", 400, "参数不对，message 会说明是哪个字段"],
  ["insufficient_credits", 402, "额度不足，任务没有创建"],
  ["conflict", 409, "和现有数据冲突"],
  ["rate_limited", 429, "请求太频繁，按 Retry-After 头等待后重试"],
  ["internal", 500, "服务器出错，稍后重试"],
];

export function ApiDocs({ spec, origin, playground }: { spec: Json; origin: string; playground?: PlaygroundData }) {
  const base: string = spec.servers?.[0]?.url ?? `${origin}/api/v1`;
  const directory = useRef<HTMLElement>(null);
  useEffect(() => {
    const links = Array.from(directory.current!.querySelectorAll("a"));
    const sections = links.map((link) => document.getElementById(link.hash.slice(1)));
    let active: HTMLAnchorElement | undefined;
    const update = () => {
      const bottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
      const index = bottom ? links.length - 1 : sections.findLastIndex((s) => s && s.getBoundingClientRect().top <= 185);
      const next = links[Math.max(0, index)];
      if (active === next) return;
      active?.removeAttribute("aria-current");
      next?.setAttribute("aria-current", "location");
      active = next;
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [spec, playground]);
  const ops = operations(spec);
  const tags: { name: string; description?: string }[] = spec.tags ?? [];

  const quick = [
    `export FEIAI_TOKEN=feiai_…   # 在「Token」里新建`,
    ``,
    `# 1. 提交一次生成（providerId、modelId 用 GET /models 查）`,
    `curl -X POST "${base}/tasks" \\`,
    `  -H "Authorization: Bearer $FEIAI_TOKEN" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{`,
    `    "tool": "free",`,
    `    "providerId": "…",`,
    `    "modelId": "…",`,
    `    "userPrompt": "白色背景上的陶瓷马克杯",`,
    `    "aspectRatio": "1:1",`,
    `    "count": 1`,
    `  }'`,
    ``,
    `# 2. 等结果（最多等 30 秒，没完成就再请求一次）`,
    `curl "${base}/tasks/<task.id>?wait=30" -H "Authorization: Bearer $FEIAI_TOKEN"`,
    ``,
    `# 3. 下载图片（results[].url）`,
    `curl -o out.png "<results[0].url>" -H "Authorization: Bearer $FEIAI_TOKEN"`,
  ].join("\n");

  return (
    <div className="flex gap-8">
      <nav ref={directory} aria-label="接口目录" className="[&_a[aria-current]]:bg-pill [&_a[aria-current]]:text-fg thin-scroll sticky top-44 hidden max-h-[calc(100dvh-190px)] w-48 shrink-0 self-start overflow-y-auto lg:block">
        {playground && <a href="#playground" className="mb-1 block rounded-lg px-2 py-1.5 text-[12.5px] font-medium text-fg-2 hover:bg-hover">生成请求预览</a>}
        <a href="#overview" className="block rounded-md px-2 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg">
          概览
        </a>
        <a href="#quickstart" className="block rounded-md px-2 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg">
          快速开始
        </a>
        {tags.map((t) => (
          <div key={t.name} className="mt-3">
            <div className="px-2 pb-1 text-[11px] font-medium tracking-wide text-fg-3">{t.name}</div>
            {ops
              .filter((o) => o.tags?.[0] === t.name)
              .map((o) => (
                <a
                  key={o.operationId}
                  href={`#${o.operationId}`}
                  className="flex items-center gap-2 rounded-md px-2 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg"
                >
                  <span
                    className={`w-9 shrink-0 font-mono text-[10px] font-semibold uppercase ${
                      o.method === "get"
                        ? "text-success-text"
                        : o.method === "delete"
                          ? "text-danger"
                          : "text-sky-400 [[data-theme=light]_&]:text-sky-700"
                    }`}
                  >
                    {o.method}
                  </span>
                  <span className="truncate">{o.summary}</span>
                </a>
              ))}
          </div>
        ))}
        <a href="#errors" className="mt-3 block rounded-md px-2 py-1 text-[12.5px] text-fg-2 hover:bg-hover hover:text-fg">
          错误码
        </a>
      </nav>

      <div className="min-w-0 flex-1">
        {playground && <TaskPlayground base={base} data={playground} />}
        <section id="overview" className="scroll-mt-44">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold">{spec.info.title}</h2>
            <span className="inline-flex h-5 items-center rounded bg-chip px-1.5 font-mono text-[11px] text-fg-2">v{spec.info.version}</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card py-1.5 pr-1.5 pl-3">
            <span className="text-[12px] text-fg-3">接口地址</span>
            <code className="min-w-0 flex-1 font-mono text-[12.5px] break-all">{base}</code>
            <CopyButton text={base} />
            <a
              href={`${origin}/api/v1/openapi.json`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-fg-2 hover:bg-hover hover:text-fg"
            >
              OpenAPI 文档
            </a>
          </div>
          <Md text={spec.info.description} className="mt-4 max-w-[760px]" />
          <p className="mt-3 text-[12.5px] text-fg-3">
            OpenAPI 文档可以导入 Apifox、Postman，或用 openapi-generator 生成各语言的客户端。
          </p>
        </section>

        <section id="quickstart" className="mt-8 scroll-mt-44">
          <h2 className="mb-3 text-[15px] font-semibold">快速开始</h2>
          <CodeBlock label="命令行" code={quick} />
        </section>

        {tags.map((t) => (
          <div key={t.name} className="mt-10">
            <h2 className="text-[15px] font-semibold">{t.name}</h2>
            {t.description && <p className="mt-1 mb-1 text-[12.5px] text-fg-3">{t.description}</p>}
            {ops
              .filter((o) => o.tags?.[0] === t.name)
              .map((o) => (
                <Operation key={o.operationId} spec={spec} base={base} op={o} />
              ))}
          </div>
        ))}

        <section id="errors" className="mt-10 scroll-mt-44 border-t border-line pt-7">
          <h2 className="text-[15px] font-semibold">错误码</h2>
          <p className="mt-1 mb-3 text-[12.5px] text-fg-3">
            出错时返回 <C>{`{ "error": { "code": "…", "message": "…" } }`}</C>。按 code 判断类型，message 是给人看的中文说明。
          </p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[480px] text-left text-[12.5px]">
              <thead className="bg-panel text-[11.5px] text-fg-3">
                <tr>
                  <th className="px-3 py-2 font-medium">code</th>
                  <th className="px-3 py-2 font-medium">HTTP</th>
                  <th className="px-3 py-2 font-medium">说明</th>
                </tr>
              </thead>
              <tbody>
                {ERRORS.map(([code, status, desc]) => (
                  <tr key={code} className="border-t border-line">
                    <td className="px-3 py-2 font-mono text-[12px]">{code}</td>
                    <td className="px-3 py-2 font-mono text-[12px] text-fg-2">{status}</td>
                    <td className="px-3 py-2 text-fg-2">{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
