/**
 * feiAI 的 MCP Server：把开放接口包装成 AI 助手能直接调用的工具。
 *
 * 两种运行方式共用这里的工具定义：
 * - 本机 stdio（src/cli.ts）：额外提供读写本地文件的 upload_image、download_file；
 * - Web 应用的 /api/mcp（Streamable HTTP）：不碰本地文件，只有远程能做的工具。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FeiaiApiError, isTerminal, type ApiModel, type ApiTask, type FeiaiClient } from "./client";

export const SERVER_NAME = "feiai";
export const SERVER_VERSION = "0.1.0";

/** 本机文件读写（只有 stdio 模式提供）。 */
export interface LocalFiles {
  read(path: string): Promise<{ data: Uint8Array; name: string }>;
  /** 写到 path；path 是已存在的目录时用 fileName 放进去。返回实际写入的路径 */
  write(path: string, fileName: string, data: Uint8Array): Promise<string>;
}

export interface ServerOptions {
  client: FeiaiClient;
  localFiles?: LocalFiles;
  /** 生成、编辑默认等多久（秒） */
  defaultWaitS?: number;
}

const INSTRUCTIONS = `feiAI 是团队内部的电商 AI 作图平台。常见流程：
1. search_products 找到商品（SKU 或名称），list_templates 选场景模板；
2. generate 提交生成（scene 场景图需要商品 + 模板，white_bg 白底图需要商品，free 只用描述），默认会等到出图；
3. 对结果用 edit_image 继续改（扩图、放大、抠图、指令编辑、去文字），view_image 查看图片；
4. 多个商品一起做用 create_batch，再用 get_batch 看进度。
不指定模型时自动选第一个可用的模型。每次生成都会扣 Token 主人的额度（失败自动退回），提交前可以用 get_account 看剩余额度。`;

const RATIO = z.enum(["1:1", "3:4", "9:16", "16:9"]);
const EDIT_OP = z.enum(["cutout", "erase", "inpaint", "outpaint", "upscale", "instruct", "remove_text"]);
const MAX_INLINE_IMAGE = 4_500_000;

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type ToolResult = { content: Content[]; isError?: boolean };

const json = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });
const fail = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

/** 统一的错误处理：接口错误转成给助手看的说明，不抛出去。 */
function tool<A>(fn: (args: A, extra: { signal: AbortSignal }) => Promise<ToolResult>) {
  return async (args: A, extra: { signal: AbortSignal }): Promise<ToolResult> => {
    try {
      return await fn(args, extra);
    } catch (err) {
      if (err instanceof FeiaiApiError) {
        const hint =
          err.code === "insufficient_credits"
            ? "（额度不足，请联系管理员加额度）"
            : err.code === "unauthorized"
              ? "（检查 FEIAI_TOKEN 是否正确、是否已过期或被吊销）"
              : "";
        return fail(`feiAI 返回错误 ${err.code}：${err.message}${hint}`);
      }
      return fail(`出错了：${(err as Error).message}`);
    }
  };
}

/** 没有参数的工具：回调只收到 extra。 */
const tool0 = (fn: () => Promise<ToolResult>) => {
  const run = tool<undefined>(() => fn());
  return () => run(undefined, { signal: new AbortController().signal });
};

/** 给助手看的任务摘要：去掉用不到的字段。 */
export function summarizeTask(t: ApiTask) {
  return {
    id: t.id,
    status: t.status,
    tool: t.edit ? `edit:${t.edit.op}` : t.tool,
    model: `${t.provider}/${t.model}`,
    cost: t.cost,
    ...(t.prompt ? { prompt: t.prompt } : {}),
    ...(t.productId ? { productId: t.productId } : {}),
    ...(t.batchId ? { batchId: t.batchId } : {}),
    ...(t.edit?.sourceResultId ? { sourceResultId: t.edit.sourceResultId } : {}),
    ...(t.error ? { error: `${t.error.label}：${t.error.message}` } : {}),
    results: t.results.map((r) => ({
      resultId: r.id,
      type: r.type,
      url: r.url,
      ...(r.type === "text" ? { text: r.text } : {}),
      ...(r.width ? { size: `${r.width}×${r.height}` } : {}),
      ...(r.durationMs ? { durationS: Math.round(r.durationMs / 100) / 10 } : {}),
    })),
  };
}

function taskReply(t: ApiTask, waited: boolean): ToolResult {
  const note = isTerminal(t)
    ? t.status === "succeeded"
      ? t.results.some(r => r.type === "image")
        ? "已完成。可以用 view_image 查看图片，或用 edit_image（source.kind=result, source.id=resultId）继续编辑。"
        : "已完成。请查看任务结果中的文件地址或文本。"
      : "任务失败，额度已退回。"
    : waited
      ? `还没完成（${t.status}）。稍后用 get_task 查询（可以带 wait_seconds 等待）。`
      : `已提交（${t.status}）。用 get_task 查询结果。`;
  return json({ task: summarizeTask(t), note });
}

async function pickModel(client: FeiaiClient, tool: string, op?: string): Promise<ApiModel> {
  const { models } = await client.models(tool);
  const m = op ? models.find((x) => x.editOps.includes(op)) : models[0];
  if (!m) throw new Error(op ? `没有支持「${op}」的模型，请让管理员在后台给模型勾选「图片编辑」` : `没有能用于 ${tool} 的模型`);
  return m;
}

const modelArgs = {
  providerId: z.string().optional().describe("渠道 id（list_models 的 providerId）。和 modelId 一起传，不传时自动选"),
  modelId: z.string().optional().describe("模型 id（list_models 的 modelId）"),
};
const waitArg = (def: number) =>
  z.number().int().min(0).max(300).optional().describe(`最多等几秒出结果（默认 ${def}，0 表示提交后立即返回）`);

export function createFeiaiServer(opts: ServerOptions): McpServer {
  const { client, localFiles } = opts;
  const defWait = opts.defaultWaitS ?? 50;
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  const ro = { readOnlyHint: true, openWorldHint: false } as const;

  async function submitAndWait(create: Promise<{ task: ApiTask }>, wait: number, signal: AbortSignal) {
    const { task } = await create;
    if (wait <= 0) return taskReply(task, false);
    return taskReply(await client.waitTask(task.id, wait, signal), true);
  }

  server.registerTool("list_audio_models", {title:"音频模型、内置音色与点数", annotations:ro},
    tool0(async () => json(await client.request("GET", "/audio"))));
  const audioArgs = {
    requestId: z.uuid(), canvasId: z.uuid().optional(), role: z.enum(["配音","配乐","音效","字幕"]),
    model: z.string(), cost: z.number().int().positive(), voice: z.string().describe("内置音色 ID，其他用途传空字符串"),
    text: z.string().min(1).max(600), language: z.enum(["Chinese","English","Auto"]),
    seconds: z.number().min(0.5).max(30).optional(), source: z.uuid().optional(),
    mood: z.enum(["舒缓","活泼"]).optional(), pitch: z.number().int().min(-5).max(5).optional(),
  };
  server.registerTool("generate_audio", {title:"生成音频或识别字幕", description:"先查询报价并确认点数。配乐、音效填写 seconds。字幕必须提供 source，百炼音效可参考视频。提交前确认允许发送到渠道。重试使用相同 requestId。用 get_task 查询。", inputSchema:audioArgs},
    tool(async (a: z.infer<z.ZodObject<typeof audioArgs>>) => json(await client.request("POST","/audio",{json:a}))));
  server.registerTool("render_film", {title:"合成本人画布中的高清成片", description:"按保存的时间线提交 MP4 合成，用 get_task 查询。",inputSchema:{canvas:z.uuid(),node:z.string().min(1).max(100)}},
    tool(async (a:{canvas:string;node:string}) => json(await client.request("POST","/films",{json:a}))));
  server.registerTool("list_product_references",{title:"商品参考图",annotations:ro,inputSchema:{productId:z.uuid()}},
    tool(async({productId}:{productId:string})=>json(await client.request("GET","/products/"+productId+"/references"))));
  server.registerTool("confirm_product_reference",{title:"收录已核对的商品参考图",description:"仅在用户已明确核对商品外观和包装后使用。",inputSchema:{productId:z.uuid(),angle:z.enum(["正面","侧面","45°","俯视","特写"]),result:z.uuid(),confirmed:z.literal(true)}},
    tool(async({productId,angle,result}:{productId:string;angle:string;result:string;confirmed:true})=>{
      const form=new FormData();form.set("angle",angle);form.set("result",result);form.set("confirmed","yes");
      return json(await client.request("POST","/products/"+productId+"/references",{form}));
    }));
  server.registerTool("remove_product_reference",{title:"移除商品参考图",annotations:{destructiveHint:true},inputSchema:{productId:z.uuid(),ref:z.uuid()}},
    tool(async({productId,ref}:{productId:string;ref:string})=>json(await client.request("DELETE","/products/"+productId+"/references",{query:{ref}}))));
  server.registerTool("group_retouch_results",{title:"精修结果归入批次",inputSchema:{name:z.string().min(1).max(80),ids:z.array(z.uuid()).min(1).max(100)}},
    tool(async(a:{name:string;ids:string[]})=>json(await client.request("POST","/batches/retouch",{json:a}))));
  if(localFiles){
    server.registerTool("save_local_edit",{title:"保存本地处理版本",description:"保存已处理的图片、视频、成片或音频。body 按 edits/local 或 media/local 传入 JSON 字符串。",inputSchema:{kind:z.enum(["image","video","audio"]),path:z.string(),body:z.string()}},
      tool(async({kind,path,body}:{kind:string;path:string;body:string})=>{
        const f=await localFiles.read(path);
        const form=new FormData();
        form.set("body",body);
        form.set("file",new Blob([f.data as BlobPart],{type:kind==="image"?"application/octet-stream":kind+"/webm"}),f.name);
        return json(await client.request("POST",kind==="image"?"/edits/local":"/media/local",{form}));
      }));
  }
  server.registerTool(
    "get_account",
    { title: "账号与额度", description: "Token 主人的姓名、角色和剩余额度（点）。", annotations: ro },
    tool0(async () => json((await client.me()).user)),
  );

  server.registerTool(
    "list_models",
    {
      title: "可用模型",
      description: "管理员启用的模型：能用在哪些工具上、每张图多少额度、能做哪些编辑操作（editOps）。",
      inputSchema: { tool: z.enum(["scene", "white_bg", "free", "video", "edit"]).optional().describe("只看能用在这个工具上的模型") },
      annotations: ro,
    },
    tool(async ({ tool: t }: { tool?: string }) => json((await client.models(t)).models)),
  );

  server.registerTool(
    "list_templates",
    {
      title: "场景模板",
      description: "团队的场景模板。生成场景图（scene）时需要 templateId。",
      inputSchema: { tool: z.enum(["scene", "white_bg"]).optional() },
      annotations: ro,
    },
    tool(async ({ tool: t }: { tool?: string }) =>
      json((await client.templates(t)).templates.map((x) => ({ id: x.id, tool: x.tool, name: x.name, prompt: x.prompt }))),
    ),
  );

  server.registerTool(
    "search_products",
    {
      title: "搜索商品",
      description: "在商品库里按 SKU 或名称搜索。返回商品 id、卖点和图片地址。",
      inputSchema: {
        query: z.string().optional().describe("SKU 或名称关键词，不填返回最近更新的"),
        category: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional().describe("默认 20"),
        cursor: z.string().optional().describe("上次返回的 next，取下一页"),
      },
      annotations: ro,
    },
    tool(async (a: { query?: string; category?: string; limit?: number; cursor?: string }) =>
      json(await client.products({ q: a.query, category: a.category, limit: a.limit ?? 20, cursor: a.cursor })),
    ),
  );

  server.registerTool(
    "list_workflows",
    {
      title: "工作流",
      description: "列出团队发布的整画布和分组工作流。各自独立维护版本，可用 create_batch 按工作流 id 批量运行。",
      annotations: ro,
    },
    tool0(async () => json((await client.workflows()).workflows)),
  );

  server.registerTool(
    "generate",
    {
      title: "生成商品图或视频",
      description:
        "提交一次生成并（默认）等待出图。tool：scene 场景图（需要 productId + templateId）、white_bg 白底图（需要 productId）、free 自由生成（只用 prompt）、video 图生视频（productId 或 firstFrame）。会扣额度。",
      inputSchema: {
        tool: z.enum(["scene", "white_bg", "free", "video"]),
        productId: z.string().optional().describe("商品 id（search_products）"),
        templateId: z.string().optional().describe("模板 id（list_templates），scene 必填"),
        prompt: z.string().max(1000).optional().describe("补充描述；free 时是完整描述"),
        aspectRatio: RATIO.optional().describe("默认 1:1"),
        count: z.number().int().min(1).max(4).optional().describe("几张，默认 1"),
        duration: z.number().int().min(1).max(30).optional().describe("视频时长（秒）"),
        firstFrame: z
          .object({ kind: z.enum(["result", "upload"]), id: z.string() })
          .optional()
          .describe("视频首帧：任务结果（resultId）或上传的图"),
        ...modelArgs,
        wait_seconds: waitArg(defWait),
      },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    tool(async (a: Record<string, any>, { signal }) => {
      const m = a.providerId && a.modelId ? { providerId: a.providerId, modelId: a.modelId } : await pickModel(client, a.tool);
      const body = {
        tool: a.tool,
        providerId: m.providerId,
        modelId: m.modelId,
        productId: a.productId,
        templateId: a.templateId,
        userPrompt: a.prompt,
        aspectRatio: a.aspectRatio ?? "1:1",
        count: a.tool === "video" ? 1 : (a.count ?? 1),
        duration: a.duration,
        firstFrame: a.firstFrame,
      };
      return submitAndWait(client.createTask(body), a.wait_seconds ?? defWait, signal);
    }),
  );

  server.registerTool(
    "edit_image",
    {
      title: "编辑图片",
      description:
        "在一张图上编辑并（默认）等待结果。op：cutout 抠图（透明底，不扣额度）、outpaint 扩图（需要 expand）、upscale 放大（scale 2–4）、instruct 按描述修改（需要 prompt）、remove_text 去掉文字。erase / inpaint 需要蒙版，请在网页的图片编辑里做。",
      inputSchema: {
        source: z
          .object({
            kind: z.enum(["result", "upload", "product"]),
            id: z.string(),
            image: z.enum(["original", "cutout"]).optional().describe("kind=product 时用原图还是透明图"),
          })
          .describe("要编辑的图：任务结果（resultId）、上传的图或商品图"),
        op: EDIT_OP,
        prompt: z.string().max(800).optional().describe("instruct 必填；outpaint 可选"),
        expand: z
          .object({ top: z.number().min(0).max(1), bottom: z.number().min(0).max(1), left: z.number().min(0).max(1), right: z.number().min(0).max(1) })
          .optional()
          .describe("outpaint：四个方向各扩原图边长的多少（0–1），如左右各 0.25"),
        scale: z.number().int().min(2).max(4).optional().describe("upscale 倍数，默认 2"),
        count: z.number().int().min(1).max(4).optional(),
        ...modelArgs,
        wait_seconds: waitArg(defWait),
      },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    tool(async (a: Record<string, any>, { signal }) => {
      if (a.op === "erase" || a.op === "inpaint") return fail("消除、局部重绘需要在图上涂抹蒙版，请到网页的「图片编辑」里操作。");
      const m = a.providerId && a.modelId ? { providerId: a.providerId, modelId: a.modelId } : await pickModel(client, "edit", a.op);
      const body = {
        source: a.source,
        op: a.op,
        providerId: m.providerId,
        modelId: m.modelId,
        prompt: a.prompt,
        expand: a.expand,
        scale: a.scale,
        count: a.count ?? 1,
      };
      return submitAndWait(client.createEdit(body), a.wait_seconds ?? defWait, signal);
    }),
  );

  server.registerTool(
    "get_task",
    {
      title: "查任务",
      description: "查任务状态和结果。wait_seconds 大于 0 时会等到任务结束（或超时）再返回。",
      inputSchema: { taskId: z.string(), wait_seconds: z.number().int().min(0).max(300).optional().describe("最多等几秒，默认 0") },
      annotations: ro,
    },
    tool(async (a: { taskId: string; wait_seconds?: number }, { signal }) => {
      const t = a.wait_seconds ? await client.waitTask(a.taskId, a.wait_seconds, signal) : (await client.task(a.taskId)).task;
      return taskReply(t, Boolean(a.wait_seconds));
    }),
  );

  server.registerTool(
    "list_tasks",
    {
      title: "最近的任务",
      description: "自己最近提交的任务（含网页上的），最新的在前。",
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().describe("默认 10"),
        status: z.enum(["queued", "running", "succeeded", "failed"]).optional(),
        batchId: z.string().optional(),
      },
      annotations: ro,
    },
    tool(async (a: { limit?: number; status?: string; batchId?: string }) => {
      const { tasks, next } = await client.tasks({ limit: a.limit ?? 10, status: a.status, batchId: a.batchId });
      return json({ tasks: tasks.map(summarizeTask), next });
    }),
  );

  server.registerTool(
    "create_batch",
    {
      title: "批量生产",
      description:
        "对一批商品批量出图。两种方式：模板矩阵（tool + templateIds，每个商品 × 每个模板）或工作流（workflowId，每个商品跑一遍工作流）。额度一次性预扣，单批最多 400 张。提交后用 get_batch 看进度。",
      inputSchema: {
        name: z.string().min(1).max(60).describe("批次名称"),
        productIds: z.array(z.string()).min(1).max(100),
        workflowId: z.string().optional().describe("用工作流时填（list_workflows）"),
        values: z.record(z.string(), z.union([z.string(), z.number()])).optional().describe("工作流参数，key 是 fields[].id"),
        tool: z.enum(["scene", "white_bg"]).optional().describe("模板矩阵：场景图或白底图"),
        templateIds: z.array(z.string()).max(12).optional(),
        aspectRatio: RATIO.optional(),
        countPerItem: z.number().int().min(1).max(4).optional(),
        prompt: z.string().max(1000).optional(),
        ...modelArgs,
      },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    tool(async (a: Record<string, any>) => {
      if (a.workflowId) {
        const { batch } = await client.createBatch({ kind: "workflow", name: a.name, workflowId: a.workflowId, productIds: a.productIds, values: a.values ?? {} });
        return json({ batch, note: "已提交，用 get_batch 查看进度。" });
      }
      const tool = a.tool ?? "scene";
      const m = a.providerId && a.modelId ? { providerId: a.providerId, modelId: a.modelId } : await pickModel(client, tool);
      const { batch } = await client.createBatch({
        name: a.name,
        tool,
        providerId: m.providerId,
        modelId: m.modelId,
        productIds: a.productIds,
        templateIds: a.templateIds ?? [],
        aspectRatio: a.aspectRatio ?? "1:1",
        countPerItem: a.countPerItem ?? 1,
        userPrompt: a.prompt,
      });
      return json({ batch, note: "已提交，用 get_batch 查看进度。" });
    }),
  );

  server.registerTool(
    "get_batch",
    {
      title: "批次进度",
      description: "批次的进度统计；include_tasks 为 true 时附上每个任务和结果。",
      inputSchema: { batchId: z.string(), include_tasks: z.boolean().optional() },
      annotations: ro,
    },
    tool(async (a: { batchId: string; include_tasks?: boolean }) => {
      const { batch } = await client.batch(a.batchId);
      const { tasks, ...rest } = batch;
      return json(a.include_tasks ? { ...rest, tasks: tasks.map(summarizeTask) } : rest);
    }),
  );

  server.registerTool(
    "view_image",
    {
      title: "查看图片",
      description: "把一张结果图（任务结果里的 url）取回来给你看。视频请用 posterUrl 看封面。",
      inputSchema: { url: z.string().describe("任务结果、商品或上传返回的 url") },
      annotations: ro,
    },
    tool(async (a: { url: string }, { signal }) => {
      const { data, mime } = await client.download(a.url, signal);
      if (!mime.startsWith("image/")) return fail(`这不是图片（${mime}）`);
      if (data.length > MAX_INLINE_IMAGE) {
        return fail(`图片太大（${(data.length / 1e6).toFixed(1)}MB），无法直接显示${localFiles ? "，可以用 download_file 保存到本地查看" : ""}。`);
      }
      return { content: [{ type: "image", data: Buffer.from(data).toString("base64"), mimeType: mime }] };
    }),
  );

  if (localFiles) {
    server.registerTool(
      "upload_image",
      {
        title: "上传本地图片",
        description: "把本机的一张图片（PNG / JPG / WebP，最大 10MB）上传到 feiAI，返回 upload id，可以作为 edit_image 的原图或视频首帧。",
        inputSchema: { path: z.string().describe("本机文件路径") },
        annotations: { destructiveHint: false, openWorldHint: false },
      },
      tool(async (a: { path: string }) => {
        const { data, name } = await localFiles.read(a.path);
        const ext = name.toLowerCase().split(".").pop();
        const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
        const { upload } = await client.upload(data, name, mime);
        return json({ upload, note: "可以用 edit_image（source.kind=upload）编辑，或作为视频首帧（firstFrame.kind=upload）。" });
      }),
    );

    server.registerTool(
      "download_file",
      {
        title: "保存到本地",
        description: "把结果文件（任务结果的 url）下载保存到本机。path 可以是目录（自动命名）或完整文件路径。",
        inputSchema: {
          url: z.string(),
          path: z.string().describe("保存到的目录或文件路径"),
          fileName: z.string().optional().describe("path 是目录时用的文件名，不填按结果自动命名"),
        },
        annotations: { destructiveHint: false, openWorldHint: false },
      },
      tool(async (a: { url: string; path: string; fileName?: string }, { signal }) => {
        const { data } = await client.download(a.url, signal);
        const auto = new URL(a.url, client.baseUrl).pathname.split("/").filter(Boolean).slice(-2).join("-");
        const saved = await localFiles.write(a.path, a.fileName ?? auto, data);
        return json({ saved, bytes: data.length });
      }),
    );
  }

  return server;
}
