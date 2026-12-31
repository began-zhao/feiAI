import {taskLabel} from "@/components/edit/process";
import Link from "next/link";
import type { TaskView } from "@/lib/types";

const STATUS: Record<string, { label: string; cls: string }> = {
  blocked: { label: "等待上游", cls: "text-fg-2" },
  queued: { label: "排队中", cls: "text-fg-2" },
  running: { label: "生成中", cls: "text-accent-text" },
  succeeded: { label: "已完成", cls: "text-success-text" },
  failed: { label: "失败", cls: "text-danger" },
  canceled: { label: "已取消", cls: "text-fg-3" },
};
const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", edit: "图片精修", video: "商品视频" };

/** 任务记录：最近 100 次生成任务明细 */
export function TasksScreen({ tasks }: { tasks: TaskView[] }) {
  return (
    <main className="flex min-h-full min-w-0 flex-1 flex-col bg-bg pb-20">
      <header className="sticky top-0 z-20 bg-bg/92 px-6 pt-5 pb-3 backdrop-blur-md md:px-10">
        <div className="flex items-baseline gap-2.5 border-b border-line pb-3">
          <h1 className="text-sm font-semibold text-fg">任务中心</h1>
          <span className="text-xs text-fg-3 tabular-nums">{tasks.length}</span>
          <span className="hidden text-xs text-fg-3 sm:inline">· 最近 100 条生成任务明细（含工作台、批量与画布）</span>
        </div>
      </header>

      <div className="flex-1 px-6 pt-4 md:px-10">
        <div className="overflow-x-auto rounded-2xl border border-border bg-panel">
          <table className="w-full min-w-[800px] text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] font-medium text-fg-3">
                <th className="px-4 py-3">时间</th>
                <th className="px-4 py-3">类型</th>
                <th className="px-4 py-3">来源</th>
                <th className="px-4 py-3">描述</th>
                <th className="px-4 py-3">模型</th>
                <th className="px-4 py-3">状态</th>
                <th className="px-4 py-3 text-right">额度</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {tasks.map((t) => (
                <tr key={t.id} className="transition-colors hover:bg-hover">
                  <td className="px-4 py-3 whitespace-nowrap text-fg-3 tabular-nums">{new Date(t.createdAt).toLocaleString("zh-CN")}</td>
                  <td className="px-4 py-3 whitespace-nowrap font-medium text-fg">
                    {t.provider === "film" ? "成片合成" : t.soundRole ? "AI "+t.soundRole : t.provider==="local" && t.tool==="video"? t.model : t.edit ? `${TOOL_LABEL.edit} · ${taskLabel(t)}` : (TOOL_LABEL[t.tool] ?? t.tool)}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {t.batchId ? (
                      <Link href={`/batch/${t.batchId}`} className="text-accent-text underline-offset-2 hover:underline">
                        批量
                      </Link>
                    ) : t.canvasId ? (
                      <Link href={`/canvas/${t.canvasId}`} className="text-accent-text underline-offset-2 hover:underline">
                        画布
                      </Link>
                    ) : (
                      <span className="text-fg-3">{t.soundRole?"音频创作":t.provider==="local"&&t.tool==="video"?"媒体处理":"工作台"}</span>
                    )}
                  </td>
                  <td className="max-w-[280px] truncate px-4 py-3 text-fg-2">{t.userPrompt ?? "—"}</td>
                  <td className="px-4 py-3 font-mono text-[11.5px] text-fg-2">{t.model}</td>
                  <td className={`px-4 py-3 ${STATUS[t.status]?.cls}`}>
                    {STATUS[t.status]?.label}
                    {t.errorLabel && <span className="text-fg-3"> · {t.errorLabel}</span>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{t.status === "failed" ? `0（退回 ${t.cost}）` : `${t.cost} 点`}</td>
                </tr>
              ))}
              {tasks.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-16 text-center text-fg-3">
                    暂无任务记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
