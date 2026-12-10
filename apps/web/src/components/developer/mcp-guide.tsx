import { MCP_TOOLS } from "@feiai/mcp/catalog";
import { C, CodeBlock } from "./code";

/** MCP 接入说明：远程（推荐）和本机 stdio 两种方式，以及工具清单。 */
export function McpGuide({ origin }: { origin: string }) {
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
    <div className="flex max-w-[880px] flex-col gap-8">
      <section>
        <h2 className="text-[15px] font-semibold">在 AI 助手里使用 feiAI</h2>
        <p className="mt-1.5 text-[13px] leading-relaxed text-fg-2">
          feiAI 提供 MCP（Model Context Protocol）服务。接入后可以在 Claude、Cursor 等 AI 助手里直接说「给 SKU A1023 做三张场景图，挑一张扩成
          16:9」，助手会自己查商品、选模板、提交生成和编辑。用的是你的 Token，扣你的额度。
        </p>
      </section>

      <section>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-[14px] font-semibold">方式一：远程接入</h3>
          <span className="inline-flex h-5 items-center rounded bg-accent-soft px-1.5 text-[11px] text-accent-text">推荐</span>
        </div>
        <p className="mt-1 mb-3 text-[12.5px] text-fg-3">不用安装，适合支持远程 MCP（Streamable HTTP）的客户端。把下面的 {token} 换成你在「Token」里新建的 Token。</p>
        <div className="flex flex-col gap-3">
          <CodeBlock label="Claude Code" code={claudeCode} />
          <CodeBlock label="Cursor、Windsurf 等（mcp.json）" code={remoteJson} />
        </div>
      </section>

      <section>
        <h3 className="text-[14px] font-semibold">方式二：本机运行</h3>
        <p className="mt-1 mb-3 text-[12.5px] leading-relaxed text-fg-3">
          适合只支持本机 MCP 的客户端（如 Claude Desktop），还能上传本机图片、把结果保存到本地。需要 Node.js 20 以上。在 feiAI 代码仓库里执行{" "}
          <C>pnpm --filter @feiai/mcp build</C> 生成单文件 <C>packages/mcp/dist/feiai-mcp.mjs</C>，复制到任意位置，然后在客户端配置：
        </p>
        <CodeBlock label="claude_desktop_config.json 等" code={stdioJson} />
      </section>

      <section>
        <h3 className="mb-3 text-[14px] font-semibold">提供的工具</h3>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[520px] text-left text-[12.5px]">
            <thead className="bg-panel text-[11.5px] text-fg-3">
              <tr>
                <th className="px-3 py-2 font-medium">工具</th>
                <th className="px-3 py-2 font-medium">用途</th>
              </tr>
            </thead>
            <tbody>
              {MCP_TOOLS.map((t) => (
                <tr key={t.name} className="border-t border-line">
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="font-mono text-[12px]">{t.name}</span>
                    {t.localOnly && <span className="ml-1.5 inline-flex h-[18px] items-center rounded bg-chip px-1.5 text-[11px] text-fg-3">仅本机</span>}
                  </td>
                  <td className="px-3 py-2 text-fg-2">
                    <span className="text-fg">{t.title}</span> · {t.summary}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-fg-3">消除、局部重绘需要在图上涂抹，请在网页的「图片编辑」里做。</p>
      </section>
    </div>
  );
}
