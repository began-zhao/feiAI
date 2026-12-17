import { useId } from "react";

/**
 * feiAI 统一品牌图标：黑曜石金属圆角底 + 纯白取景框 f + 克制暖琥珀星芒。
 */
export function BrandLogo({ size = 28, className = "" }: { size?: number; className?: string }) {
  const gradId = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className={`shrink-0 ${className}`}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#262a34" />
          <stop offset="100%" stopColor="#111318" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="27" height="27" rx="7.5" fill={`url(#${gradId})`} stroke="rgba(255,255,255,0.16)" />
      <path d="M8.5 11.5V9.5C8.5 8.95 8.95 8.5 9.5 8.5H12" stroke="#f4f5f7" strokeOpacity="0.72" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M19.5 16.5V18.5C19.5 19.05 19.05 19.5 18.5 19.5H16" stroke="#f4f5f7" strokeOpacity="0.72" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M11.6 19.8V13.8C11.6 12.1 12.8 11 14.5 11H16.1M10.4 15.2H15.1" stroke="#f4f5f7" strokeWidth="2" strokeLinecap="round" />
      <path d="M19.2 6.8L20 8.8L22 9.6L20 10.4L19.2 12.4L18.4 10.4L16.4 9.6L18.4 8.8L19.2 6.8Z" fill="var(--accent)" />
    </svg>
  );
}
