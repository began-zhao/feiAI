"use client";

import { createContext, useContext } from "react";
import type { ModelView, ProductView, TaskView, TemplateView } from "@/lib/types";
import type { FlowNode, NodeState, ResolvedInputs } from "./graph";

/** 生成节点「运行」时的情况：输入（上游没出图的按一起运行算）、要跑的节点数和总消耗。 */
export interface RunInfo extends ResolvedInputs {
  /** 会一起运行的上游节点数 */
  upstream: number;
  /** 包括上游在内的总消耗 */
  total: number;
}

export interface CanvasContextValue {
  products: ProductView[];
  productById: Map<string, ProductView>;
  templates: TemplateView[];
  templateById: Map<string, TemplateView>;
  models: ModelView[];
  tasks: Map<string, TaskView>;
  update: (id: string, patch: Partial<FlowNode["data"]>) => void;
  inputsOf: (id: string) => RunInfo;
  stateOf: (id: string) => NodeState;
  /** 节点输出的大致比例（编辑节点跟着原图走） */
  nodeRatio: (id: string) => string;
  /** 运行一个生成节点（上游还没出图的会一起跑） */
  run: (id: string) => void;
  /** 正在提交的节点 */
  submitting: Set<string>;
  exportCount: (id: string) => number;
  openExport: (id: string) => void;
  pickImage: (id: string) => void;
  uploadImage: (id: string, file: File) => Promise<void>;
  preview: (url: string, title: string) => void;
  /** 把一张生成结果拆成单独的图片节点，方便不同分支用不同的图 */
  detachResult: (nodeId: string, result: { id: string; url: string }) => void;
  /** 节点在工作流里的角色（批量输入、输出、可调参数），节点上方显示一个标签 */
  roleOf: (nodeId: string) => NodeRole | null;
}

export interface NodeRole {
  tone: "input" | "output" | "field";
  label: string;
  hint: string;
}

export const CanvasContext = createContext<CanvasContextValue | null>(null);

export function useCanvas(): CanvasContextValue {
  const ctx = useContext(CanvasContext);
  if (!ctx) throw new Error("useCanvas 必须在画布里使用");
  return ctx;
}
