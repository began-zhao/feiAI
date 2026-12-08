"use client";

import { useEffect, useState } from "react";
import { Icon } from "./icon";

export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`;
    setTheme(next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"}
      title={theme === "dark" ? "浅色主题" : "深色主题"}
      className="grid size-8 place-items-center rounded-lg text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg"
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}
