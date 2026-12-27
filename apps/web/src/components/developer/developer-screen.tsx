"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import type { ApiTokenView } from "@/lib/types";
import { ConsoleHeader } from "../admin/console-header";
import type { PlaygroundData } from "./task-playground";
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
  playground?: PlaygroundData;
  adminSubtitle?: string;
}

/** 开发者接入（个人 Token / 开放接口文档 / MCP），与管理后台共享统一双行顶栏 */
export function DeveloperScreen({ tab, isAdmin = false, counts, origin, tokens, spec, demo, playground, adminSubtitle }: DeveloperData) {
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
        subtitle={adminSubtitle ?? "通过个人 Token 在脚本、自动化工作流与 AI 助手（MCP）中调用 feiAI"}
        primaryAction={primaryAction}
      />

      <div className="min-w-0 flex-1 px-4 pt-5 md:px-10">
        {demo && (
          <p className="mb-4 text-xs text-fg-3">
            演示模式仅供预览，API 和 MCP 需在私有部署后接入。
          </p>
        )}
        {tab === "docs" && spec ? (
          <ApiDocs spec={spec} origin={origin} playground={playground} />
        ) : tab === "mcp" ? (
          <McpGuide origin={origin} isAdmin={isAdmin} />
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
