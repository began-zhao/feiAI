"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import type { ApiTokenView } from "@/lib/types";
import { ConsoleHeader } from "../admin/console-header";
import { ApiDocs } from "./api-docs";
import { McpGuide } from "./mcp-guide";
import { TokenList } from "./token-list";

export type DeveloperTab = "tokens" | "docs" | "mcp";

export interface DeveloperData {
  tab: DeveloperTab;
  /** 管理员访问文档 / MCP 时共享完整的「管理与 API」顶栏；普通成员自动隐藏管理项 */
  isAdmin?: boolean;
  counts?: { channels?: number; members?: number };
  /** 对外的站点根地址 */
  origin: string;
  tokens: ApiTokenView[];
  /** OpenAPI 文档（@feiai/core/openapi） */
  spec: Record<string, any> | null;
  /** 演示站：没有真实的开放接口 */
  demo?: boolean;
}

/** 开发者接入（个人 Token / 开放接口文档 / MCP），与管理后台共享统一双行顶栏 */
export function DeveloperScreen({ tab, isAdmin = false, counts, origin, tokens, spec, demo }: DeveloperData) {
  const [createOpen, setCreateOpen] = useState(false);

  const primaryAction =
    tab === "tokens" ? (
      <button
        type="button"
        onClick={() => setCreateOpen(true)}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta-bg px-3.5 text-xs font-semibold text-cta-fg transition-opacity hover:opacity-90"
      >
        <Plus className="size-3.5" strokeWidth={2.2} />
        <span>新建 Token</span>
      </button>
    ) : null;

  return (
    <main className="flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      <ConsoleHeader
        activeTab={tab}
        isAdmin={isAdmin}
        counts={counts}
        subtitle="通过个人 Token 在脚本、自动化工作流与 AI 助手（MCP）中程序化调用 feiAI"
        primaryAction={primaryAction}
      />

      <div className="flex-1 px-6 pt-5 md:px-10">
        {demo && (
          <p className="mb-5 rounded-2xl border border-border bg-panel px-4 py-3 text-xs text-fg-2">
            演示环境支持体验 Token 创建与吊销流程，暂不对外暴露真实开放接口；私有部署后即可直接接入调用。
          </p>
        )}
        {tab === "docs" && spec ? (
          <ApiDocs spec={spec} origin={origin} />
        ) : tab === "mcp" ? (
          <McpGuide origin={origin} />
        ) : (
          <TokenList
            tokens={tokens}
            origin={origin}
            hideCreateButton
            createOpen={createOpen}
            onCreateOpenChange={setCreateOpen}
          />
        )}
      </div>
    </main>
  );
}
