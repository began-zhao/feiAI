"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { Icon } from "./icon";
import { Dialog, ErrorNote, Field, btnPrimary, btnSecondary, inputCls } from "./ui";

export function UserMenu({ name, email, role }: { name: string; email: string; role: string }) {
  const [open, setOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    window.location.assign("/login");
  }

  const item = "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-fg-btn hover:bg-hover";

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="账号菜单"
        className="grid size-8 place-items-center rounded-full bg-selected text-[12px] font-medium transition-shadow hover:ring-2 hover:ring-border"
      >
        {name.slice(0, 1)}
      </button>
      {open && (
        <div role="menu" className="fade-in absolute top-10 right-0 z-30 w-60 rounded-xl border border-border bg-panel p-1.5 shadow-float">
          <div className="px-2.5 pt-1.5 pb-2.5">
            <div className="truncate text-[13px] font-medium">{name}</div>
            <div className="truncate text-xs text-fg-3">{email}</div>
            {role === "admin" && (
              <span className="mt-1.5 inline-flex h-5 items-center rounded bg-accent-soft px-1.5 text-[11px] text-accent-text">管理员</span>
            )}
          </div>
          <div className="mb-1 border-t border-line" />
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              setPwOpen(true);
            }}
          >
            <Icon name="key" size={15} className="text-fg-3" />
            修改密码
          </button>
          <Link href="/developer" role="menuitem" className={item} onClick={() => setOpen(false)}>
            <Icon name="code" size={15} className="text-fg-3" />
            API 与 MCP
          </Link>
          <button type="button" role="menuitem" className={item} onClick={logout}>
            <Icon name="logout" size={15} className="text-fg-3" />
            退出登录
          </button>
        </div>
      )}
      <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} />
    </div>
  );
}

function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  function close() {
    setError(null);
    setDone(false);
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
    setDone(true);
  }

  return (
    <Dialog open={open} onClose={close} title="修改密码" width={400}>
      {done ? (
        <>
          <p className="text-[13px] text-fg-2">密码已更新，其他设备上的登录已失效。</p>
          <div className="flex justify-end">
            <button type="button" onClick={close} className={btnPrimary}>
              好的
            </button>
          </div>
        </>
      ) : (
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
      )}
    </Dialog>
  );
}
