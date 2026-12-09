import type { Product, Template, ToolKind } from "@feiai/db";

const KEEP_PRODUCT =
  "保持商品本身的外形、颜色、材质、Logo 和印刷文字完全不变，不要改动商品，不要在画面中添加任何文字或水印。";

const KEEP_PRODUCT_VIDEO =
  "商品的外形、颜色、Logo 和印刷文字始终保持不变，不要变形或融化，不要出现新的文字、字幕或水印，镜头运动平稳流畅。";

/**
 * 把「场景模板 + 商品信息 + 用户补充描述」拼成发给模型的提示词。
 * 运营不需要会写提示词，选模板即可；补充描述是可选的。
 */
export function buildPrompt(args: {
  tool: ToolKind;
  template?: Pick<Template, "prompt"> | null;
  product?: Pick<Product, "name" | "sellingPoints"> | null;
  userPrompt?: string;
}): string {
  const { tool, template, product } = args;
  const userPrompt = args.userPrompt?.trim();

  if (tool === "free") return userPrompt ?? "";

  // 图生视频：画面已经由首帧决定，提示词只描述运动（镜头模板 + 补充描述）
  if (tool === "video") {
    const parts: string[] = [];
    if (template) parts.push(template.prompt);
    if (product) parts.push(`画面中的商品是「${product.name}」`);
    if (userPrompt) parts.push(userPrompt);
    parts.push(KEEP_PRODUCT_VIDEO);
    return parts.join("。").replace(/。。+/g, "。");
  }

  const parts: string[] = [];
  if (template) parts.push(template.prompt);
  if (product) {
    const points = product.sellingPoints.length ? `（卖点：${product.sellingPoints.join("、")}）` : "";
    parts.push(`画面主体是参考图中的商品「${product.name}」${points}`);
  }
  if (userPrompt) parts.push(userPrompt);
  if (product) parts.push(KEEP_PRODUCT);
  return parts.join("。").replace(/。。+/g, "。");
}
