/**
 * 画布图计算在 @feiai/core/canvas-graph（浏览器和服务端共用），这里只补上 React Flow 的节点类型。
 */
import type { Node, Edge } from "@xyflow/react";
import type { GraphEdge, GroupInfo, NodeDataMap, NodeKind } from "@feiai/core/canvas-graph";

export * from "@feiai/core/canvas-graph";

export type CanvasEdge = Edge & Pick<GraphEdge, "purpose"|"subjectId">;
export type FlowNode = GroupInfo & { label?: string } & { [K in NodeKind]: Node<NodeDataMap[K], K> }[NodeKind];

export function availablePosition(nodes: FlowNode[], start: { x: number; y: number }, height = 360) {
  const pos = { ...start };
  const column = nodes.filter((n) => n.position.x < pos.x + 268 && n.position.x + (n.measured?.width ?? 236) + 32 > pos.x);
  for (const n of column.sort((a, b) => a.position.y - b.position.y)) {
    const bottom = n.position.y + (n.measured?.height ?? (["generate", "edit", "image", "video"].includes(n.type) ? 360 : 150)) + 56;
    if (pos.y < bottom && pos.y + height + 56 > n.position.y) pos.y = bottom;
  }
  return pos;
}
