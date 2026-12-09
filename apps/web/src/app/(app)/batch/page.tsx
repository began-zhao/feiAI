import { listBatches } from "@feiai/core";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { requireUser } from "@/lib/session";
import { toBatchSummaryView } from "@/lib/views";

export default async function BatchListPage() {
  const user = await requireUser();
  const list = (await listBatches(user.id)).map(toBatchSummaryView);

  return (
    <main className="min-w-0 flex-1 px-7 py-6 max-sm:px-4">
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <h1 className="text-[22px] font-semibold tracking-tight">批量生产</h1>
          <p className="mt-1 text-[13px] text-fg-3">多个商品 × 多个模板（或一个工作流）一次提交，在矩阵里挑图，按 SKU 打包下载。</p>
        </div>
        <Link
          href="/batch/new"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3 text-[12.5px] font-semibold text-accent-fg transition-opacity duration-150 hover:opacity-90"
        >
          <Icon name="plus" size={14} strokeWidth={2.2} />
          新建批次
        </Link>
      </div>

      {list.length === 0 ? (
        <div className="grid place-items-center gap-3 rounded-2xl border border-dashed border-border py-24 text-center text-[13px] text-fg-2">
          <Icon name="layers" size={22} className="text-fg-3" />
          还没有批次。选几个商品和模板，一次生成一整套主图。
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {list.map((b) => {
            const done = b.succeeded + b.failed;
            const pct = b.cells ? Math.round((Math.min(done, b.cells) / b.cells) * 100) : 0;
            return (
              <li key={b.id}>
                <Link
                  href={`/batch/${b.id}`}
                  className="group flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-card px-4 py-3.5 transition-colors duration-150 hover:border-border hover:bg-hover"
                >
                  <div className="min-w-[220px] flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-medium">{b.name}</span>
                      {b.kind === "workflow" && (
                        <span className="inline-flex h-5 items-center gap-1 rounded bg-control px-1.5 text-[11px] text-fg-2">
                          <Icon name="nodes" size={11} />
                          工作流
                        </span>
                      )}
                      {b.active > 0 && (
                        <span className="inline-flex h-5 items-center rounded bg-accent-soft px-1.5 text-[11px] text-accent-text">生成中</span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-fg-3">
                      {b.summary} ·{" "}
                      {new Date(b.createdAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                    </div>
                  </div>
                  <div className="w-44 max-sm:w-full">
                    <div className="mb-1.5 flex text-xs text-fg-2">
                      <span className="flex-1">
                        {Math.min(done, b.cells)}/{b.cells} 格
                      </span>
                      {b.failed > 0 && <span className="text-danger">{b.failed} 失败</span>}
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-control">
                      <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <div className="w-20 text-right text-xs tabular-nums text-fg-2">
                    <div className="text-[13px] text-fg">{b.picked}</div>已选
                  </div>
                  <div className="w-20 text-right text-xs tabular-nums text-fg-2">
                    <div className="text-[13px] text-fg">{b.credits}</div>额度
                  </div>
                  <Icon name="chevronRight" className="text-fg-3 transition-transform group-hover:translate-x-0.5 max-sm:hidden" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
