import { ProviderError } from "../errors";
import { classify, loadVideo, requestJson, toDataUrl } from "../http";
import type { ChannelConfig, GenerateImageRequest, Protocol, SubmitOutcome } from "../types";

/**
 * 阿里云百炼（DashScope）· 通义万相图生视频（基于首帧）。
 * POST {base}/services/aigc/video-generation/video-synthesis（请求头 X-DashScope-Async: enable）创建任务，
 * GET {base}/tasks/{task_id} 查询，video_url 24 小时内有效，完成后立即转存。
 *
 * 两种请求格式：wan2.7 及以后用 input.media（[{ type: "first_frame", url }]），
 * wan2.6 及更早用 input.img_url。首帧以 data URL 传入，已经裁成所选比例并铺了白底。
 * 输出比例跟随首帧，边长会被模型取整到 16 的倍数。
 */

/** 用户可能只填域名（含工作空间域名 xxx.cn-beijing.maas.aliyuncs.com），补上 /api/v1。 */
function base(cfg: ChannelConfig): string {
  const b = cfg.baseUrl.trim().replace(/\/+$/, "");
  return /\/api\/v\d+$/.test(b) ? b : `${b}/api/v1`;
}

const isLegacy = (model: string) => /^wanx?2\.[0-6](?!\d)/i.test(model);

interface DashTask {
  output?: { task_id?: string; task_status?: string; video_url?: string; code?: string; message?: string };
}

/** 一次生成几条就建几个任务，id 用逗号拼起来。 */
const SEP = ",";

async function submit(cfg: ChannelConfig, req: GenerateImageRequest): Promise<SubmitOutcome> {
  const frame = req.references[0];
  if (!req.video || !frame) throw new ProviderError("invalid_request", "这个渠道只支持图生视频，需要首帧图片");
  const url = toDataUrl(frame);
  const legacy = isLegacy(req.model);
  const one = async (i: number) => {
    const body = await requestJson<DashTask>(`${base(cfg)}/services/aigc/video-generation/video-synthesis`, {
      apiKey: cfg.apiKey,
      headers: { "X-DashScope-Async": "enable" },
      json: {
        model: req.model,
        input: legacy ? { prompt: req.prompt, img_url: url } : { prompt: req.prompt, media: [{ type: "first_frame", url }] },
        parameters: {
          duration: req.video!.duration,
          watermark: cfg.watermark ?? false,
          ...(req.seed !== undefined ? { seed: (req.seed + i) % 2147483647 } : {}),
          // 目前只有 wan2.6-i2v-flash 可以关掉声音，其余模型按自己的默认行为
          ...(/^wan2\.6-i2v-flash/i.test(req.model) ? { audio: req.video!.audio } : {}),
        },
      },
      timeoutMs: 60_000,
    });
    const id = body.output?.task_id;
    if (!id) throw new ProviderError("upstream", "百炼没有返回任务 id");
    return id;
  };
  const ids = await Promise.all(Array.from({ length: req.count }, (_, i) => one(i)));
  return { kind: "pending", providerTaskId: ids.join(SEP), pollAfterMs: 15_000 };
}

async function poll(cfg: ChannelConfig, providerTaskId: string): Promise<SubmitOutcome> {
  const tasks = await Promise.all(
    providerTaskId.split(SEP).map((id) => requestJson<DashTask>(`${base(cfg)}/tasks/${encodeURIComponent(id)}`, { apiKey: cfg.apiKey, timeoutMs: 30_000 })),
  );
  for (const t of tasks) {
    const st = t.output?.task_status;
    if (st === "FAILED" || st === "CANCELED" || st === "UNKNOWN") {
      const message = t.output?.message || (st === "UNKNOWN" ? "百炼任务已过期或不存在" : "百炼任务失败");
      throw classify(400, message, t.output?.code ?? "");
    }
  }
  if (!tasks.every((t) => t.output?.task_status === "SUCCEEDED")) return { kind: "pending", providerTaskId, pollAfterMs: 10_000 };
  const files = [];
  for (const t of tasks) files.push(await loadVideo(t.output?.video_url));
  return { kind: "done", files };
}

export const dashscopeProtocol: Protocol = {
  id: "dashscope",
  name: "阿里云百炼（通义万相视频）",
  media: ["video"],
  defaultBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
  hint: "通义万相图生视频（基于首帧）。模型名如 wan2.7-i2v-2026-04-25、wan2.6-i2v、wan2.5-i2v-preview、wan2.2-i2v-flash。地址、Key 和模型要在同一地域；新加坡地域用 https://dashscope-intl.aliyuncs.com/api/v1。",
  submit,
  poll: (cfg, id) => poll(cfg, id),
};
