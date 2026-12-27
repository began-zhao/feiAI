import Link from "next/link";
import { useConsole } from "../admin/console-state";
import { MCP_TOOLS } from "@feiai/mcp/catalog";
import { C, CodeBlock } from "./code";

/** MCP 接入说明：宽屏双栏布局（左：远程/本机配置卡片；右：14 个 MCP 工具参考清单）。 */
export function McpGuide({ origin, isAdmin }: { origin: string; isAdmin: boolean }) {
  const { setScope } = useConsole();
  const url = `${origin}/api/mcp`;
  const token = "<你的 Token>";
  const claudeCode = `claude mcp add --transport http feiai ${url} \\\n  --header "Authorization: Bearer ${token}"`;
  const remoteJson = JSON.stringify({ mcpServers: { feiai: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        feiai: {
          command: "node",
          args: ["/path/to/feiai-mcp.mjs"],
          env: { FEIAI_URL: origin, FEIAI_TOKEN: token },
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[1.05fr_1fr]">
      {/* 左栏：简介 + 两种接入配置 */}
      <div className="flex min-w-0 flex-col gap-5">
        <section className="rounded-2xl border border-border bg-panel p-5">
          <h2 className="text-sm font-semibold text-fg">在 AI 助手里使用 feiAI</h2>
          <p className="mt-2 text-xs leading-relaxed text-fg-2">
            feiAI 提供标准 MCP（Model Context Protocol）服务。接入后可在 Claude、Cursor、Windsurf 等 AI 助手中直接指令「给 SKU-1023
            做三张场景图，挑一张扩成 16:9」，助手会自动查商品、选模板、提交生成与精修；调用使用你的 Token 并扣除你名下的额度。
          </p>
          <ol className="mt-4 space-y-1.5 border-t border-line pt-3 text-xs text-fg-2">
            <li>1　<Link className="font-medium text-fg underline underline-offset-4" href={isAdmin ? "/admin?tab=tokens" : "/developer"} onClick={() => setScope("mine")}>获取个人 Token</Link></li>
            <li>2　复制下方配置，在客户端替换 Token 占位符。</li>
            <li>3　连接后先试试「查询我的剩余额度」。</li>
          </ol>
        </section>

        <section className="space-y-3 rounded-2xl border border-border bg-panel p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-fg">方式一：远程接入</h3>
            <span className="inline-flex h-5 items-center rounded-full bg-cta-bg px-2 text-[10.5px] font-semibold text-cta-fg">推荐</span>
          </div>
          <p className="text-xs leading-relaxed text-fg-3">
            免安装，适合支持远程 MCP（Streamable HTTP）的客户端。将下方 <C>{token}</C> 替换为你在「API Token」里新建的个人凭证即可。
          </p>
          <div className="flex flex-col gap-3 pt-1">
            <CodeBlock label="Claude Code" code={claudeCode} />
            <CodeBlock label="Cursor、Windsurf 等（mcp.json）" code={remoteJson} />
          </div>
        </section>

        <section className="space-y-3 rounded-2xl border border-border bg-panel p-5">
          <h3 className="text-sm font-semibold text-fg">方式二：本机运行（stdio）</h3>
          <p className="text-xs leading-relaxed text-fg-3">
            适合仅支持本机 MCP 的客户端（如 Claude Desktop），额外支持上传本地图片与直接保存结果到本机磁盘（需 Node.js 20+）。在仓库执行{" "}
            <C>pnpm --filter @feiai/mcp build</C> 生成单文件 <C>packages/mcp/dist/feiai-mcp.mjs</C> 后配置：
          </p>
          <CodeBlock label="claude_desktop_config.json 等" code={stdioJson} />
        </section>
      </div>

      {/* 右栏：14 个 MCP 工具清单 */}
      <section className="min-w-0 rounded-2xl border border-border bg-panel overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-fg">提供的 MCP 工具</h3>
            <p className="mt-0.5 text-[11.5px] text-fg-3">消除与局部重绘需手绘蒙版，请在网页「图片精修」中使用。</p>
          </div>
          <span className="shrink-0 rounded-full bg-pill px-2.5 py-0.5 text-[11px] font-medium text-fg-2 tabular-nums">
            {MCP_TOOLS.length} 项
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px] text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] font-medium text-fg-3">
                <th className="px-5 py-2.5">工具名称</th>
                <th className="px-4 py-2.5">说明</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {MCP_TOOLS.map((t) => (
                <tr key={t.name} className="transition-colors hover:bg-hover">
                  <td className="px-5 py-2.5 whitespace-nowrap">
                    <span className="font-mono text-[11.5px] font-medium text-fg">{t.name}</span>
                    {t.localOnly && (
                      <span className="ml-1.5 inline-flex h-[18px] items-center rounded-full bg-pill px-1.5 text-[10px] text-fg-3">仅本机</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 leading-relaxed text-fg-2">
                    <span className="font-medium text-fg">{t.title}</span>
                    <span className="mx-1 text-fg-3">·</span>
                    <span>{t.summary}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
