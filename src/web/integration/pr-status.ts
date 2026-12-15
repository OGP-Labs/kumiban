// SPDX-License-Identifier: FSL-1.1-MIT
// Pull request status for a card or a decision (GET /cards/:id/pr-status, /decisions/:id/pr-status); the chip that
// shows it is ui/components/chips.tsx.
import { useEffect, useState } from "react";
import { get } from "./api.ts";

export interface PrStatus { repo: string; number: number; state: "open" | "draft" | "merged" | "closed"; checks: "passing" | "failing" | "pending" | null; title: string; at: string }
export interface PrStatuses { github: boolean; statuses: Record<string, PrStatus | null> }

// kind and id: the card or decision whose pull requests to read (null: none); key: what should make it read again (the PR URLs)
export function usePrStatus(kind: "cards" | "decisions", id: string | null, key: string): Record<string, PrStatus | null> {
  const [s, setS] = useState<Record<string, PrStatus | null>>({});
  useEffect(() => {
    if (!id || !key) { setS({}); return; }
    let on = true;
    get<PrStatuses>(`/${kind}/${id}/pr-status`).then((r) => { if (on) setS(r.statuses); }, () => { /* no status: the plain link */ });
    return () => { on = false; };
  }, [kind, id, key]);
  return s;
}
