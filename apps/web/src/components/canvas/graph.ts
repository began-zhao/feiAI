/**
 * 画布图计算在 @feiai/core/canvas-graph（浏览器和服务端共用），这里只补上 React Flow 的节点类型。
 */
import type { Node } from "@xyflow/react";
import type { NodeDataMap, NodeKind } from "@feiai/core/canvas-graph";

export * from "@feiai/core/canvas-graph";

export type FlowNode = { [K in NodeKind]: Node<NodeDataMap[K], K> }[NodeKind];
