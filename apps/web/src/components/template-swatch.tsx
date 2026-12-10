import type { TemplateView } from "@/lib/types";

/**
 * 模板的缩略图：有封面图显示封面，没有就用两种占位色。
 * split：上下两段（工作台里的大卡片）；默认是斜向渐变（小色块）。
 */
export function TemplateSwatch({
  template,
  split,
  className = "",
}: {
  template: Pick<TemplateView, "swatch"> & { coverUrl?: string | null };
  split?: boolean;
  className?: string;
}) {
  const [a, b] = template.swatch;
  return (
    <span
      className={`relative block overflow-hidden ${className}`}
      style={{ background: split ? `linear-gradient(180deg, ${a} 0 62%, ${b} 62%)` : `linear-gradient(135deg, ${a}, ${b})` }}
    >
      {template.coverUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files
        <img src={template.coverUrl} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
      )}
    </span>
  );
}
