"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import type { AdminApiTokenView, ApiTokenView } from "@/lib/types";
import { Icon } from "../icon";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";
import { CodeBlock, CopyButton } from "./code";

const fmt = (n: number) => n.toLocaleString("zh-CN");
const date = (s: string | null) => (s ? new Date(s).toLocaleDateString("zh-CN") : null);
const dateTime = (s: string) => new Date(s).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" });

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前，再久显示日期。 */
function ago(s: string | null): string {
  if (!s) return "从未使用";
  const m = Math.floor((Date.now() - new Date(s).getTime()) / 60_000);
  if (m < 1) return "刚刚";
  if (m < 60) return `${m} 分钟前`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} 小时前`;
  if (m < 30 * 24 * 60) return `${Math.floor(m / 1440)} 天前`;
  return date(s)!;
}

const STATUS: Record<ApiTokenView["status"], { label: string; cls: string }> = {
  active: { label: "有效", cls: "bg-success-soft text-success-text" },
  expired: { label: "已过期", cls: "bg-chip text-fg-3" },
  revoked: { label: "已吊销", cls: "bg-danger-soft text-danger" },
};

export function TokenStatus({ status }: { status: ApiTokenView["status"] }) {
  const s = STATUS[status];
  return <span className={`inline-flex h-5 items-center rounded px-1.5 text-[11px] whitespace-nowrap ${s.cls}`}>{s.label}</span>;
}

function useRevoke() {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function revoke(t: { id: string; name: string }, who?: string) {
    if (!confirm(`吊销${who ? ` ${who} 的` : ""} Token「${t.name}」？吊销后立即失效，用它的脚本和 AI 助手会无法调用，已经提交的任务照常执行。`)) return;
    setBusyId(t.id);
    setError(null);
    const res = await api(`/api/tokens/${t.id}`, { method: "DELETE" });
    setBusyId(null);
    if (!res.ok) return setError(res.error);
    router.refresh();
  }
  return { busyId, error, revoke };
}

/** 自己的 Token：新建、查看用量、吊销。 */
export function TokenList({ tokens, origin }: { tokens: ApiTokenView[]; origin: string }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<{ token: string; name: string } | null>(null);
  const { busyId, error, revoke } = useRevoke();
  const active = tokens.filter((t) => t.status === "active").length;

  return (
    <section aria-labelledby="tokens-title">
      <div className="mb-3 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="tokens-title" className="text-[15px] font-semibold">
            我的 Token
          </h2>
          <p className="mt-1 max-w-[640px] text-[12.5px] leading-relaxed text-fg-3">
            Token 等同于你的账号：用它提交的任务记在你名下、扣你的额度。只在创建时显示一次，请妥善保存，不要发给别人或提交到代码仓库。
          </p>
        </div>
        <button type="button" onClick={() => setCreating(true)} className={`${btnPrimary} h-8 px-3 text-[12.5px]`}>
          <Icon name="plus" size={14} strokeWidth={2.2} />
          新建 Token
        </button>
      </div>
      <ErrorNote>{error}</ErrorNote>

      {tokens.length === 0 ? (
        <div className="mt-3 rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <div className="mx-auto grid size-10 place-items-center rounded-xl bg-chip text-fg-2">
            <Icon name="key" size={18} />
          </div>
          <p className="mt-3 text-[13px]">还没有 Token</p>
          <p className="mt-1 text-[12.5px] text-fg-3">新建一个，就能在脚本、自动化工具或 AI 助手里调用 feiAI。</p>
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[720px] text-left text-[12.5px]">
            <thead className="bg-panel text-xs text-fg-2">
              <tr>
                <th className="px-4 py-2.5 font-medium">名称</th>
                <th className="px-4 py-2.5 font-medium">状态</th>
                <th className="px-4 py-2.5 font-medium">最近使用</th>
                <th className="px-4 py-2.5 font-medium">有效期至</th>
                <th className="px-4 py-2.5 text-right font-medium">调用</th>
                <th className="px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} className={`border-t border-line ${t.status === "active" ? "" : "text-fg-3"}`}>
                  <td className="px-4 py-3">
                    <div className="truncate font-medium">{t.name}</div>
                    <div className="mt-0.5 font-mono text-[11.5px] text-fg-3">{t.prefix}…</div>
                  </td>
                  <td className="px-4 py-3">
                    <TokenStatus status={t.status} />
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-fg-2" title={t.lastUsedAt ? dateTime(t.lastUsedAt) : undefined} suppressHydrationWarning>
                    {ago(t.lastUsedAt)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-fg-2">
                    {t.status === "revoked" ? `${date(t.revokedAt)} 吊销` : (date(t.expiresAt) ?? "永不过期")}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums text-fg-2">
                    {fmt(t.tasks)} 个任务 · {fmt(t.credits)} 点
                  </td>
                  <td className="px-4 py-3 text-right">
                    {t.status === "active" && (
                      <button type="button" className={btnSmall} disabled={busyId === t.id} onClick={() => revoke(t)}>
                        吊销
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-fg-3">有效 {active} 个，最多同时 10 个。账号停用后全部 Token 立即失效。</p>

      <CreateTokenDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(token, name) => {
          setCreating(false);
          setSecret({ token, name });
          router.refresh();
        }}
      />
      {secret && <TokenSecretDialog {...secret} origin={origin} onClose={() => setSecret(null)} />}
    </section>
  );
}

const EXPIRY = [
  { value: "30", label: "30 天" },
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不过期" },
];

function CreateTokenDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (token: string, name: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "");
    const exp = String(f.get("expires"));
    setBusy(true);
    setError(null);
    const res = await api<{ token: string }>("/api/tokens", { body: { name, expiresInDays: exp === "never" ? null : Number(exp) } });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onCreated(res.data.token, name.trim());
  }

  return (
    <Dialog
      open={open}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title="新建 Token"
      width={420}
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="名称" hint="写上用在哪里，方便以后辨认，如「Claude Desktop」「商品同步脚本」">
          <input name="name" required maxLength={40} autoFocus autoComplete="off" className={inputCls} placeholder="Claude Desktop" />
        </Field>
        <Field label="有效期">
          <select name="expires" defaultValue="90" className={inputCls}>
            {EXPIRY.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "创建中…" : "创建"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function TokenSecretDialog({ token, name, origin, onClose }: { token: string; name: string; origin: string; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title={`Token「${name}」已创建`} width={560}>
      <p className="text-[13px] text-fg-2">请现在复制保存。关闭后无法再次查看，丢了只能吊销后重新建一个。</p>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-card py-2 pr-2 pl-3">
        <code className="min-w-0 flex-1 font-mono text-[13px] break-all text-accent-text select-all">{token}</code>
        <CopyButton text={token} />
      </div>
      <CodeBlock label="试一下：查询账号和额度" code={`curl ${origin}/api/v1/me \\\n  -H "Authorization: Bearer ${token}"`} />
      <div className="flex justify-end">
        <button type="button" onClick={onClose} className={btnPrimary}>
          我已保存
        </button>
      </div>
    </Dialog>
  );
}

/** 管理后台：所有人的 Token，可以吊销。 */
export function AdminTokenList({ tokens }: { tokens: AdminApiTokenView[] }) {
  const { busyId, error, revoke } = useRevoke();
  const active = tokens.filter((t) => t.status === "active");
  const credits = tokens.reduce((n, t) => n + t.credits, 0);

  return (
    <>
      <p className="mb-3 text-[12.5px] text-fg-3">
        成员在「账号菜单 → API 与 MCP」里创建 Token，用于脚本和 AI 助手。用 Token 提交的任务扣 Token 主人的额度。共 {active.length} 个有效 Token，累计消耗{" "}
        {fmt(credits)} 点。
      </p>
      <ErrorNote>{error}</ErrorNote>
      {tokens.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-[12.5px] text-fg-3">还没有人创建 Token</div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[860px] text-left text-[12.5px]">
            <thead className="bg-panel text-xs text-fg-2">
              <tr>
                <th className="px-4 py-2.5 font-medium">成员</th>
                <th className="px-4 py-2.5 font-medium">Token</th>
                <th className="px-4 py-2.5 font-medium">状态</th>
                <th className="px-4 py-2.5 font-medium">创建</th>
                <th className="px-4 py-2.5 font-medium">最近使用</th>
                <th className="px-4 py-2.5 text-right font-medium">调用</th>
                <th className="px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} className={`border-t border-line ${t.status === "active" ? "" : "text-fg-3"}`}>
                  <td className="px-4 py-3">
                    <div className="truncate">
                      {t.owner.name}
                      {t.owner.disabled && (
                        <span className="ml-1.5 inline-flex h-[18px] items-center rounded bg-danger-soft px-1.5 text-[11px] text-danger">已停用</span>
                      )}
                    </div>
                    <div className="truncate text-xs text-fg-3">{t.owner.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="truncate">{t.name}</div>
                    <div className="mt-0.5 font-mono text-[11.5px] text-fg-3">{t.prefix}…</div>
                  </td>
                  <td className="px-4 py-3">
                    <TokenStatus status={t.status} />
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-fg-2">{date(t.createdAt)}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-fg-2" suppressHydrationWarning>
                    {ago(t.lastUsedAt)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums text-fg-2">
                    {fmt(t.tasks)} 个任务 · {fmt(t.credits)} 点
                  </td>
                  <td className="px-4 py-3 text-right">
                    {t.status === "active" && (
                      <button type="button" className={btnSmall} disabled={busyId === t.id} onClick={() => revoke(t, t.owner.name)}>
                        吊销
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
