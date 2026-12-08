import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: "feiAI · 电商 AI 创作平台",
  description: "面向电商团队内部使用的开源 AI 创作平台",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get("theme")?.value === "light" ? "light" : "dark";
  return (
    <html lang="zh-CN" data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
