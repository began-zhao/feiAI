/**
 * 开放接口 /api/v1 的 OpenAPI 3.1 文档。
 *
 * 请求体直接由校验用的 zod schema 生成（和接口实际的校验保持一致），返回结构手写。
 * 纯函数、不访问数据库：网页的接口文档页、/api/v1/openapi.json、演示站共用。
 *
 * 兼容约定：已经发布的字段不改名、不删除、不改类型，只能新增；要做不兼容的修改就开 /api/v2。
 */
import { z } from "zod";
import { publicAudioRequest, filmRequest, createBatchSchema, createEditSchema, createTaskSchema, createWorkflowBatchSchema } from "../validation";

export const API_VERSION = "1.1.0";

type Json = Record<string, unknown>;

/** zod → JSON Schema，去掉 OpenAPI 里用不到的噪音（$schema、uuid 的正则），按路径补上说明。 */
function fromZod(schema: z.ZodType, docs: Record<string, string> = {}): Json {
  const out = z.toJSONSchema(schema, { io: "input" }) as Json;
  delete out.$schema;
  const walk = (node: unknown, path: string) => {
    if (!node || typeof node !== "object") return;
    const n = node as Json;
    if (n.format === "uuid") delete n.pattern;
    if (path && docs[path] && !n.description) n.description = docs[path];
    const props = n.properties as Record<string, unknown> | undefined;
    if (props) for (const [k, v] of Object.entries(props)) walk(v, path ? `${path}.${k}` : k);
    if (n.items) walk(n.items, path);
    for (const key of ["anyOf", "oneOf", "allOf"] as const) {
      const list = n[key];
      if (Array.isArray(list)) for (const v of list) walk(v, path);
    }
  };
  walk(out, "");
  return out;
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const str = (description: string, extra: Json = {}) => ({ type: "string", description, ...extra });
const nullable = (schema: Json) => ({ ...schema, type: [schema.type as string, "null"] });
const int = (description: string) => ({ type: "integer", description });
const obj = (properties: Record<string, unknown>, required = Object.keys(properties), description?: string): Json => ({
  type: "object",
  ...(description ? { description } : {}),
  properties,
  required,
});
const iso = (description: string) => ({ type: "string", format: "date-time", description });
const uuid = (description: string) => ({ type: "string", format: "uuid", description });

const RATIOS = ["1:1", "3:4", "9:16", "16:9"];
const TASK_STATUS = ["blocked", "queued", "running", "succeeded", "failed", "canceled"];
const EDIT_OPS = ["cutout", "erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text"];

const TASK_DOCS: Record<string, string> = {
  tool: "工具：scene 场景图（需要商品 + 模板）、white_bg 白底图（需要商品）、free 自由生成（只用描述）、video 图生视频",
  providerId: "模型所在的渠道，见 GET /models 的 providerId",
  modelId: "模型 id，见 GET /models 的 modelId；必须支持所选工具",
  productId: "商品 id（scene、white_bg 必填；video 不传 firstFrame 时用商品原图做首帧）",
  templateId: "场景模板 id（scene 必填），见 GET /templates",
  userPrompt: "补充描述，会和商品信息、模板拼成最终提示词；free 时就是完整描述",
  aspectRatio: "画面比例",
  count: "生成几张（视频固定 1 个）",
  duration: "视频时长（秒），默认 5",
  audio: "视频是否让模型配上声音",
  firstFrame: "视频首帧：作品库里的结果（kind=result）或自己上传的图（kind=upload，见 POST /uploads）",
  "firstFrame.kind": "result：任务结果；upload：上传的图",
  "firstFrame.id": "结果 id 或上传 id",
};

const EDIT_DOCS: Record<string, string> = {
  source: "要编辑的图",
  "source.kind": "result：任务结果（会记入编辑记录）；upload：上传的图；product：商品图",
  "source.id": "结果 id、上传 id 或商品 id",
  "source.image": "kind=product 时编辑原图（original，默认）还是透明图（cutout）",
  op: "操作：cutout 抠图（本机模型，不扣额度）、erase 消除、inpaint 局部重绘、outpaint 扩图、upscale 高清放大、instruct 指令编辑、remove_text 去文字。模型能做哪些操作见 GET /models 的 editOps",
  providerId: "渠道 id",
  modelId: "模型 id；必须勾选了「图片编辑」并支持这个操作",
  prompt: "inpaint、instruct 必填（要改成什么）；outpaint 可选（扩出来的部分画什么）；其他操作忽略",
  count: "生成几张（只有 inpaint、outpaint、instruct 支持多张）",
  expand: "outpaint 必填：四个方向各扩原图边长的多少（0–1），至少一个方向大于 0",
  scale: "upscale 的倍数：2、3、4，默认 2",
  mask: "erase、inpaint 必填：base64 编码的 PNG（可以带 data:image/png;base64, 前缀），和原图同样大小，白色是要修改的区域",
};

const MATRIX_DOCS: Record<string, string> = {
  name: "批次名称",
  tool: "scene 场景图或 white_bg 白底图",
  providerId: "渠道 id",
  modelId: "模型 id",
  productIds: "商品 id（最多 100 个，不能是已归档的）",
  templateIds: "模板 id（最多 12 个）",
  aspectRatio: "画面比例",
  countPerItem: "每个商品 × 模板生成几张",
  userPrompt: "所有任务共用的补充描述",
};

const WORKFLOW_DOCS: Record<string, string> = {
  kind: "固定为 workflow",
  name: "批次名称",
  workflowId: "工作流 id，见 GET /workflows",
  productIds: "商品 id（最多 100 个）",
  values: "工作流参数，key 是 GET /workflows 返回的 fields[].id；不传的用默认值",
};

const editBody = createEditSchema.safeExtend({ mask: z.string().optional() });

function schemas(): Record<string, Json> {
  return {
    Error: obj(
      {
        error: obj({
          code: {
            type: "string",
            enum: ["unauthorized", "forbidden", "not_found", "invalid_request", "insufficient_credits", "conflict", "rate_limited", "internal"],
            description: "错误类型，程序判断用",
          },
          message: str("给人看的说明（中文）"),
        }),
      },
      ["error"],
    ),
    User: obj({
      id: uuid("用户 id"),
      name: str("姓名"),
      email: str("邮箱"),
      role: { type: "string", enum: ["admin", "member"] },
      credits: int("剩余额度（点）"),
    }),
    Model: obj({
      providerId: str("渠道 id"),
      providerName: str("渠道名称"),
      modelId: str("模型 id"),
      name: str("显示名称"),
      tools: { type: "array", items: { type: "string", enum: ["scene", "white_bg", "free", "video", "edit"] }, description: "能用在哪些工具上" },
      creditsPerImage: int("每张图的额度；视频模型是每秒的额度"),
      supportsReference: { type: "boolean", description: "是否支持参考图（商品图）" },
      editOps: { type: "array", items: { type: "string", enum: EDIT_OPS }, description: "能做的编辑操作（勾选了图片编辑时）" },
    }),
    Template: obj({
      id: uuid("模板 id"),
      tool: { type: "string", enum: ["scene", "white_bg"] },
      name: str("名称"),
      prompt: str("场景描述"),
      coverUrl: nullable(str("封面图地址")),
    }),
    Product: obj({
      id: uuid("商品 id"),
      sku: str("SKU"),
      name: str("名称"),
      category: nullable(str("类目")),
      sellingPoints: { type: "array", items: { type: "string" }, description: "卖点" },
      imageUrl: nullable(str("原图地址")),
      cutoutUrl: nullable(str("透明图地址")),
      cutoutStatus: { type: "string", enum: ["none", "pending", "running", "done", "failed", "manual"], description: "透明图状态" },
      archived: { type: "boolean", description: "是否已归档" },
      updatedAt: iso("最后修改时间"),
    }),
    Workflow: obj({
      scope: {type:"string",enum:["canvas","group"],description:"整张画布或独立分组"},
      id: uuid("工作流 id"),
      name: str("名称"),
      description: str("说明"),
      version: int("版本号"),
      author: str("发布者"),
      fields: {
        type: "array",
        description: "可调参数",
        items: obj({
          id: str("参数 id（批量时 values 的 key）"),
          key: { type: "string", enum: ["text", "templateId", "prompt", "modelKey", "ratio", "count", "duration"] },
          label: str("名称"),
          default: { type: ["string", "number", "null"], description: "默认值" },
        }),
      },
      outputs: { type: "array", description: "每个商品产出的图", items: obj({ node: str("输出节点 id"), label: str("名称") }) },
      updatedAt: iso("最后更新时间"),
    }),
    Upload: obj({
      id: uuid("上传 id（firstFrame、编辑的 source 里用）"),
      url: str("文件地址"),
      mime: str("文件类型"),
      width: nullable(int("宽")),
      height: nullable(int("高")),
    }),
    Result: obj({
      id: uuid("结果 id（编辑、视频首帧可以引用）"),
      index: int("第几张（从 0 开始）"),
      type: { type: "string", enum: ["image", "video", "audio", "text"] },
      url: nullable(str("文件地址，下载时同样带上 Bearer token")),
      mime: nullable(str("文件类型")),
      width: nullable(int("宽")),
      height: nullable(int("高")),
      posterUrl: nullable(str("视频封面")),
      durationMs: nullable(int("视频时长（毫秒）")),
      text: nullable(str("文本结果")),
    }),
    Task: obj({
      id: uuid("任务 id"),
      status: {
        type: "string",
        enum: TASK_STATUS,
        description: "blocked 等上游（画布、工作流）· queued 排队 · running 生成中 · succeeded 成功 · failed 失败（额度已退回）· canceled 已取消",
      },
      tool: { type: "string", enum: ["scene", "white_bg", "free", "video", "edit", "model", "copy"] },
      provider: str("渠道 id"),
      model: str("模型 id"),
      cost: int("预扣的额度；失败会全额退回"),
      count: int("张数"),
      aspectRatio: nullable({ type: "string", enum: RATIOS, description: "比例（编辑任务跟着原图，为 null）" }),
      duration: nullable(int("视频时长（秒）")),
      prompt: nullable(str("补充描述")),
      productId: nullable(uuid("商品 id")),
      templateId: nullable(uuid("模板 id")),
      batchId: nullable(uuid("所属批次")),
      edit: nullable({
        ...obj({
          op: { type: "string", enum: EDIT_OPS },
          sourceResultId: nullable(uuid("在哪张结果上编辑的（原图是上传图或商品图时为 null）")),
          scale: nullable(int("放大倍数")),
          expand: nullable(obj({ top: { type: "number" }, bottom: { type: "number" }, left: { type: "number" }, right: { type: "number" } })),
        }),
        description: "图片编辑参数（不是编辑任务时为 null）",
      }),
      error: nullable({
        ...obj({ code: str("错误码"), message: str("供应商或系统给的原因"), label: str("给人看的分类说明") }),
        description: "失败原因（status=failed 时）",
      }),
      createdAt: iso("提交时间"),
      startedAt: nullable(iso("开始时间")),
      finishedAt: nullable(iso("结束时间")),
      results: { type: "array", items: ref("Result"), description: "结果，成功后才有" },
    }),
    BatchCreated: obj({ id: uuid("批次 id"), name: str("名称"), kind: { type: "string", enum: ["matrix", "workflow"] }, createdAt: iso("创建时间") }),
    Batch: obj({
      id: uuid("批次 id"),
      name: str("名称"),
      kind: { type: "string", enum: ["matrix", "workflow"] },
      createdAt: iso("创建时间"),
      productIds: { type: "array", items: { type: "string", format: "uuid" } },
      progress: obj({
        total: int("任务总数"),
        waiting: int("排队、等上游"),
        running: int("生成中"),
        succeeded: int("成功"),
        failed: int("失败、取消"),
        done: { type: "boolean", description: "是否全部结束" },
      }),
      tasks: { type: "array", items: ref("Task") },
    }),
    CreateTask: fromZod(createTaskSchema, TASK_DOCS),
    CreateEdit: fromZod(editBody, EDIT_DOCS),
    CreateMatrixBatch: fromZod(createBatchSchema, MATRIX_DOCS),
    CreateWorkflowBatch: fromZod(createWorkflowBatchSchema, WORKFLOW_DOCS),
  };
}

const errors = (...codes: number[]) =>
  Object.fromEntries(
    codes.map((c) => [
      String(c),
      {
        description:
          {
            400: "参数不对",
            401: "没带 Token、Token 无效、过期或被吊销",
            402: "额度不足",
            403: "账号已停用",
            404: "不存在或无权访问",
            409: "冲突",
            503: "高清合成服务离线",
            415: "请求体格式不对",
            429: "请求太频繁（每个 Token 每分钟 300 次）",
          }[c] ?? "错误",
        content: { "application/json": { schema: ref("Error") } },
      },
    ]),
  );

const ok = (description: string, schema: Json, example?: unknown, status = "200") => ({
  [status]: { description, content: { "application/json": { schema, ...(example ? { example } : {}) } } },
});

const query = (name: string, description: string, schema: Json, required = false) => ({ name, in: "query", required, description, schema });
const path = (name: string, description: string) => ({ name, in: "path", required: true, description, schema: { type: "string", format: "uuid" } });

const EX_TASK = {
  id: "7b1c2f0e-1a2b-4c3d-8e9f-0a1b2c3d4e5f",
  status: "succeeded",
  tool: "scene",
  provider: "volcengine",
  model: "doubao-seedream-4-0-250828",
  cost: 20,
  count: 2,
  aspectRatio: "3:4",
  duration: null,
  prompt: "清晨的木质桌面，柔和侧光",
  productId: "3f6a8d2c-5b4e-4a1f-9c7d-2e8b6a4f1c3d",
  templateId: "9d2e4f6a-8b1c-4d3e-a5f7-6c8b0a2d4e6f",
  batchId: null,
  edit: null,
  error: null,
  createdAt: "2026-12-10T08:00:00.000Z",
  startedAt: "2026-12-10T08:00:01.000Z",
  finishedAt: "2026-12-10T08:00:19.000Z",
  results: [
    {
      id: "c4e6a8b0-2d4f-4a6c-8e0a-2b4d6f8a0c2e",
      index: 0,
      type: "image",
      url: "https://feiai.example.com/api/v1/files/results/7b1c…/0.png",
      mime: "image/png",
      width: 1728,
      height: 2304,
      posterUrl: null,
      durationMs: null,
      text: null,
    },
  ],
};

/** 完整的 OpenAPI 文档。serverUrl：站点根地址（不带 /api/v1），为空时用相对地址。 */
export function buildOpenApi(serverUrl = ""): Json {
  const base = `${serverUrl.replace(/\/+$/, "")}/api/v1`;
  return {
    openapi: "3.1.0",
    info: {
      title: "feiAI 开放接口",
      version: API_VERSION,
      description: [
        "用个人 API Token 调用 feiAI：生成商品图、编辑图片、批量生产、查任务和下载结果。",
        "",
        "- **认证**：请求头 `Authorization: Bearer <token>`。Token 在「账号菜单 → API 与 MCP」里创建，明文只显示一次。",
        "- **额度**：用 Token 发起的任务记在 Token 主人名下，扣主人的额度；失败的任务全额退回。",
        "- **异步**：提交生成、编辑后立即返回排队中的任务。用 `GET /tasks/{id}?wait=30` 长轮询等结果，不用频繁请求。",
        "- **文件**：返回的 `url` 都指向 `/api/v1/files/…`，下载时同样要带 Token。",
        "- **限流**：每个 Token 每分钟 300 次请求，超出返回 429 和 `Retry-After`。",
        "- **错误**：统一是 `{ \"error\": { \"code\", \"message\" } }`，按 `code` 判断类型。",
      ].join("\n"),
    },
    servers: [{ url: base }],
    security: [{ bearer: [] }],
    tags: [
      { name: "账号", description: "Token 主人和额度" },
      { name: "素材", description: "模型、模板、商品、工作流、上传" },
      { name: "生成", description: "提交生成和编辑，查任务" },
      { name: "批量", description: "批量生产" },
      { name: "文件", description: "下载结果" },
    ],
    paths: {
      "/products/{id}/references":{
        get:{tags:["素材"],operationId:"listProductReferences",summary:"列出商品已确认角度",parameters:[path("id","商品 ID")],
          responses:{...ok("参考图",obj({items:{type:"array",items:obj({id:str("参考图 ID"),angle:str("角度"),url:str("文件地址"),result:str("已确认结果")},["id","angle","url"])}})),...errors(400,401)}},
        post:{tags:["素材"],operationId:"addProductReference",summary:"添加实拍图或已核对的商品结果",parameters:[path("id","商品 ID")],
          requestBody:{required:true,content:{"multipart/form-data":{schema:obj({angle:{type:"string",enum:["正面","侧面","45°","俯视","特写"]},image:{type:"string",format:"binary"},result:str("当前商品的结果 ID"),confirmed:str("使用结果须显式传 yes")},["angle"])}}},
          responses:{...ok("已加入",obj({ok:{type:"boolean"}}),undefined,"201"),...errors(400,401,404)}},
        delete:{tags:["素材"],operationId:"removeProductReference",summary:"移除商品参考图",parameters:[path("id","商品 ID"),query("ref","参考图 ID",{type:"string",format:"uuid"},true)],responses:{...ok("已移除",obj({ok:{type:"boolean"}})),...errors(400,401)}}
      },
      "/batches/retouch":{post:{tags:["批量"],operationId:"groupRetouchResults",summary:"将已完成精修任务归入选图批次",
        requestBody:{required:true,content:{"application/json":{schema:obj({name:str("批次名称",{maxLength:80}),ids:{type:"array",items:{type:"string",format:"uuid"},minItems:1,maxItems:100}})}}},
        responses:{...ok("批次",obj({id:str("批次 ID")}),undefined,"201"),...errors(400,401)}}},
      "/edits/local":{post:{tags:["素材"],operationId:"saveLocalImages",summary:"保存已在本地处理的图片",
        requestBody:{required:true,content:{"multipart/form-data":{schema:obj({body:str("JSON 字符串，包含 source 和 step，另可提供 replacement"),file:{type:"array",items:{type:"string",format:"binary"},maxItems:36}})}}},
        responses:{...ok("已保存",obj({task:ref("Task")}),undefined,"201"),...errors(400,401,404)}}},
      "/audio": {
        get: { tags: ["素材"], operationId: "audioOptions", summary: "音频模型、内置音色与当前点数",
          responses: { ...ok("可用能力", obj({ model: nullable(str("配音模型")), voices: {type:"array", items:str("内置音色")},
            price: int("每百字点数"), expressive: {type:"boolean"}, sounds: {type:"object", description:"配乐和音效分别提供 model、price、minSeconds 或 video"}, asr: {type:"object", description:"字幕模型 model 与每段点数 price"} }, ["model","voices","price","sounds"])), ...errors(401) } },
        post: { tags: ["生成"], operationId: "generateAudio", summary: "生成内置配音、配乐、音效或识别字幕",
          requestBody: {required:true,content:{"application/json":{schema:fromZod(publicAudioRequest, {
            requestId:"重试时使用同一 UUID，避免重复扣点", cost:"按 GET /audio 报价确认点数", text:"口播或声音描述，识别时填字幕识别",
            voice:"配音仅可用内置音色，其他用途传空字符串", source:"字幕必填音视频结果 ID，百炼音效可选视频结果 ID（从开头截取无声片段）",
            seconds:"配乐、音效必填，音效最长 6 秒，百炼配乐至少 10 秒", pitch:"音高半音数，需 Worker 支持 FFmpeg",
          })}}},
          responses:{...ok("用 GET /tasks/{id} 查询",obj({id:uuid("任务 ID")}),undefined,"201"),...errors(400,401,402,403,404,409)} },
      },
      "/films": {post:{tags:["生成"],operationId:"renderFilm",summary:"合成本人已保存的成片节点，返回高清 MP4 任务",
        requestBody:{required:true,content:{"application/json":{schema:fromZod(filmRequest,{canvas:"本人画布 ID",node:"成片节点 ID"})}}},
        responses:{...ok("用 GET /tasks/{id} 查询",obj({id:uuid("任务 ID")}),undefined,"201"),...errors(400,401,404,409,503)}}},
      "/media/local":{post:{tags:["素材"],operationId:"saveRecording",summary:"保存视频派生版本、音频或成片",
        requestBody:{required:true,content:{"multipart/form-data":{schema:obj({body:str("JSON 字符串，from 和 to 单位为秒。operation 为片段截取、画面裁切、视频静音或提取原声时须传源视频结果 ID source。音频导入和成片合成使用 from=0，省略 source，成片需提供素材结果 ID 数组 sources。"),file:{type:"string",format:"binary",description:"WebM，最长 120 秒，最大 60 MB"}})}}},
        responses:{...ok("已保存",obj({task:ref("Task")}),undefined,"201"),...errors(400,401,404)}}},
      "/me": {
        get: {
          tags: ["账号"],
          operationId: "getMe",
          summary: "当前账号",
          description: "Token 主人的信息和剩余额度。可以用来检查 Token 是否可用。",
          responses: {
            ...ok("账号信息", obj({ user: ref("User") }), {
              user: { id: "5a7c9e1b-3d5f-4b7d-9f1b-3d5f7b9d1f3a", name: "王小明", email: "wang@example.com", role: "member", credits: 1200 },
            }),
            ...errors(401),
          },
        },
      },
      "/models": {
        get: {
          tags: ["素材"],
          operationId: "listModels",
          summary: "可用模型",
          description: "管理员在后台启用的模型。提交任务时用 providerId + modelId 指定模型。",
          parameters: [query("tool", "只返回能用在这个工具上的模型", { type: "string", enum: ["scene", "white_bg", "free", "video", "edit"] })],
          responses: { ...ok("模型列表", obj({ models: { type: "array", items: ref("Model") } })), ...errors(400, 401) },
        },
      },
      "/templates": {
        get: {
          tags: ["素材"],
          operationId: "listTemplates",
          summary: "场景模板",
          description: "团队的场景模板（不含已归档的）。",
          parameters: [query("tool", "按工具筛选", { type: "string", enum: ["scene", "white_bg"] })],
          responses: { ...ok("模板列表", obj({ templates: { type: "array", items: ref("Template") } })), ...errors(400, 401) },
        },
      },
      "/products": {
        get: {
          tags: ["素材"],
          operationId: "listProducts",
          summary: "搜索商品",
          description: "团队共享的商品库，按更新时间倒序。`next` 不为空时用 `cursor=next` 取下一页。",
          parameters: [
            query("q", "按 SKU 或名称搜索", { type: "string" }),
            query("category", "类目", { type: "string" }),
            query("archived", "true 时只看已归档的", { type: "boolean" }),
            query("limit", "每页数量（1–200，默认 50）", { type: "integer", minimum: 1, maximum: 200 }),
            query("cursor", "翻页游标", { type: "string" }),
          ],
          responses: {
            ...ok("商品列表", obj({ products: { type: "array", items: ref("Product") }, next: nullable(str("下一页游标")) })),
            ...errors(400, 401),
          },
        },
      },
      "/products/{id}": {
        get: {
          tags: ["素材"],
          operationId: "getProduct",
          summary: "商品详情",
          parameters: [path("id", "商品 id")],
          responses: { ...ok("商品", obj({ product: ref("Product") })), ...errors(400, 401, 404) },
        },
      },
      "/workflows": {
        get: {
          tags: ["素材"],
          operationId: "listWorkflows",
          summary: "工作流",
          description: "整张画布和各分组独立发布、独立更新版本。批量生产时按工作流 id 引用。",
          responses: { ...ok("工作流列表", obj({ workflows: { type: "array", items: ref("Workflow") } })), ...errors(401) },
        },
      },
      "/uploads": {
        post: {
          tags: ["素材"],
          operationId: "createUpload",
          summary: "上传图片",
          description: "上传一张图（PNG / JPG / WebP，最大 10MB），之后可以作为视频首帧或编辑的原图。",
          requestBody: {
            required: true,
            content: {
              "multipart/form-data": {
                schema: obj({ file: { type: "string", format: "binary", description: "图片文件" } }),
              },
            },
          },
          responses: { ...ok("已上传", obj({ upload: ref("Upload") }), undefined, "201"), ...errors(400, 401, 415) },
        },
      },
      "/tasks": {
        get: {
          tags: ["生成"],
          operationId: "listTasks",
          summary: "我的任务",
          description: "最新的在前，包含网页上、批量和画布里发起的任务。`next` 不为空时用 `before=next` 取更早的。",
          parameters: [
            query("limit", "数量（1–100，默认 20）", { type: "integer", minimum: 1, maximum: 100 }),
            query("status", "按状态筛选", { type: "string", enum: TASK_STATUS }),
            query("batchId", "只看某个批次", { type: "string", format: "uuid" }),
            query("before", "取这个时间之前提交的任务（上一页的 next）", { type: "string", format: "date-time" }),
          ],
          responses: {
            ...ok("任务列表", obj({ tasks: { type: "array", items: ref("Task") }, next: nullable(str("下一页的 before")) })),
            ...errors(400, 401),
          },
        },
        post: {
          tags: ["生成"],
          operationId: "createTask",
          summary: "提交生成",
          description: "场景图、白底图、自由生成或图生视频。预扣额度后立即返回排队中的任务。",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: ref("CreateTask"),
                example: {
                  tool: "scene",
                  providerId: "volcengine",
                  modelId: "doubao-seedream-4-0-250828",
                  productId: "3f6a8d2c-5b4e-4a1f-9c7d-2e8b6a4f1c3d",
                  templateId: "9d2e4f6a-8b1c-4d3e-a5f7-6c8b0a2d4e6f",
                  userPrompt: "清晨的木质桌面，柔和侧光",
                  aspectRatio: "3:4",
                  count: 2,
                },
              },
            },
          },
          responses: {
            ...ok("已提交", obj({ task: ref("Task") }), { task: { ...EX_TASK, status: "queued", startedAt: null, finishedAt: null, results: [] } }, "201"),
            ...errors(400, 401, 402, 404, 415),
          },
        },
      },
      "/tasks/{id}": {
        get: {
          tags: ["生成"],
          operationId: "getTask",
          summary: "查任务",
          description: "带 `wait=N` 时长轮询：任务没结束就最多等 N 秒，一结束立即返回。返回时任务可能仍在进行，看 `status` 判断，没结束就再请求一次。",
          parameters: [path("id", "任务 id"), query("wait", "最多等几秒（0–30，默认 0）", { type: "integer", minimum: 0, maximum: 30 })],
          responses: { ...ok("任务", obj({ task: ref("Task") }), { task: EX_TASK }), ...errors(400, 401, 404) },
        },
      },
      "/edits": {
        post: {
          tags: ["生成"],
          operationId: "createEdit",
          summary: "提交图片编辑",
          description:
            "在一张图上做抠图、消除、局部重绘、扩图、放大、指令编辑或去文字。原图是任务结果时，新任务会接在它的编辑记录里。\n\n也可以用 multipart/form-data：`body` 字段放参数 JSON，`mask` 字段放蒙版 PNG 文件。",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: ref("CreateEdit"),
                example: {
                  source: { kind: "result", id: "c4e6a8b0-2d4f-4a6c-8e0a-2b4d6f8a0c2e" },
                  op: "outpaint",
                  providerId: "2b7d4e9a-6c1f-4a3e-8b5d-0f9e7c6a4b2d",
                  modelId: "gpt-image-1",
                  expand: { top: 0, bottom: 0, left: 0.25, right: 0.25 },
                  count: 1,
                },
              },
              "multipart/form-data": {
                schema: obj(
                  {
                    body: { type: "string", description: "参数 JSON（同 CreateEdit，不含 mask）" },
                    mask: { type: "string", format: "binary", description: "蒙版 PNG" },
                  },
                  ["body"],
                ),
              },
            },
          },
          responses: { ...ok("已提交", obj({ task: ref("Task") }), undefined, "201"), ...errors(400, 401, 402, 404, 415) },
        },
      },
      "/batches": {
        post: {
          tags: ["批量"],
          operationId: "createBatch",
          summary: "批量生产",
          description:
            "两种批次：商品 × 模板矩阵，或用工作流（`kind: \"workflow\"`，每个商品把整张图跑一遍）。额度一次性预扣，不够时一个任务都不会创建；单个批次最多 400 张图。",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { oneOf: [ref("CreateMatrixBatch"), ref("CreateWorkflowBatch")] },
                example: {
                  name: "双十二主图",
                  tool: "scene",
                  providerId: "volcengine",
                  modelId: "doubao-seedream-4-0-250828",
                  productIds: ["3f6a8d2c-5b4e-4a1f-9c7d-2e8b6a4f1c3d"],
                  templateIds: ["9d2e4f6a-8b1c-4d3e-a5f7-6c8b0a2d4e6f"],
                  aspectRatio: "1:1",
                  countPerItem: 2,
                },
              },
            },
          },
          responses: { ...ok("已创建", obj({ batch: ref("BatchCreated") }), undefined, "201"), ...errors(400, 401, 402, 404, 415) },
        },
      },
      "/batches/{id}": {
        get: {
          tags: ["批量"],
          operationId: "getBatch",
          summary: "批次进度",
          description: "进度统计和全部任务（含重跑的）。`progress.done` 为 true 表示全部结束。",
          parameters: [path("id", "批次 id")],
          responses: { ...ok("批次", obj({ batch: ref("Batch") })), ...errors(400, 401, 404) },
        },
      },
      "/files/{key}": {
        get: {
          tags: ["文件"],
          operationId: "getFile",
          summary: "下载文件",
          description: "任务结果、上传图、商品图的 `url` 都指向这里。支持 Range 请求。",
          parameters: [{ name: "key", in: "path", required: true, description: "文件路径（直接用返回的 url 即可）", schema: { type: "string" } }],
          responses: {
            "200": { description: "文件内容", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
            ...errors(400, 401, 404),
          },
        },
      },
    },
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "个人 API Token（feiai_ 开头）" } },
      schemas: schemas(),
    },
  };
}
