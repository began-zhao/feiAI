import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { LoginForm } from "./login-form";

export const metadata = { title: "登录 · feiAI" };

/** 只允许站内相对路径，防止 ?next= 被用来跳到外部网站。 */
function safeNext(next: string | string[] | undefined): string {
  const v = Array.isArray(next) ? next[0] : next;
  return v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v : "/studio";
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  if (await getSessionUser()) redirect(next);

  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4 py-10">
      <div className="w-full max-w-[360px]">
        <div className="mb-8 flex items-center gap-2.5">
          <div className="grid size-8 place-items-center rounded-[9px] bg-accent text-[15px] font-bold text-accent-fg">f</div>
          <span className="text-base font-semibold">feiAI</span>
        </div>
        <h1 className="text-[22px] font-semibold tracking-tight">登录</h1>
        <p className="mt-1.5 mb-7 text-[13px] text-fg-3">内部工具，账号由管理员创建。</p>
        <LoginForm next={next} />
      </div>
    </main>
  );
}
