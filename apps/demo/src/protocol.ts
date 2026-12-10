/**
 * 页面和模拟服务端（Service Worker）之间的约定：
 * GET /api/__demo/page/<页面>?<查询参数> 返回该页面组件需要的 props，
 * 和 apps/web 里对应的服务端页面查出来的数据一致。
 */
import type { AdminData } from "@/components/admin/admin-screen";
import type { DeveloperData } from "@/components/developer/developer-screen";
import type { AssetFilters } from "@/components/assets/asset-library";
import type { ShellUser } from "@/components/app-shell";
import type { ProductsData } from "@/components/products/products-screen";
import type { TemplatesData } from "@/components/templates/templates-screen";
import type { CanvasGraph } from "@feiai/db";
import type { ExportPreset } from "@feiai/core/shared";
import type { WorkflowForm } from "@feiai/core/canvas-workflow";
import type { LayoutDoc } from "@feiai/core/layout";
import type { LayoutSample } from "@feiai/db";
import type {
  AssetView,
  BatchDetailView,
  BatchSummaryView,
  EditHistoryView,
  EditImageView,
  LayoutSummaryView,
  ModelView,
  ProductView,
  TaskView,
  TemplateView,
  WorkflowView,
} from "@/lib/types";

export interface PageData {
  me: { user: ShellUser & { id: string }; dataset: { title: string; builtAt: string } };
  studio: { products: ProductView[]; templates: TemplateView[]; models: ModelView[]; initialTasks: TaskView[] };
  products: ProductsData;
  templates: TemplatesData;
  assets: { filters: AssetFilters; initialItems: AssetView[]; initialNext: string | null; presets: ExportPreset[] };
  tasks: { tasks: TaskView[] };
  batches: { batches: BatchSummaryView[] };
  "batch-new": {
    products: ProductView[];
    templates: TemplateView[];
    models: ModelView[];
    workflows: WorkflowView[];
    initialWorkflowId?: string;
    balance: number;
    maxImages: number;
  };
  batch: { initial: BatchDetailView; presets: ExportPreset[] };
  canvases: {
    canvases: { id: string; name: string; nodes: number; tasks: number; workflowVersion: number | null; updatedAt: string }[];
    workflows: WorkflowView[];
    tab: "mine" | "workflows";
    isAdmin: boolean;
  };
  canvas: {
    canvas: { id: string; name: string; graph: CanvasGraph };
    products: ProductView[];
    templates: TemplateView[];
    models: ModelView[];
    presets: ExportPreset[];
    workflow: { id: string; name: string; description: string; version: number; form: WorkflowForm; graph: CanvasGraph } | null;
  };
  edit: {
    src: string;
    source: EditImageView | null;
    missing: boolean;
    history: EditHistoryView | null;
    models: ModelView[];
    recent: { id: string; url: string; width: number; height: number }[];
  };
  layouts: { layouts: LayoutSummaryView[] };
  layout: {
    layout: {
      id: string;
      name: string;
      doc: LayoutDoc;
      sample: LayoutSample;
      sampleMainUrl: string | null;
      canEdit: boolean;
      author: string;
    };
    products: ProductView[];
    fonts: string[];
  };
  admin: AdminData;
  developer: DeveloperData;
}

export type PageName = keyof PageData;
