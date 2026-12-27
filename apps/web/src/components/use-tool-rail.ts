import { useEffect, useState, type KeyboardEvent } from "react";

export function useToolRail(open: boolean) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (open) setPaused(true);
  }, [open]);

  // 关闭时指针或焦点可能仍在入口上，等下一次主动移入或键盘导航再展开。
  return {
    "data-compact": open || paused || undefined,
    onPointerEnter: () => {
      if (!open) setPaused(false);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Tab" && !open) setPaused(false);
    },
  };
}
