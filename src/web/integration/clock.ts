// SPDX-License-Identifier: FSL-1.1-MIT
// 1.6.0: time-based statuses never go stale. Screens that show a session status take the response's server time
// (`now`), and this hook gives them that clock moving on: the current time corrected for the gap between the server's
// and this browser's clocks, ticking every 15 s. They recompute each status from the row's raw times (restatus,
// src/shared/session-status.ts), the same rules the server uses.
import { useEffect, useMemo, useState } from "react";

export const TICK_MS = 15e3;
export function useNow(serverNow?: string | Date | null): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setT(Date.now()), TICK_MS); return () => clearInterval(i); }, []);
  // the offset is measured when a response arrives; a new response measures it again
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const off = useMemo(() => { const s = serverNow ? new Date(serverNow).getTime() : NaN; return Number.isNaN(s) ? 0 : s - Date.now(); }, [serverNow]);
  return t + off;
}
