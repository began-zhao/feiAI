import { useEffect, useState } from "react";
import { referenceAngles } from "@feiai/core/validation";
import type { ProductReference, ProductView, AssetView } from "@/lib/types";
import { api, apiForm } from "@/lib/client";
import { toast } from "../toast";

export function ProductReferences({
  product,
  selected,
  toggle,
}: {
  product: ProductView;
  selected?: string[];
  toggle?: (r: ProductReference) => void;
}) {
  const [rows, show] = useState<ProductReference[]>([]);
  const [assets, load] = useState<AssetView[]>([]);
  const [angle, setAngle] = useState("正面");
  const [candidate, check] = useState<AssetView>();
  const [busy, lock] = useState(false);
  const [editing, manage] = useState(!toggle);
  const base = "/api/products/" + product.id + "/references";
  async function refresh() {
    const r = await api<{ items: ProductReference[] }>(base);
    if (r.ok) show(r.data.items);
    else toast.error(r.error);
  }
  useEffect(() => {
    void refresh();
  }, [base]);
  useEffect(() => {
    if (!editing) return;
    let live = true;
    void api<{ items: AssetView[] }>("/api/assets?scope=team&q=" + encodeURIComponent(product.sku)).then((r) => {
      if (live && r.ok) load(r.data.items.filter((a) => a.productId === product.id && a.type === "image"));
    });
    return () => {
      live = false;
    };
  }, [editing, product.id, product.sku]);
  async function change(file?: File, removed?: ProductReference) {
    const form = new FormData();
    form.set("angle", angle);
    if (file) form.set("image", file);
    if (candidate) {
      form.set("result", candidate.id);
      form.set("confirmed", "yes");
    }
    lock(true);
    const r = removed ? await api(base + "?ref=" + removed.id, { method: "DELETE" }) : await apiForm(base, form);
    if (r.ok) {
      if (removed && selected?.includes(removed.id)) toggle?.(removed);
      check(undefined);
      await refresh();
      toast.success(removed ? "已移除引用，原图保留" : "已加入商品参考图");
    } else toast.error(r.error);
    lock(false);
  }
  const remaining = assets.filter((a) => !rows.some((r) => r.result === a.id));
  return (
    <section className="space-y-3 border-t border-line pt-3 text-xs">
      <div className="flex items-center justify-between">
        商品参考图 · {rows.length}
        {toggle && (
          <button className="lib-btn" onClick={() => manage(!editing)}>
            {editing ? "完成管理" : "管理参考图"}
          </button>
        )}
      </div>
      {rows.length > 0 && (
        <div className="thin-scroll flex gap-2 overflow-auto p-1">
          {rows.map((r) => (
            <div key={r.id} className="w-20 shrink-0 text-center">
              <button
                className="rounded-lg aria-pressed:ring-2"
                disabled={!toggle}
                aria-pressed={selected?.includes(r.id)}
                onClick={() => toggle?.(r)}
              >
                <img className="size-20 rounded-lg bg-pill object-contain" alt={r.angle} src={r.url} />
              </button>
              <p>
                {r.angle} · {r.result ? "已核对" : "实拍"}
              </p>
              {editing && (
                <button disabled={busy} onClick={() => void change(undefined, r)} className="text-fg-3 hover:text-danger">
                  移除引用
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {editing && (
        <>
          <div className="rt-options">
            {referenceAngles.map((a) => (
              <button key={a} aria-pressed={angle === a} onClick={() => setAngle(a)}>
                {a}
              </button>
            ))}
          </div>
          <label className="lib-btn cursor-pointer">
            添加实拍
            <input
              type="file"
              className="sr-only"
              disabled={busy}
              accept="image/png,image/webp,image/jpeg"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void change(f);
                e.target.value = "";
              }}
            />
          </label>
          {!!remaining.length && (
            <>
              <p className="text-fg-3">核对 AI 推演图 · 选择作品与商品原图对照</p>
              <div className="thin-scroll flex gap-2 overflow-auto">
                {remaining.map((a) => (
                  <button key={a.id} className="shrink-0" onClick={() => check(a)}>
                    <img className="size-16 rounded-lg object-cover" src={a.url} alt="核对作品" />
                  </button>
                ))}
              </div>
            </>
          )}
          {candidate && (
            <div className="space-y-3 rounded-xl bg-pill p-3">
              <div className="grid grid-cols-2 gap-2">
                <img className="h-36 w-full object-contain" src={product.originalUrl ?? product.imageUrl ?? ""} alt="商品原图" />
                <img className="h-36 w-full object-contain" src={candidate.url} alt="AI 推演" />
              </div>
              <p>请检查轮廓、比例、包装文字与真实商品是否一致。当前角度 · {angle}</p>
              <div className="lib-actions">
                <button className="lib-btn" onClick={() => check(undefined)}>
                  取消
                </button>
                <button className="lib-btn primary" disabled={busy || !product.imageUrl} onClick={() => void change()}>
                  已核对，加入参考图
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
