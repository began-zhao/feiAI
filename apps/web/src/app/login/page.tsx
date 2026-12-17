import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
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
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-bg px-4 py-10">
      <div className="hero-ambient" aria-hidden="true">
        <div className="hero-topline" />
        <div className="hero-grid" />
        <div className="hero-orb-key" />
        <div className="hero-orb-fill" />
      </div>

      <div className="relative z-10 w-full max-w-[400px] rounded-3xl border border-border-strong bg-panel p-7 shadow-float sm:p-8">
        <div className="mb-7 flex items-center gap-2.5">
          <BrandLogo size={32} />
          <span className="text-base font-semibold tracking-tight text-fg">feiAI</span>
        </div>

        <h1 className="hero-title text-2xl font-semibold tracking-tight">选定商品，所想即成片。</h1>
        <p className="mt-1.5 mb-7 text-xs text-fg-3">内部团队工作空间，账号由管理员统一开通。</p>

        <LoginForm next={next} />
      </div>
    </main>
  );
}
