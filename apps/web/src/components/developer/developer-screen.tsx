import Link from "next/link";
import type { ApiTokenView } from "@/lib/types";
import { ApiDocs } from "./api-docs";
import { McpGuide } from "./mcp-guide";
import { TokenList } from "./token-list";

export type DeveloperTab = "tokens" | "docs" | "mcp";

export interface DeveloperData {
  tab: DeveloperTab;
  /** 对外的站点根地址 */
  origin: string;
  tokens: ApiTokenView[];
  /** OpenAPI 文档（@feiai/core/openapi） */
  spec: Record<string, any> | null;
  /** 演示站：没有真实的开放接口 */
  demo?: boolean;
}

const TABS: { id: DeveloperTab; label: string; href: string }[] = [
  { id: "tokens", label: "Token", href: "/developer" },
  { id: "docs", label: "接口文档", href: "/developer?tab=docs" },
  { id: "mcp", label: "MCP 接入", href: "/developer?tab=mcp" },
];

/** API 与 MCP：个人 Token、开放接口文档、AI 助手接入说明。 */
export function DeveloperScreen({ tab, origin, tokens, spec, demo }: DeveloperData) {
  const tabCls = (active: boolean) =>
    `inline-flex h-8 items-center rounded-lg px-3 text-[13px] transition-colors duration-150 ${
      active ? "bg-selected text-fg" : "text-fg-2 hover:bg-hover hover:text-fg"
    }`;
  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <h1 className="text-[22px] font-semibold tracking-tight">API 与 MCP</h1>
      <p className="mt-1 text-[13px] text-fg-3">用个人 Token 在脚本、自动化工具和 AI 助手里调用 feiAI。</p>
      {demo && (
        <p className="mt-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-[12.5px] text-fg-2">
          演示站没有后端，Token 可以新建和吊销，但不能真的调用接口。部署自己的 feiAI 后即可使用。
        </p>
      )}
      <nav aria-label="分区" className="mt-5 mb-6 flex gap-1 border-b border-line pb-3">
        {TABS.map((t) => (
          <Link key={t.id} href={t.href} className={tabCls(tab === t.id)} aria-current={tab === t.id ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === "docs" && spec ? <ApiDocs spec={spec} origin={origin} /> : tab === "mcp" ? <McpGuide origin={origin} /> : <TokenList tokens={tokens} origin={origin} />}
    </main>
  );
}
