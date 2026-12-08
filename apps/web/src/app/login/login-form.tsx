"use client";

import { useState } from "react";
import { ErrorNote, Field, btnPrimary, inputCls } from "@/components/ui";
import { api } from "@/lib/client";

export function LoginForm({ next }: { next: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    const res = await api("/api/auth/login", { body: { email: form.get("email"), password: form.get("password") } });
    if (!res.ok) {
      setError(res.error);
      setBusy(false);
      return;
    }
    // 整页跳转，确保服务端组件拿到新 cookie
    window.location.assign(next);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="邮箱">
        <input name="email" type="email" required autoComplete="username" autoFocus className={inputCls} />
      </Field>
      <Field label="密码">
        <input name="password" type="password" required autoComplete="current-password" className={inputCls} />
      </Field>
      <ErrorNote>{error}</ErrorNote>
      <button type="submit" disabled={busy} className={`${btnPrimary} mt-1 h-10`}>
        {busy ? "登录中…" : "登录"}
      </button>
    </form>
  );
}
