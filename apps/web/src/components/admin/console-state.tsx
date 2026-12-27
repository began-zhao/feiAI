"use client";

import { createContext, useContext, useRef, useState, type ReactNode } from "react";
import type { ConsoleTab } from "./console-header";

function useConsoleState() {
  const [scope, setScope] = useState<"mine" | "team">("mine");
  const [channel, setChannel] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"all" | "admin" | "disabled">("all");
  const [params, setParams] = useState({
    tool: "scene" as "scene" | "white_bg" | "video", product: "", template: "", model: "",
    aspectRatio: "3:4", count: 1, duration: 5, lang: "cURL",
  });
  const scroll = useRef<Partial<Record<ConsoleTab, number>>>({});
  return { params, setParams, scope, setScope, channel, setChannel, query, setQuery, role, setRole, scroll };
}

const ConsoleContext = createContext<ReturnType<typeof useConsoleState> | null>(null);
export const useConsole = () => useContext(ConsoleContext)!;

export function ConsoleProvider({ children }: { children: ReactNode }) {
  const state = useConsoleState();
  return <ConsoleContext.Provider value={state}>{children}</ConsoleContext.Provider>;
}
