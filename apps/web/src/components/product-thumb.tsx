import type { ProductView } from "@/lib/types";

/** 商品缩略图：有图显示图（默认用棋盘格衬底；列表展台可关闭棋盘格改用外层 studio-stage），没图显示名称首字。 */
export function ProductThumb({
  product,
  className = "",
  checker = true,
}: {
  product: ProductView;
  className?: string;
  checker?: boolean;
}) {
  return (
    <span className={`${checker ? "checker " : ""}relative block shrink-0 overflow-hidden ${className}`}>
      {product.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- 存储文件走 /api/files，不需要 next/image 优化
        <img src={product.imageUrl} alt="" className="absolute inset-0 size-full object-contain" />
      ) : (
        <span className="absolute inset-0 grid place-items-center text-sm font-medium text-fg-2">
          {product.name.slice(0, 1)}
        </span>
      )}
    </span>
  );
}
