"use client";
import { useCallback, useEffect, useState } from "react";
import { api, apiForm } from "@/lib/client";

type Grant = {
  id: string;
  name: string;
  kind: string;
  status: string;
  owner: string;
  member: string;
  brand: string;
  purpose: string;
  expires: string;
  model: string;
};
type Records = {
  list: Grant[];
  me: string;
  events: { grant: string; action: string; at: string; actor?: string; task?: string }[];
};
type Config = { model: string; endpoint: string };
export function VoiceGrants({
  review,
  canvas,
  channel,
  onRefresh,
}: {
  review?: boolean;
  canvas?: string;
  channel?: Config;
  onRefresh?: () => void;
}) {
  const [data, set] = useState<Records>();
  const [busy, lock] = useState(false);
  const [error, fail] = useState("");
  const [apply, show] = useState(false);
  const load = useCallback(async () => {
    const r = await api<Records>("/api/voices" + (review ? "?review=1" : ""));
    if (!r.ok) return fail(r.error);
    set(r.data);
  }, [review]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!data) return;
    const running = data.list.some((v) => ["待创建", "创建中", "待生效", "待清理"].includes(v.status));
    if (!running && !review && !data.list.some((v) => v.status === "待审核")) return;
    const timer = setInterval(
      () => {
        if (!document.hidden) {
          void load();
          onRefresh?.();
        }
      },
      running ? 5000 : 20000,
    );
    return () => clearInterval(timer);
  }, [data, load, onRefresh]);
  const change = async (v: Grant, action: string) => {
    if (
      !confirm(
        action === "重试清理"
          ? "重新请求百炼删除该音色？"
          : action === "通过"
            ? "已核对授权人、成员、品牌、用途和期限？通过后会把样本发送至百炼，可能产生服务费用。"
            : "确认" + action + "「" + v.name + "」？尚未执行的配音将停止，已导出的成片会保留。",
      )
    )
      return;
    lock(true);
    const r = await api("/api/voices", { method: "PATCH", body: { id: v.id, action } });
    fail(r.ok ? "" : r.error);
    await load();
    onRefresh?.();
    lock(false);
  };
  return (
    <div className="grid min-w-0 gap-3 text-xs leading-5" inert={busy}>
      <div className="flex items-center justify-between gap-2">
        <strong>{review ? "授权审核与使用记录" : "我的音色与授权"}</strong>
        <button
          type="button"
          className="text-fg-3"
          onClick={() => {
            fail("");
            void load();
            onRefresh?.();
          }}
        >
          刷新
        </button>
      </div>
      {!review &&
        (channel && canvas ? (
          <>
            <button onClick={() => show(!apply)}>{apply ? "收起申请" : "申请真人音色复刻"}</button>
            {apply && (
              <form
                className="grid min-w-0 gap-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  form.set("canvas", canvas);
                  form.set("model", channel.model);
                  form.set("endpoint", channel.endpoint);
                  form.set("kind", "复刻");
                  form.set("expires", new Date(String(form.get("expires")) + "T23:59:59.999").toISOString());
                  lock(true);
                  const r = await apiForm("/api/voices", form);
                  fail(r.ok ? "" : r.error);
                  if (r.ok) {
                    show(false);
                    await load();
                  }
                  lock(false);
                }}
              >
                <small>
                  授权仅限本人和当前画布。另一位管理员核验后，录音将发送至百炼 {channel.model}
                  ，可能产生服务费用。证明仅供本地审核。
                </small>
                <input required name="name" maxLength={60} placeholder="音色名称" />
                <input required name="brand" maxLength={60} placeholder="授权品牌" />
                <small>商品配音用于音频节点，成片旁白仅用于已保存成片的逐句字幕配音。</small>
                <label>
                  用途
                  <select name="purpose">
                    <option>商品配音</option>
                    <option>成片旁白</option>
                  </select>
                </label>
                <label>
                  有效期至
                  <input name="expires" required type="date" />
                </label>
                <span>清晰单人录音 · PCM WAV，10–20 秒，最多 4 MB</span>
                <input type="file" required name="sample" accept=".wav" />
                <span>签署的授权证明 · JPG 或 PNG，最多 3 MB</span>
                <input type="file" required name="proof" accept="image/jpeg,image/png" />
                <label>
                  <input type="checkbox" required name="consent" value="yes" /> 已取得本人授权，允许按上述范围复刻和使用声音
                </label>
                <button className="fm-main" type="submit">
                  提交审核
                </button>
              </form>
            )}
          </>
        ) : (
          <small>管理员启用「音频模型 → 定制音色」后可提交申请。</small>
        ))}
      {error && <p role="alert">{error}</p>}
      {data?.list.length === 0 && <small>暂无记录</small>}
      {data?.list.map((v) => {
        const own = data.me === v.owner;
        const action = (a: string) => (
          <button className="rounded-lg bg-pill px-3 py-1" onClick={() => change(v, a)}>
            {a}
          </button>
        );
        return (
          <section key={v.id} className="min-w-0 space-y-2 border-t border-border pt-3">
            <div className="flex justify-between gap-2">
              <strong className="break-all">{v.name}</strong>
              <span className="shrink-0">{v.status}</span>
            </div>
            <p className="break-words text-fg-3">
              {v.member} · {v.kind} · {v.model}
              {v.kind === "复刻" && (
                <>
                  <br />
                  {v.brand} · {v.purpose} · 至 {new Date(v.expires).toLocaleDateString()}
                </>
              )}
            </p>
            {["创建异常", "清理失败"].includes(v.status) && (
              <p>请核对百炼控制台中的音色前缀 fei{v.id.slice(0, 7)}，确认远端状态。</p>
            )}
            {review && v.status === "待审核" && (
              <details>
                <summary className="cursor-pointer">核对录音与证明</summary>
                <VoiceProof id={v.id} />
              </details>
            )}
            <div className="flex flex-wrap gap-2">
              {review &&
                v.status === "待审核" &&
                (own ? (
                  <small>请其他管理员审核</small>
                ) : (
                  <>
                    {action("通过")}
                    {action("驳回")}
                  </>
                ))}
              {!["驳回", "待清理", "已清理", "清理失败", "创建异常"].includes(v.status) &&
                (review ? action("停用") : action("撤回"))}
              {review && v.status === "清理失败" && action("重试清理")}
            </div>
            <details>
              <summary className="cursor-pointer text-fg-3">操作记录</summary>
              {data.events
                .filter((e) => e.grant === v.id)
                .map((e, i) => (
                  <p key={i} className="text-fg-3">
                    {new Date(e.at).toLocaleString()} · {e.actor || "系统"} · {e.action}
                    {e.task && " · " + e.task.slice(0, 8)}
                  </p>
                ))}
            </details>
          </section>
        );
      })}
    </div>
  );
}

function VoiceProof({ id }: { id: string }) {
  const [open, set] = useState(false);
  const path = "/api/voices?id=" + id + "&material=";
  return open ? (
    <div className="space-y-2 py-2">
      <audio controls preload="none" className="w-full" src={path + "sample"} />
      <img alt="授权证明" className="w-full rounded-lg" src={path + "proof"} />
    </div>
  ) : (
    <button onClick={() => set(true)} className="py-2 text-accent-text">
      加载受限材料
    </button>
  );
}
