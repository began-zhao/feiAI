import { getBezierPath, Position, useReactFlow, useStore, type ConnectionLineComponentProps } from "@xyflow/react";
import { useLayoutEffect } from "react";
import { isMultiInput, MAX_REFS, NODE_PORTS, wouldCycle, type CanvasEdge, type FlowNode, type PortType } from "./graph";

export type LinkStart = { nodeId: string; port: PortType; handleType: "source" | "target" };
const portNames = { product: "商品", image: "图片", video: "视频", audio:"音频", template: "模板", text: "提示词" };

export function linkIssue(source: FlowNode, target: FlowNode, port: PortType, edges: CanvasEdge[]) {
  if (source.id === target.id) return "不能连接节点自身";
  if (source.type==="media"?target.type!=="movie"||!["video","audio"].includes(port):NODE_PORTS[source.type].output !== port) return `这个输入需要${portNames[port]}`;
  if (!NODE_PORTS[target.type].inputs.includes(port)) return `此节点不接收${portNames[port]}，请换一个节点`;
  const inputs = edges.filter((e) => e.target === target.id && e.targetHandle === port);
  if (inputs.some((e) => e.source === source.id)) return "这两个节点已连接";
  if (target.type === "generate" && port === "image" && inputs.length >= MAX_REFS) return `最多引用 ${MAX_REFS} 张图片，请先移除一张`;
  if (wouldCycle(edges, source.id, target.id)) return "这条连线会形成循环";
  return null;
}

export function replacementLabel(target: FlowNode, port: PortType, edges: CanvasEdge[]) {
  if (isMultiInput(port, target.type) || !edges.some((e) => e.target === target.id && e.targetHandle === port)) return null;
  return port === "image" ? (target.type === "video" ? "视频首帧" : "编辑原图") : portNames[port];
}

// 预览和松手采用相同热区，缩小时也保留少量屏幕像素的吸附距离。
export function linkHit(root: HTMLElement, x: number, y: number) {
  const hit = document.elementFromPoint(x, y);
  if (!hit || !root.contains(hit)) return null;
  const node = hit.closest<HTMLElement>(".react-flow__node");
  if (node) return node;
  if (!hit.matches(".react-flow__pane, .react-flow__edge-interaction, .react-flow__edge-path")) return null;
  for (const [dx, dy] of [
    [-10, 0],
    [10, 0],
    [0, -10],
    [0, 10],
  ] as const) {
    const near = document.elementFromPoint(x + dx, y + dy)?.closest<HTMLElement>(".react-flow__node.cv-linkable");
    if (near && root.contains(near)) return near;
  }
  return hit.matches(".react-flow__pane") ? hit : null;
}

export function LinkPreview({ pointer, fromX, fromY, fromPosition, fromHandle, toX, toY }: ConnectionLineComponentProps<FlowNode>) {
  const root = useStore((s) => s.domNode);
  const rf = useReactFlow();
  const bounds = root?.getBoundingClientRect();
  const hit = root && bounds && linkHit(root, bounds.left + pointer.x, bounds.top + pointer.y);
  const reverse = fromHandle.type === "target";
  const anchor = hit?.classList.contains("cv-linkable")
    ? hit.querySelector<HTMLElement>(reverse ? ".react-flow__handle.source" : `.react-flow__handle.target[data-handleid="${fromHandle.id}"]`)
    : null;
  useLayoutEffect(() => {
    if (!anchor || !hit) return;
    hit.classList.add("cv-link-focus");
    return () => hit.classList.remove("cv-link-focus");
  }, [hit, anchor]);
  const rect = anchor?.getBoundingClientRect();
  const end = rect ? rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }) : { x: toX, y: toY };
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: end.x,
    targetY: end.y,
    targetPosition: reverse ? Position.Right : Position.Left,
  });
  return (
    <path
      d={path}
      fill="none"
      stroke="var(--accent)"
      strokeWidth={2}
      strokeDasharray={anchor ? undefined : "5 4"}
      vectorEffect="non-scaling-stroke"
    />
  );
}
