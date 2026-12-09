"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { Icon } from "../icon";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

export interface MemberView {
  id: string;
  email: string;
  name: string;
  role: "admin" | "member";
  disabled: boolean;
  department: string | null;
  creditBalance: number;
  monthCredits: number;
  lastLoginAt: string | null;
}

type Modal =
  | { kind: "add" }
  | { kind: "credits"; member: MemberView }
  | { kind: "reset"; member: MemberView }
  | { kind: "secret"; title: string; email: string; password: string }
  | null;

const fmt = (n: number) => n.toLocaleString("zh-CN");

export function Members({ members, selfId }: { members: MemberView[]; selfId: string }) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function patch(m: MemberView, body: { role?: MemberView["role"]; disabled?: boolean }) {
    if (body.disabled && !confirm(`停用 ${m.name}？对方会立即退出登录，历史作品保留。`)) return;
    setBusyId(m.id);
    setRowError(null);
    const res = await api(`/api/admin/users/${m.id}`, { method: "PATCH", body });
    setBusyId(null);
    if (!res.ok) return setRowError(res.error);
    router.refresh();
  }

  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <p className="flex-1 text-[12.5px] text-fg-3">成员用邮箱登录。新建或重置密码后，初始密码只显示一次。</p>
        <button type="button" onClick={() => setModal({ kind: "add" })} className={`${btnPrimary} h-8 px-3 text-[12.5px]`}>
          <Icon name="plus" size={14} strokeWidth={2.2} />
          添加成员
        </button>
      </div>
      <ErrorNote>{rowError}</ErrorNote>

      <div className="mt-3 overflow-x-auto rounded-2xl border border-line">
        <table className="w-full min-w-[860px] text-left text-[12.5px]">
          <thead className="bg-panel text-xs text-fg-2">
            <tr>
              <th className="px-4 py-2.5 font-medium">成员</th>
              <th className="px-4 py-2.5 font-medium">角色</th>
              <th className="px-4 py-2.5 text-right font-medium">剩余额度</th>
              <th className="px-4 py-2.5 text-right font-medium">本月消耗</th>
              <th className="px-4 py-2.5 font-medium">最近登录</th>
              <th className="px-4 py-2.5 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const self = m.id === selfId;
              const busy = busyId === m.id;
              return (
                <tr key={m.id} className={`border-t border-line ${m.disabled ? "text-fg-3" : ""}`}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-selected text-[11px] text-fg">{m.name.slice(0, 1)}</span>
                      <div className="min-w-0">
                        <div className="truncate">
                          {m.name}
                          {self && <span className="text-fg-3">（你）</span>}
                          {m.disabled && (
                            <span className="ml-1.5 inline-flex h-[18px] items-center rounded bg-danger-soft px-1.5 text-[11px] text-danger">已停用</span>
                          )}
                        </div>
                        <div className="truncate text-xs text-fg-3">{m.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      aria-label={`${m.name} 的角色`}
                      value={m.role}
                      disabled={self || busy}
                      onChange={(e) => patch(m, { role: e.target.value as MemberView["role"] })}
                      className="h-7 rounded-md border border-border bg-card px-1.5 text-xs disabled:opacity-60"
                    >
                      <option value="member">成员</option>
                      <option value="admin">管理员</option>
                    </select>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{fmt(m.creditBalance)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-fg-2">{fmt(m.monthCredits)}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-fg-2">
                    {m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" }) : "从未登录"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1.5">
                      <button type="button" className={btnSmall} onClick={() => setModal({ kind: "credits", member: m })}>
                        调整额度
                      </button>
                      {!self && (
                        <>
                          <button type="button" className={btnSmall} onClick={() => setModal({ kind: "reset", member: m })}>
                            重置密码
                          </button>
                          <button type="button" className={btnSmall} disabled={busy} onClick={() => patch(m, { disabled: !m.disabled })}>
                            {m.disabled ? "启用" : "停用"}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <AddMemberDialog
        open={modal?.kind === "add"}
        onClose={() => setModal(null)}
        onCreated={(email, password) => {
          setModal({ kind: "secret", title: "成员已添加", email, password });
          router.refresh();
        }}
      />
      {modal?.kind === "credits" && (
        <CreditsDialog
          member={modal.member}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            router.refresh();
          }}
        />
      )}
      {modal?.kind === "reset" && (
        <ResetDialog
          member={modal.member}
          onClose={() => setModal(null)}
          onDone={(password) => setModal({ kind: "secret", title: "密码已重置", email: modal.member.email, password })}
        />
      )}
      {modal?.kind === "secret" && <SecretDialog {...modal} onClose={() => setModal(null)} />}
    </>
  );
}

function AddMemberDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (email: string, password: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const res = await api<{ email: string; password: string }>("/api/admin/users", {
      body: {
        email: f.get("email"),
        name: f.get("name"),
        role: f.get("role"),
        initialCredits: Number(f.get("initialCredits") || 0),
      },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onCreated(res.data.email, res.data.password);
  }

  return (
    <Dialog open={open} onClose={onClose} title="添加成员" width={440}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="姓名">
            <input name="name" required maxLength={40} className={inputCls} />
          </Field>
          <Field label="角色">
            <select name="role" defaultValue="member" className={inputCls}>
              <option value="member">成员</option>
              <option value="admin">管理员</option>
            </select>
          </Field>
        </div>
        <Field label="邮箱" hint="用于登录">
          <input name="email" type="email" required maxLength={200} className={inputCls} />
        </Field>
        <Field label="初始额度" hint="点，可以之后再调">
          <input name="initialCredits" type="number" min={0} max={1000000} step={1} defaultValue={500} className={inputCls} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "添加中…" : "添加"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function CreditsDialog({ member, onClose, onDone }: { member: MemberView; onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<"grant" | "deduct">("grant");
  const [amount, setAmount] = useState(500);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const after = member.creditBalance + (mode === "grant" ? amount : -amount);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const note = new FormData(e.currentTarget).get("note");
    setBusy(true);
    setError(null);
    const res = await api(`/api/admin/users/${member.id}/credits`, {
      body: { delta: mode === "grant" ? amount : -amount, note: note || undefined },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onDone();
  }

  const seg = (active: boolean) =>
    `h-8 flex-1 rounded-md text-[13px] transition-colors ${active ? "bg-selected text-fg" : "text-fg-2 hover:text-fg"}`;

  return (
    <Dialog open onClose={onClose} title={`调整额度 · ${member.name}`} width={400}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex gap-1 rounded-lg bg-control p-1" role="radiogroup" aria-label="调整方式">
          <button type="button" role="radio" aria-checked={mode === "grant"} className={seg(mode === "grant")} onClick={() => setMode("grant")}>
            发放
          </button>
          <button type="button" role="radio" aria-checked={mode === "deduct"} className={seg(mode === "deduct")} onClick={() => setMode("deduct")}>
            扣减
          </button>
        </div>
        <Field label="数量（点）">
          <input
            type="number"
            required
            min={1}
            max={1000000}
            step={1}
            value={amount || ""}
            onChange={(e) => setAmount(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            className={inputCls}
          />
        </Field>
        <Field label="备注" hint="选填，会写进额度流水">
          <input name="note" maxLength={100} placeholder="例如：双 11 大促追加" className={inputCls} />
        </Field>
        <p className="text-xs text-fg-3">
          当前 {fmt(member.creditBalance)} → 调整后{" "}
          <span className={after < 0 ? "text-danger" : "text-fg"}>{fmt(after)}</span> 点
        </p>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy || amount <= 0 || after < 0} className={btnPrimary}>
            {busy ? "保存中…" : "确认"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ResetDialog({ member, onClose, onDone }: { member: MemberView; onClose: () => void; onDone: (password: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reset() {
    setBusy(true);
    setError(null);
    const res = await api<{ password: string }>(`/api/admin/users/${member.id}/password`, { method: "POST" });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onDone(res.data.password);
  }

  return (
    <Dialog open onClose={onClose} title="重置密码" width={400}>
      <p className="text-[13px] leading-relaxed text-fg-2">
        为 <span className="text-fg">{member.name}</span> 生成一个新密码。对方所有设备上的登录会立即失效。
      </p>
      <ErrorNote>{error}</ErrorNote>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnSecondary}>
          取消
        </button>
        <button type="button" onClick={reset} disabled={busy} className={btnPrimary}>
          {busy ? "重置中…" : "重置"}
        </button>
      </div>
    </Dialog>
  );
}

function SecretDialog({ title, email, password, onClose }: { title: string; email: string; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `feiAI 登录\n邮箱：${email}\n密码：${password}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={title} width={420}>
      <p className="text-[13px] text-fg-2">请把登录信息转交给成员。关闭后无法再次查看密码，忘记了只能重置。</p>
      <div className="rounded-xl border border-border bg-card p-4 text-[13px]">
        <div className="flex gap-3">
          <span className="w-10 text-fg-3">邮箱</span>
          <span className="min-w-0 break-all">{email}</span>
        </div>
        <div className="mt-2 flex gap-3">
          <span className="w-10 text-fg-3">密码</span>
          <code className="font-mono text-[14px] tracking-wider text-accent-text select-all">{password}</code>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={copy} className={btnSecondary}>
          <Icon name={copied ? "check" : "copy"} size={14} />
          {copied ? "已复制" : "复制登录信息"}
        </button>
        <button type="button" onClick={onClose} className={btnPrimary}>
          完成
        </button>
      </div>
    </Dialog>
  );
}
