"use client";

import { useCallback, useRef, useState } from "react";

const LIMIT = 100;
/** 同一个字段连续修改（比如打字、拖动数值）在这段时间内合并成一步撤销 */
const MERGE_MS = 800;

/**
 * 撤销重做。三种写法：
 * - set(fn)：普通修改，记一步；
 * - set(fn, "layer.size")：同一个 key 短时间内的连续修改合并成一步；
 * - begin() … set(fn) … end()：拖动、缩放这类手势，整个过程只记一步。
 */
export function useHistory<T>(initial: T) {
  const [state, setState] = useState({ value: initial, past: [] as T[], future: [] as T[] });
  const latest = useRef(state);
  latest.current = state;
  const merge = useRef<{ key: string; at: number } | null>(null);
  const gesture = useRef<T | null>(null);

  const set = useCallback((fn: (v: T) => T, key?: string) => {
    setState((s) => {
      const next = fn(s.value);
      if (next === s.value) return s;
      if (gesture.current !== null) return { ...s, value: next };
      const now = Date.now();
      const m = merge.current;
      merge.current = key ? { key, at: now } : null;
      if (key && m && m.key === key && now - m.at < MERGE_MS) return { ...s, value: next };
      return { value: next, past: [...s.past, s.value].slice(-LIMIT), future: [] };
    });
  }, []);

  const begin = useCallback(() => {
    gesture.current = latest.current.value;
    merge.current = null;
  }, []);

  const end = useCallback(() => {
    const start = gesture.current;
    gesture.current = null;
    if (start === null) return;
    setState((s) => (s.value === start ? s : { value: s.value, past: [...s.past, start].slice(-LIMIT), future: [] }));
  }, []);

  const undo = useCallback(() => {
    merge.current = null;
    setState((s) => (s.past.length ? { value: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.value, ...s.future] } : s));
  }, []);

  const redo = useCallback(() => {
    merge.current = null;
    setState((s) => (s.future.length ? { value: s.future[0]!, past: [...s.past, s.value], future: s.future.slice(1) } : s));
  }, []);

  return {
    value: state.value,
    set,
    begin,
    end,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}
