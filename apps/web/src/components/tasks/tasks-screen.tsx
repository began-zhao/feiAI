import Link from "next/link";
import { EDIT_META } from "@feiai/core/edit-ops";
import type { TaskView } from "@/lib/types";

const STATUS: Record<string, { label: string; cls: string }> = {
  blocked: { label: "等待上游", cls: "text-fg-2" },
  queued: { label: "排队中", cls: "text-fg-2" },
  running: { label: "生成中", cls: "text-accent-text" },
  succeeded: { label: "完成", cls: "text-success-text" },
  failed: { label: "失败", cls: "text-danger" },
  canceled: { label: "已取消", cls: "text-fg-3" },
};
const TOOL_LABEL: Record<string, string> = { scene: "场景图", white_bg: "白底图", free: "自由生成", edit: "图片编辑", video: "商品视频" };

/** 任务中心：最近的任务，包括批量生产和画布里发起的。 */
export function TasksScreen({ tasks }: { tasks: TaskView[] }) {
  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <h1 className="text-[22px] font-semibold tracking-tight">任务中心</h1>
      <p className="mt-1 mb-6 text-[13px] text-fg-3">最近 100 个任务，包括批量生产和画布里发起的。</p>
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="w-full min-w-[800px] text-left text-[12.5px]">
          <thead className="bg-panel text-xs text-fg-2">
            <tr>
              <th className="px-4 py-2.5 font-medium">时间</th>
              <th className="px-4 py-2.5 font-medium">工具</th>
              <th className="px-4 py-2.5 font-medium">来源</th>
              <th className="px-4 py-2.5 font-medium">描述</th>
              <th className="px-4 py-2.5 font-medium">模型</th>
              <th className="px-4 py-2.5 font-medium">状态</th>
              <th className="px-4 py-2.5 text-right font-medium">额度</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id} className="border-t border-line">
                <td className="px-4 py-3 whitespace-nowrap text-fg-2">{new Date(t.createdAt).toLocaleString("zh-CN")}</td>
                <td className="px-4 py-3 whitespace-nowrap">{t.edit ? `${TOOL_LABEL.edit} · ${EDIT_META[t.edit.op].label}` : (TOOL_LABEL[t.tool] ?? t.tool)}</td>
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
                    <span className="text-fg-3">工作台</span>
                  )}
                </td>
                <td className="max-w-[280px] truncate px-4 py-3 text-fg-2">{t.userPrompt ?? "—"}</td>
                <td className="px-4 py-3 text-fg-2">{t.model}</td>
                <td className={`px-4 py-3 ${STATUS[t.status]?.cls}`}>
                  {STATUS[t.status]?.label}
                  {t.errorLabel && <span className="text-fg-3"> · {t.errorLabel}</span>}
                </td>
                <td className="px-4 py-3 text-right">{t.status === "failed" ? `0（退回 ${t.cost}）` : t.cost}</td>
              </tr>
            ))}
            {tasks.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-16 text-center text-fg-3">
                  还没有任务
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
