import type { AssetView, ProductView, TaskView, ResultView } from "@/lib/types";
import { currentTask, isGen, type FlowNode } from "./graph";

export type Work = ResultView & {
  nodeId: string;
  label: string;
  groupId: string;
  section: string;
  sku: string;
  history: boolean;
  derived?: boolean;
  original?: string;
};

export function collectWorks(
  nodes: FlowNode[],
  tasks: Map<string, TaskView>,
  labels: Map<string, string>,
  derived: Map<string, AssetView>,
  productById: Map<string, ProductView>,
) {
  const items: Work[] = [];
  const seen = new Set<string>();
  const sources = new Map<string, string>();
  for (const n of nodes) {
    const base = { nodeId: n.id, label: labels.get(n.id)!, groupId: n.groupId ?? "", section: n.section ?? "未分组" };
    if(n.type==="audio"||n.type==="movie"){
      for(const id of [...n.data.versions].reverse()){
        const r=derived.get(id);
        if(!r||seen.has(id))continue;
        seen.add(id);
        items.push({...base,...r,sku:r.sku??"未关联商品",history:id!==n.data.versions.at(-1),derived:true});
      }
    }
    if(n.type==="media"){
      const r=derived.get(n.data.id);
      if(r&&!seen.has(r.id)){
        seen.add(r.id);
        items.push({...base,...r,sku:r.sku??"未关联商品",history:false,derived:true,original:n.data.source});
      }
    }
    if (n.type === "image" && n.data.derived && n.data.ref) {
      const r = derived.get(n.data.ref.id);
      if (r && !seen.has(r.id)) {
        seen.add(r.id);
        if (n.data.derived.result) sources.set(r.id, n.data.derived.result);
        items.push({ ...base, ...r, sku: r.sku ?? "未关联商品", history: false, derived: true, original: n.data.derived.result });
      }
    }
    if (!isGen(n)) continue;
    const successful = [...n.data.taskIds]
      .reverse()
      .map((id) => tasks.get(id))
      .filter((t) => t?.status === "succeeded");
    const current = currentTask(n.data, tasks);
    const now = current?.status === "succeeded" ? current.id : successful[0]?.id;
    for (const t of successful)
      for (const r of t!.results) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        if (t?.referenceResultId) sources.set(r.id, t.referenceResultId);
        items.push({ ...r, ...base, sku: productById.get(t!.productId ?? "")?.sku ?? "未关联商品", history: t!.id !== now });
      }
  }
  // 以实际运行时引用的结果归类，避免更换商品后把旧图归到新 SKU。
  const byId = new Map(items.map((r) => [r.id, r]));
  for (const r of items) {
    let source = r;
    const visited = new Set<string>();
    while (source.sku === "未关联商品" && !visited.has(source.id)) {
      visited.add(source.id);
      const parent = byId.get(sources.get(source.id) ?? "");
      if (!parent) break;
      source = parent;
    }
    r.sku = source.sku;
  }
  return items.sort((a, b) => Number(a.history) - Number(b.history));
}
