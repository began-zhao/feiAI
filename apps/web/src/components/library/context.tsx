"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/client";
import type { Action, Library } from "@/lib/library";
import { toast } from "../toast";

type EditPicker = { tab: "recent" | "products" | "starred"; query: string; scroll: number };
type CaseReturn = {
  id: string;
  scroll: number;
  order: string;
  filter: string;
  query: string;
  ranking?: Map<string, number>;
};
const Context = createContext<{
  editPicker: React.RefObject<EditPicker | null>;
  caseReturn: React.RefObject<CaseReturn | null>;
  data: Library | null;
  refresh: () => Promise<void>;
  seen: Record<string, number>;
  markSeen: (result: string, created: number) => void;
  save: (a: Action, message?: string) => Promise<boolean>;
} | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const editPicker = useRef<EditPicker | null>(null);
  const caseReturn = useRef<CaseReturn | null>(null);
  const [data, setData] = useState<Library | null>(null);
  const [seen, setSeen] = useState<Record<string, number>>({});
  const storageKey = data?.me && "feiai:reviews:" + data.me;
  useEffect(() => {
    if (!storageKey) return;
    try {
      setSeen(JSON.parse(localStorage.getItem(storageKey) ?? "{}") ?? {});
    } catch {
      setSeen({});
    }
  }, [storageKey]);
  const markSeen = useCallback((result: string, created: number) => {
    if (!storageKey || (seen[result] ?? 0) >= created) return;
    const next = { ...seen, [result]: created };
    setSeen(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // 浏览器禁用存储时，只保留当前页面的已读状态。
    }
  }, [storageKey, seen]);
  const request = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++request.current;
    const result = await api<Library>("/api/library");
    if (id !== request.current) return;
    if (result.ok) setData(result.data);
    else toast.error(result.error);
  }, []);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 60000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);
  const save = useCallback(
    async (body: Action, message?: string) => {
      const res = await api("/api/library", { body });
      if (!res.ok) {
        toast.error(res.error);
        return false;
      }
      if (message) toast.success(message);
      await refresh();
      return true;
    },
    [refresh],
  );
  return <Context.Provider value={{ data, save, refresh, seen, markSeen, caseReturn, editPicker }}>{children}</Context.Provider>;
}

export function useLibrary() {
  return useContext(Context)!;
}
