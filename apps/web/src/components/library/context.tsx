"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/client";
import type { Action, Library } from "@/lib/library";
import { toast } from "../toast";

const Context = createContext<{
  data: Library | null;
  save: (a: Action, message?: string) => Promise<boolean>;
} | null>(null);

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Library | null>(null);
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
  return <Context.Provider value={{ data, save }}>{children}</Context.Provider>;
}

export function useLibrary() {
  return useContext(Context)!;
}
