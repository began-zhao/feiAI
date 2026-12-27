/**
 * 页面数据，逐个对应 apps/web/src/app/(app) 下的服务端页面（查出来的数据一样，映射用同一份 view-model）。
 */
import { assetQuerySchema, productQuerySchema } from "@feiai/core/validation";
import { docFonts, type LayoutDoc } from "@feiai/core/layout";
import { EXPORT_PRESETS, fileUrl } from "@feiai/core/shared";
import { MAX_HISTORY, isGenKind } from "@feiai/core/canvas-graph";
import type { WorkflowForm } from "@feiai/core/canvas-workflow";
import type { AssetFilters } from "@/components/assets/asset-library";
import { parseEditSource } from "@/lib/edit-source";
import {
  batchTemplateIds,
  buildBatchView,
  toAssetView,
  toBatchSummaryView,
  toLayoutSummaryView,
  toModelView,
  toProductView,
  toTemplateRowView,
  toTemplateView,
  toWorkflowView,
} from "@/lib/view-model";
import type { PageData, PageName } from "../protocol";
import * as C from "./catalog";
import { HttpError } from "./http";
import {
  MAX_BATCH_IMAGES,
  canEditLayout,
  canvasTaskIds,
  channelStats,
  getLayout,
  listAssets,
  listBatches,
  listCanvases,
  listLayouts,
  listMembers,
  listWorkflows,
  ownBatch,
  ownCanvas,
  usageOverview,
} from "./logic";
import { loadEditHistory, loadEditSource } from "./edits";
import { me, tasksWhere } from "./sim";
import type { DemoState } from "./store";
import { taskView } from "./views";
import { adminTokens, myTokens } from "./tokens";
import { buildOpenApi } from "@feiai/core/openapi";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const byCreatedDesc = <T extends { createdAt: Date }>(a: T, b: T) => b.createdAt.getTime() - a.createdAt.getTime();
/** 全部商品 / 模板（包括已归档的）：画布、排版里可能引用着，选择器只列没归档的 */
const products = (s: DemoState) => [...s.data.products].sort(byCreatedDesc).map(toProductView);
const templates = (s: DemoState) => C.allTemplates(s).map(toTemplateView);
const activeProducts = (s: DemoState) => C.activeProducts(s).map(toProductView);
const activeTemplates = (s: DemoState) => C.activeTemplates(s).map(toTemplateView);
const modelViews = (s: DemoState, tools: string[]) => s.data.models.filter((m) => m.tools.some((t) => tools.includes(t))).map(toModelView);
const ALL_TOOLS = ["scene", "white_bg", "free", "edit", "video"];

function needId(q: URLSearchParams, message: string): string {
  const id = q.get("id") ?? "";
  if (!UUID.test(id)) throw new HttpError(404, message);
  return id;
}

type Loader<N extends PageName> = (s: DemoState, q: URLSearchParams) => PageData[N] | Promise<PageData[N]>;

const loaders: { [N in PageName]: Loader<N> } = {
  me: (s) => {
    const u = me(s);
    return {
      user: { id: u.id, name: u.name, email: u.email, role: u.role, creditBalance: u.creditBalance },
      dataset: { title: "feiAI 演示", builtAt: s.data.builtAt },
    };
  },

  studio: (s) => {
    const meId = s.data.meId;
    return {
      products: activeProducts(s),
      templates: activeTemplates(s),
      models: modelViews(s, ALL_TOOLS),
      initialTasks: tasksWhere(s, (t) => t.userId === meId && !t.batchId && !t.canvasId && !t.input.mediaEdit, 30).map(taskView),
    };
  },

  products: (s, q) => {
    const schema = productQuerySchema.pick({ q: true, category: true, filter: true });
    const parsed = schema.safeParse(Object.fromEntries(q));
    const p = parsed.success ? parsed.data : schema.parse({});
    const page = C.listProducts(s, p);
    return {
      query: { q: p.q ?? "", category: p.category ?? "", filter: p.filter },
      initialItems: page.items.map(toProductView),
      initialNext: page.next,
      stats: C.productStats(s),
      cutoutEnabled: false,
    };
  },

  templates: (s) => ({ templates: C.listTemplates(s, me(s)).map(toTemplateRowView), isAdmin: me(s).role === "admin" }),

  assets: (s, q) => {
    const raw = Object.fromEntries(q);
    const schema = assetQuerySchema.omit({ cursor: true });
    const parsed = schema.safeParse(raw);
    const p = parsed.success ? parsed.data : schema.parse({});
    const { items, next } = listAssets(s, {
      userId: raw.scope === "mine" ? s.data.meId : undefined,
      tool: p.tool,
      media: "all",
      q: p.q,
      pickedOnly: p.picked === "1",
    });
    const filters: AssetFilters = { scope: raw.scope==="mine"?"mine":"team", tool: p.tool ?? "", q: p.q ?? "", picked: p.picked === "1" };
    return { filters, initialItems: items.map((a) => toAssetView(a, s.data.meId)), initialNext: next, presets: EXPORT_PRESETS };
  },

  tasks: (s) => {
    const meId = s.data.meId;
    return { tasks: tasksWhere(s, (t) => t.userId === meId, 100).map(taskView) };
  },

  batches: (s) => ({ batches: listBatches(s).map(toBatchSummaryView) }),

  "batch-new": (s, q) => ({
    products: activeProducts(s),
    templates: templates(s),
    models: modelViews(s, ALL_TOOLS),
    workflows: listWorkflows(s).map(toWorkflowView),
    initialWorkflowId: q.get("workflow") ?? undefined,
    balance: me(s).creditBalance,
    maxImages: MAX_BATCH_IMAGES,
  }),

  batch: (s, q) => {
    const batch = ownBatch(s, needId(q, "批次不存在"));
    const list = tasksWhere(s, (t) => t.batchId === batch.id);
    const ids = new Set(batchTemplateIds(batch));
    const view = buildBatchView(
      batch,
      list,
      s.data.products.filter((p) => batch.productIds.includes(p.id)),
      s.data.templates.filter((t) => ids.has(t.id)),
      batch.workflow ? s.data.models : [],
    );
    // 演示站特有的失败原因说明
    for (const c of Object.values(view.cells)) {
      const t = c.task && list.find((x) => x.id === c.task!.id);
      if (t) c.task = taskView(t);
    }
    return { initial: view, presets: EXPORT_PRESETS };
  },

  canvases: (s, q) => ({
    canvases: listCanvases(s).map((c) => ({ ...c, updatedAt: c.updatedAt.toISOString() })),
    workflows: listWorkflows(s).map(toWorkflowView),
    tab: q.get("tab") === "workflows" ? "workflows" : "mine",
    isAdmin: me(s).role === "admin",
  }),

  canvas: (s, q) => {
    const canvas = ownCanvas(s, needId(q, "画布不存在"));
    const history = canvasTaskIds(s, canvas.id);
    const nodes = canvas.graph.nodes.map((n) => {
      const ran = history.get(n.id);
      if (!isGenKind(n.type) || !ran) return n;
      const own = Array.isArray(n.data.taskIds) ? (n.data.taskIds as string[]) : [];
      const missing = ran.filter((t) => !own.includes(t));
      if (missing.length === 0) return n;
      return { ...n, data: { ...n.data, taskIds: [...own, ...missing].slice(-MAX_HISTORY), cursor: undefined } };
    });
    const flows = s.data.workflows.filter(w => w.canvasId === canvas.id && w.userId === s.data.meId);
    const wf = flows.find(w => !w.scope);
    return {
      canvas: { id: canvas.id, name: canvas.name, graph: { ...canvas.graph, nodes } },
      products: products(s),
      templates: C.allTemplates(s).map((t) => ({ ...toTemplateView(t), prompt: t.prompt })),
      models: modelViews(s, ALL_TOOLS),
      presets: EXPORT_PRESETS,
      groupWorkflows: flows.filter(w => w.scope),
      workflow: wf
        ? { id: wf.id, name: wf.name, description: wf.description, version: wf.version, form: wf.form as WorkflowForm, graph: wf.graph }
        : null,
    };
  },

  // 对应 apps/web/src/app/(app)/edit/page.tsx
  edit: async (s, q) => {
    const src = q.get("src") ?? undefined;
    const ref = parseEditSource(src);
    const source = ref ? await loadEditSource(s, ref) : null;
    const meId = s.data.meId;
    const recent = source
      ? []
      : tasksWhere(s, (t) => t.userId === meId)
          .flatMap((t) => t.results.filter((r) => r.type === "image" && r.storageKey))
          .sort(byCreatedDesc)
          .slice(0, 18)
          .map((r) => ({ id: r.id, url: fileUrl(r.storageKey)!, width: r.width ?? 0, height: r.height ?? 0 }));
    return {
      src: src ?? "",
      source,
      missing: !!src && !source,
      history: source?.kind === "result" ? loadEditHistory(s, source.id) : null,
      models: modelViews(s, ["edit"]),
      recent,
    };
  },

  layouts: (s) => ({ layouts: listLayouts(s).map(toLayoutSummaryView) }),

  layout: (s, q) => {
    const layout = getLayout(s, needId(q, "排版不存在或已被删除"));
    const author = s.data.users.find((u) => u.id === layout.userId);
    const sampleKey = layout.sample.resultId ? s.data.results.find((r) => r.id === layout.sample.resultId)?.storageKey : undefined;
    return {
      layout: {
        id: layout.id,
        name: layout.name,
        doc: layout.doc,
        sample: layout.sample,
        sampleMainUrl: fileUrl(sampleKey),
        canEdit: canEditLayout(s, layout),
        author: author?.name ?? "",
      },
      products: products(s),
      fonts: docFonts(layout.doc as LayoutDoc),
    };
  },

  admin: (s, q) => {
    const user = me(s);
    if (user.role !== "admin") throw new HttpError(403, "需要管理员权限");
    const t = q.get("tab");
    const usage = usageOverview(s);
    return {
      tab: t === "members" || t === "models" || t === "tokens" ? t : "overview",
      initialChannelId: q.get("channel") ?? undefined,
      selfId: user.id,
      origin: self.location.origin,
      usage: { ...usage, since: usage.since.toISOString() },
      members: listMembers(s).map((m) => ({ ...m, lastLoginAt: m.lastLoginAt?.toISOString() ?? null })),
      providerName: s.data.admin.providerName,
      channels: s.data.admin.channels,
      stats: t === "models" ? channelStats(s) : [],
      protocols: s.data.admin.protocols,
      // 演示站不保存 Key，「加密密钥」视为已配置，不显示配置提示
      secretReady: true,
      envChannel: s.data.admin.envChannel,
      mockVisible: s.data.admin.mockVisible,
      tokens: t === "tokens" ? adminTokens(s) : [],
      myTokens: t === "tokens" ? myTokens(s) : [],
      demo: true,
    };
  },

  developer: (s, q) => {
    const user = me(s);
    const isAdmin = user.role === "admin";
    const t = q.get("tab");
    const tab = t === "docs" || t === "mcp" ? t : "tokens";
    const origin = self.location.origin;
    return {
      tab,
      isAdmin,
      adminSubtitle: isAdmin ? `${listMembers(s).filter(m => !m.disabled).length} 位活跃成员 · ${s.data.admin.channels.filter(c => c.enabled).length} 条渠道 · ${s.data.admin.channels.reduce((n,c) => n + (c.enabled ? c.models.filter(m => m.enabled).length : 0), 0)} 个在线模型` : undefined,
      playground: tab === "docs" ? {
        products: activeProducts(s).map(({ id, sku, name, imageUrl }) => ({ id, sku, name, imageUrl })),
        templates: activeTemplates(s).map(({ id, name, tool }) => ({ id, name, tool })),
        models: modelViews(s, ["scene", "white_bg", "video"]),
      } : undefined,
      counts: isAdmin ? { channels: s.data.admin.channels.length, members: s.data.users.length } : undefined,
      origin,
      tokens: tab === "tokens" ? myTokens(s) : [],
      spec: tab === "docs" ? buildOpenApi(origin) : null,
      demo: true,
    };
  },
};

export function loadPage(s: DemoState, name: string, q: URLSearchParams): unknown | Promise<unknown> {
  const loader = (loaders as Record<string, Loader<PageName> | undefined>)[name];
  if (!loader) throw new HttpError(404, "页面不存在");
  return loader(s, q);
}
