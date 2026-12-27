export const methodId = () => crypto.getRandomValues(new Uint32Array(3)).join("-");

export async function copyPrompt(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* 部分嵌入页只允许同步复制 */
    }
  }
  const previous = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;opacity:0;left:0;top:0";
  (previous?.closest("[role=dialog]") ?? document.body).appendChild(field);
  try {
    field.select();
    if (!document.execCommand("copy")) throw Error("复制受限，请手动选择提示词复制");
  } finally {
    field.remove();
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  }
}
