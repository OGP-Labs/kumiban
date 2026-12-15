// SPDX-License-Identifier: FSL-1.1-MIT
// One loader state for the web app: the data, and the error when the request failed. A failed first load leaves data null
// and failed true, so the caller shows the "Couldn’t load …" state with Try again (src/web/ui/loading.tsx LoadError) instead
// of an empty list that looks real. A failed refresh keeps the last data that loaded.
import { useCallback, useEffect, useRef, useState } from "react";
import type { DependencyList } from "react";

export interface Load<T> { data: T | null; error: unknown; failed: boolean; reload: () => Promise<void>; setData: (v: T | null) => void }

export function useLoad<T>(fetch: (() => Promise<T>) | null, deps: DependencyList): Load<T> {
  const [s, setS] = useState<{ data: T | null; error: unknown }>({ data: null, error: null });
  const f = useRef(fetch); f.current = fetch;
  const reload = useCallback(async () => {
    if (!f.current) return;
    try { const data = await f.current(); setS({ data, error: null }); }
    catch (error) { setS((x) => ({ data: x.data, error })); }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload(); }, deps); // the last data stays shown while the next loads, as before
  const setData = useCallback((data: T | null) => setS({ data, error: null }), []);
  return { data: s.data, error: s.error, failed: s.error !== null && s.data === null, reload, setData };
}
