/** 编辑页地址里的原图参数（浏览器、服务端页面和演示站共用，纯函数）。 */
import type { CreateEditBody } from "@feiai/core/validation";
import type { EditImageView } from "./types";

/** ?src= 的格式：result:ID、upload:ID、product:ID（原图）或 product:ID:cutout（透明图） */
export function parseEditSource(src: string | undefined): CreateEditBody["source"] | null {
  const m = /^(result|upload|product):([0-9a-f-]{36})(?::(original|cutout))?$/i.exec(src ?? "");
  if (!m) return null;
  const kind = m[1]!.toLowerCase() as "result" | "upload" | "product";
  return { kind, id: m[2]!.toLowerCase(), ...(kind === "product" ? { image: (m[3]?.toLowerCase() as "original" | "cutout") ?? "original" } : {}) };
}

export function editSourceParam(s: Pick<EditImageView, "kind" | "id" | "image">): string {
  return s.kind === "product" ? `product:${s.id}:${s.image ?? "original"}` : `${s.kind}:${s.id}`;
}

/**
 * 编辑器组件的 key：同一条编辑记录（最初那张图相同）用同一个 key。
 * 编辑器切换版本时会改地址里的 src，刷新页面数据（比如更新额度）时不能因此重建编辑器、丢掉正在等的任务；
 * 换了一张不相关的图才重建。
 */
export function editorKey(source: EditImageView | null, history: { root: EditImageView | null } | null, src: string | undefined): string {
  const root = history?.root ?? source;
  return root ? editSourceParam(root) : (src ?? "");
}
