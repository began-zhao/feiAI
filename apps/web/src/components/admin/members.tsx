"use client";

import { useConsole } from "./console-state";

import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Coins, KeyRound, Plus, Search, Shield, UserCheck, UserX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/client";
import { toast } from "../toast";
import { ConfirmDialog, Dialog, ErrorNote, Field, SlideDrawer, btnPrimary, btnSecondary, btnSmall, inputCls } from "../ui";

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

export function Members({
  members,
  selfId,
  createSignal,
  hideAddButton,
}: {
  members: MemberView[];
  selfId: string;
  createSignal?: number;
  hideAddButton?: boolean;
}) {
  const router = useRouter();
  const [modal, setModal] = useState<Modal>(null);
  const [confirmDisable, setConfirmDisable] = useState<MemberView | null>(null);
  const { query, setQuery, role: roleFilter, setRole: setRoleFilter } = useConsole();
  const [rowError, setRowError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (createSignal && createSignal > 0) {
      setModal({ kind: "add" });
    }
  }, [createSignal]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (roleFilter === "admin" && m.role !== "admin") return false;
      if (roleFilter === "disabled" && !m.disabled) return false;
      if (q && !`${m.name} ${m.email} ${m.department ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [members, query, roleFilter]);

  async function patch(m: MemberView, body: { role?: MemberView["role"]; disabled?: boolean }, msg?: string) {
    setBusyId(m.id);
    setRowError(null);
    const res = await api(`/api/admin/users/${m.id}`, { method: "PATCH", body });
    setBusyId(null);
    if (!res.ok) return setRowError(res.error);
    if (msg) toast.success(msg);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: "all" as const, label: "全部成员", count: members.length, always: true },
              { id: "admin" as const, label: "管理员", count: members.filter((m) => m.role === "admin").length, always: true },
              { id: "disabled" as const, label: "已停用", count: members.filter((m) => m.disabled).length, always: false },
            ]
          )
            .filter((item) => item.always || item.count > 0 || roleFilter === item.id)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={roleFilter === item.id}
                onClick={() => setRoleFilter(item.id)}
                className={`inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 font-medium transition-colors ${
                  roleFilter === item.id ? "bg-pill-active text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
                }`}
              >
                <span>{item.label}</span>
                <span className="text-[11px] tabular-nums text-fg-3">{item.count}</span>
              </button>
            ))}
        </div>

        <div className="flex items-center gap-2">
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 size-3.5 text-fg-3" />
            <input
              value={query}
              aria-label="搜索姓名或邮箱"
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜姓名或邮箱…"
              className="surface-input h-8 w-44 rounded-full border border-border-strong bg-pill pr-3 pl-8 text-xs text-fg outline-none placeholder:text-fg-3 sm:w-52"
            />
          </label>
          {!hideAddButton && (
            <button
              type="button"
              onClick={() => setModal({ kind: "add" })}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
            >
              <Plus className="size-3.5" strokeWidth={2.2} />
              添加成员
            </button>
          )}
        </div>
      </div>

      <ErrorNote>{rowError}</ErrorNote>

      <div className="overflow-x-auto rounded-2xl border border-border bg-panel">
        <table className="w-full min-w-[820px] text-left text-xs">
          <thead>
            <tr className="border-b border-line text-[11px] font-medium text-fg-3">
              <th className="px-5 py-3">成员</th>
              <th className="px-3 py-3">角色权限</th>
              <th className="px-3 py-3 text-right">剩余额度</th>
              <th className="px-3 py-3 text-right">本月消耗</th>
              <th className="px-3 py-3">最近登录</th>
              <th className="px-5 py-3 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((m) => {
              const self = m.id === selfId;
              const busy = busyId === m.id;
              return (
                <tr key={m.id} className={`transition-colors hover:bg-hover ${m.disabled ? "opacity-55" : ""}`}>
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-pill-active text-xs font-semibold text-fg">
                        {m.name.slice(0, 1)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-fg">
                          <span className="truncate">{m.name}</span>
                          {self && <span className="rounded-full bg-pill px-1.5 py-0.5 text-[10px] text-fg-3">当前账号</span>}
                          {m.disabled && (
                            <span className="rounded-full bg-danger-soft px-1.5 py-0.5 text-[10px] text-danger">已停用</span>
                          )}
                        </div>
                        <div className="truncate text-[11.5px] text-fg-3">{m.email}</div>
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-3">
                    {self ? (
                      <span className="inline-flex h-7 items-center gap-1 rounded-full bg-pill px-2.5 text-fg-2">
                        <Shield className="size-3 text-fg-2" />
                        管理员
                      </span>
                    ) : (
                      <RolePopover
                        role={m.role}
                        disabled={busy}
                        onChange={(role) =>
                          void patch(m, { role }, `已将 ${m.name} 设为${role === "admin" ? "管理员" : "普通成员"}`)
                        }
                      />
                    )}
                  </td>

                  <td className="px-3 py-3 text-right font-semibold text-fg tabular-nums">{fmt(m.creditBalance)} 点</td>
                  <td className="px-3 py-3 text-right text-fg-2 tabular-nums">{fmt(m.monthCredits)} 点</td>
                  <td className="px-3 py-3 whitespace-nowrap text-fg-3">
                    {m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" }) : "从未登录"}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex justify-end gap-1.5">
                      <button type="button" className={btnSmall} onClick={() => setModal({ kind: "credits", member: m })}>
                        <Coins className="size-3" />
                        调额
                      </button>
                      {!self && (
                        <>
                          <button type="button" className={btnSmall} onClick={() => setModal({ kind: "reset", member: m })}>
                            <KeyRound className="size-3" />
                            重置密码
                          </button>
                          <button
                            type="button"
                            className={`${btnSmall} ${m.disabled ? "" : "text-danger hover:bg-danger-soft"}`}
                            disabled={busy}
                            onClick={() =>
                              m.disabled
                                ? void patch(m, { disabled: false }, `已重新启用 ${m.name}`)
                                : setConfirmDisable(m)
                            }
                          >
                            {m.disabled ? <UserCheck className="size-3" /> : <UserX className="size-3" />}
                            {m.disabled ? "启用" : "停用"}
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-12 text-center text-fg-3">
                  没有匹配的成员
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <AddMemberDrawer
        open={modal?.kind === "add"}
        onClose={() => setModal(null)}
        onCreated={(email, password) => {
          setModal({ kind: "secret", title: "成员账号已创建", email, password });
          router.refresh();
        }}
      />
      {modal?.kind === "credits" && (
        <CreditsDrawer
          member={modal.member}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            toast.success(`已调整 ${modal.member.name} 的积分额度`);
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

      <ConfirmDialog
        open={!!confirmDisable}
        onClose={() => setConfirmDisable(null)}
        onConfirm={async () => {
          if (!confirmDisable) return;
          const target = confirmDisable;
          setConfirmDisable(null);
          await patch(target, { disabled: true }, `已停用成员 ${target.name}`);
        }}
        title={`停用成员「${confirmDisable?.name ?? ""}」？`}
        description="停用后对方将立即退出登录且名下全部 API Token 失效，历史生成的作品保留。"
        confirmLabel="确认停用"
      />
    </div>
  );
}

function RolePopover({
  role,
  disabled,
  onChange,
}: {
  role: MemberView["role"];
  disabled: boolean;
  onChange: (r: MemberView["role"]) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={disabled}
          className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-pill px-2.5 text-xs text-fg-2 transition-colors hover:bg-hover hover:text-fg disabled:opacity-50"
        >
          <span>{role === "admin" ? "管理员" : "成员"}</span>
          <ChevronDown className="size-3 opacity-60" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="bottom" align="start" sideOffset={6} className="glass fade-in z-50 w-44 rounded-2xl p-1.5 text-xs text-fg">
          {(
            [
              ["member", "普通成员", "创作与管理自己的资产"],
              ["admin", "管理员", "可配置渠道、成员与额度"],
            ] as const
          ).map(([id, label, desc]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setOpen(false);
                if (id !== role) onChange(id);
              }}
              className={`flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-hover ${
                role === id ? "bg-pill-active" : ""
              }`}
            >
              <div>
                <div className="font-medium text-fg">{label}</div>
                <div className="mt-0.5 text-[10.5px] text-fg-3">{desc}</div>
              </div>
              {role === id && <Check className="mt-0.5 size-3.5 shrink-0 text-fg" />}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function AddMemberDrawer({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (email: string, password: string) => void;
}) {
  const [role, setRole] = useState<MemberView["role"]>("member");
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
        role,
        initialCredits: Number(f.get("initialCredits") || 0),
      },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onCreated(res.data.email, res.data.password);
  }

  return (
    <SlideDrawer open={open} onClose={onClose} title="添加团队成员" subtitle="创建后将生成一次性初始密码" width={420}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="姓名">
          <input name="name" required maxLength={40} className={inputCls} autoFocus />
        </Field>
        <div role="group" aria-label="角色权限" className="block text-xs font-medium text-fg-2">
          <div>角色权限</div>
          <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl border border-border bg-pill p-1 text-xs">
            {(
              [
                ["member", "普通成员"],
                ["admin", "管理员"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRole(id)}
                className={`h-8 rounded-lg font-medium transition-colors ${
                  role === id ? "bg-cta-bg text-cta-fg" : "text-fg-2 hover:text-fg"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <Field label="登录邮箱">
          <input name="email" type="email" required maxLength={200} className={inputCls} />
        </Field>
        <Field label="初始额度（点）" hint="后续可随时调整">
          <input name="initialCredits" type="number" min={0} max={1000000} step={1} defaultValue={500} className={inputCls} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "创建中…" : "创建成员"}
          </button>
        </div>
      </form>
    </SlideDrawer>
  );
}

function CreditsDrawer({ member, onClose, onDone }: { member: MemberView; onClose: () => void; onDone: () => void }) {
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

  return (
    <SlideDrawer open onClose={onClose} title={`调整额度 · ${member.name}`} subtitle={member.email} width={400}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-card p-1" role="radiogroup" aria-label="调整方式">
          {(
            [
              ["grant", "发放额度"],
              ["deduct", "扣减额度"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={mode === id}
              onClick={() => setMode(id)}
              className={`h-8 rounded-lg text-xs font-medium transition-colors ${
                mode === id ? "bg-pill-active text-fg" : "text-fg-2 hover:text-fg"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <Field label="调整数量（点）">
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
          <div className="mt-2 flex gap-1.5">
            {[200, 500, 1000, 5000].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setAmount(v)}
                className="h-6 rounded-full bg-pill px-2.5 text-[11px] text-fg-2 tabular-nums hover:bg-hover hover:text-fg"
              >
                +{v}
              </button>
            ))}
          </div>
        </Field>

        <Field label="备注" hint="选填，记录至额度流水">
          <input name="note" maxLength={100} placeholder="例如：大促活动追加" className={inputCls} />
        </Field>

        <div className="flex items-center justify-between rounded-xl border border-line bg-sidebar px-3.5 py-2.5 text-xs">
          <span className="text-fg-3">变更预览</span>
          <span className="tabular-nums">
            <span className="text-fg-2">{fmt(member.creditBalance)}</span>
            <span className="mx-1.5 text-fg-3">→</span>
            <span className={`font-semibold ${after < 0 ? "text-danger" : "text-fg"}`}>{fmt(after)} 点</span>
          </span>
        </div>

        <ErrorNote>{error}</ErrorNote>

        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy || amount <= 0 || after < 0} className={btnPrimary}>
            {busy ? "保存中…" : "确认调整"}
          </button>
        </div>
      </form>
    </SlideDrawer>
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
    <Dialog open onClose={onClose} title="重置成员密码" width={400}>
      <div className="space-y-4">
        <p className="text-[13px] leading-relaxed text-fg-2">
          为 <span className="font-medium text-fg">{member.name}</span> 生成新密码。对方在所有设备上的登录会话将立即失效。
        </p>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnSecondary}>
            取消
          </button>
          <button type="button" onClick={reset} disabled={busy} className={btnPrimary}>
            {busy ? "重置中…" : "确认重置"}
          </button>
        </div>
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
      toast.success("已复制登录信息");
    } catch {
      setCopied(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={title} width={420}>
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-fg-2">请立即将登录信息转交给成员。关闭弹窗后无法再次查看明文密码。</p>
        <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-xs">
          <div className="flex gap-3">
            <span className="w-10 text-fg-3">邮箱</span>
            <span className="min-w-0 break-all font-medium text-fg">{email}</span>
          </div>
          <div className="flex gap-3">
            <span className="w-10 text-fg-3">密码</span>
            <code className="font-mono text-sm font-semibold tracking-wider text-fg select-all">{password}</code>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={copy} className={btnSecondary}>
            {copied ? "已复制" : "复制账号密码"}
          </button>
          <button type="button" onClick={onClose} className={btnPrimary}>
            完成
          </button>
        </div>
      </div>
    </Dialog>
  );
}
