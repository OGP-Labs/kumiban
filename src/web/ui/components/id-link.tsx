// SPDX-License-Identifier: FSL-1.1-MIT
// 1.3.2: web addresses never contain a uuid. Where a page knows a board, card or decision only by its id, the
// link points at the list it lives in and, on click, looks up the short address (PAY board, PAY-12, D-12) and goes
// there. Anything the person can't see stays on the list.
import type { ReactNode } from "react";
import { useNavigate } from "react-router";

import type { BoardRef } from "../../integration/types.ts";
import { boardHref, cardHref, decisionHref } from "../../integration/paths.ts";
import { wsBase } from "../../integration/ws-path.ts";
import { loadBoard } from "../../integration/boards.ts";
import { loadCard } from "../../integration/cards.ts";
import { loadDecision } from "../../integration/decisions.ts";

export type IdKind = "board" | "card" | "decision";
export async function pathOf(kind: IdKind, id: string): Promise<string> {
  try {
    if (kind === "board") return boardHref((await loadBoard<{ board: BoardRef }>(id)).board);
    if (kind === "card") return cardHref((await loadCard<{ card: { ref: string } }>(id)).card.ref);
    return decisionHref((await loadDecision<{ decision: { number: number | null } }>(id)).decision);
  } catch { return fallback(kind); }
}
const fallback = (kind: IdKind) => (kind === "decision" ? `${wsBase()}/decisions` : wsBase());

export function useGoById() {
  const nav = useNavigate();
  return (kind: IdKind, id: string) => { void pathOf(kind, id).then((p) => nav(p)); };
}

export function IdLink({ kind, id, className, title, children, onClick }: { kind: IdKind; id: string; className?: string; title?: string; children: ReactNode; onClick?: () => void }) {
  const go = useGoById();
  return <a href={fallback(kind)} className={className} title={title} onClick={(e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); onClick?.(); go(kind, id);
  }}>{children}</a>;
}
