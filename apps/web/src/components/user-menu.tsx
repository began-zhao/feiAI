"use client";

import * as Popover from "@radix-ui/react-popover";
import { Code2, KeyRound, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client";
import { useConsole } from "./admin/console-state";
import { toast } from "./toast";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, inputCls } from "./ui";

export function UserMenu({ name, email, role }: { name: string; email: string; role: string }) {
  const { setScope } = useConsole();
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  }

  const itemCls =
    "flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-xs font-medium text-fg-btn transition-colors hover:bg-hover hover:text-fg";

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label="账号菜单"
            className="inline-flex h-8 items-center gap-2 rounded-full border border-border bg-pill pl-1 pr-2.5 text-xs transition-colors hover:bg-hover"
          >
            <span className="grid size-6 place-items-center rounded-full bg-elevated text-[11px] font-semibold text-fg">
              {name.slice(0, 1)}
            </span>
            <span className="max-w-[84px] truncate font-medium text-fg-2 max-sm:hidden">{name}</span>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={8}
            className="fade-in z-50 w-60 rounded-2xl border border-border-strong bg-panel p-1.5 shadow-float outline-none"
          >
            <div className="px-2.5 pt-2 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-semibold text-fg">{name}</span>
                {role === "admin" && (
                  <span className="inline-flex h-5 shrink-0 items-center rounded-md bg-pill-active px-1.5 text-[10.5px] font-medium text-fg-2">
                    管理员
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate text-xs text-fg-3">{email}</div>
            </div>
            <div className="mb-1 border-t border-line" />

            {role === "admin" ? (
              <Link href="/admin" className={itemCls} onClick={() => setOpen(false)}>
                <Settings className="size-4 text-fg-3" strokeWidth={1.75} />
                <span>管理与 API</span>
              </Link>
            ) : (
              <Link href="/developer" className={itemCls} onClick={() => setOpen(false)}>
                <Code2 className="size-4 text-fg-3" strokeWidth={1.75} />
                <span>API 与 MCP</span>
              </Link>
            )}
            {role === "admin" && (
              <Link href="/admin?tab=tokens" className={itemCls} onClick={() => { setScope("mine"); setOpen(false); }}>
                <Code2 className="size-4 text-fg-3" strokeWidth={1.75} />
                我的 Token 与 MCP
              </Link>
            )}
            <button
              type="button"
              className={itemCls}
              onClick={() => {
                setOpen(false);
                setPwOpen(true);
              }}
            >
              <KeyRound className="size-4 text-fg-3" strokeWidth={1.75} />
              <span>修改密码</span>
            </button>

            <div className="my-1 border-t border-line" />
            <button
              type="button"
              className="flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
              onClick={logout}
            >
              <LogOut className="size-4" strokeWidth={1.75} />
              <span>退出登录</span>
            </button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />
    </>
  );
}

function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function close() {
    setError(null);
    onClose();
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("next") !== f.get("confirm")) return setError("两次输入的新密码不一致");
    setBusy(true);
    setError(null);
    const res = await api("/api/auth/password", { body: { current: f.get("current"), next: f.get("next") } });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    toast.success("密码已更新，其他设备登录已失效");
    close();
  }

  return (
    <Dialog open={open} onClose={close} title="修改密码" width={400}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="当前密码">
          <input name="current" type="password" required autoComplete="current-password" className={inputCls} />
        </Field>
        <Field label="新密码" hint="至少 8 位">
          <input name="next" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={inputCls} />
        </Field>
        <Field label="再输入一次">
          <input name="confirm" type="password" required minLength={8} maxLength={128} autoComplete="new-password" className={inputCls} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={close} className={btnSecondary}>
            取消
          </button>
          <button type="submit" disabled={busy} className={btnPrimary}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
