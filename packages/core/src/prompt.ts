import type { Product, Template, ToolKind } from "@feiai/db";

const KEEP_PRODUCT =
  "保持商品本身的外形、颜色、材质、Logo 和印刷文字完全不变，不要改动商品，不要在画面中添加任何文字或水印。";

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
