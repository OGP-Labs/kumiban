// SPDX-License-Identifier: FSL-1.1-MIT
// The Decisions list row's meta line (1.2.1), kept free of React so it can be unit-tested.
import type { DecisionRow } from "../../integration/types.ts";
import { ago } from "./activity-text.ts";

// a list row's meta (1.2.1): "to Ana Ruiz" (or "to you", "Answered") first, the board unless one board is filtered;
// asks/label are the tooltip and the accessible name
// dnum (SPEC §11e item 13): "D-12" starts the meta line and the accessible name; empty for a decision with no number
export const dnum = (n: number | null | undefined) => (n ? `D-${n}` : "");
// SPEC §11f item 1: `lead` starts the first meta line ("to you", "to Sam Lee", "Answered by Sam Lee") and is
// never cut; the product, D-12 and the card id go on a second line that shrinks first.
// 1.4.0 (prototype decRowMeta): "Answered by you" / "Answered by <name>" / "Answered by someone", "Withdrawn"; the row's
// time is when it was asked while open, else when it was answered
export const rowTime = (r: Pick<DecisionRow, "status" | "createdAt" | "reopenedAt"> & { answer?: DecisionRow["answer"] }) => (r.status === "open" ? r.reopenedAt ?? r.createdAt : r.answer?.at ?? r.createdAt);
export function rowMeta(r: Pick<DecisionRow, "status" | "to" | "from" | "board" | "lastActivityAt" | "number"> & { answer?: DecisionRow["answer"] }, me: string, showBoard: boolean, age: (iso: string) => string = ago) {
  const lead = r.status === "resolved" ? `Answered by ${r.answer?.byId && r.answer.byId === me && r.answer.byType !== "agent" ? "you" : r.answer?.by ?? "someone"}` : r.status === "withdrawn" ? "Withdrawn" : r.status === "open" && r.to ? (r.to.id === me ? "to you" : `to ${r.to.name}`) : "";
  const asks = r.status === "open" && r.to ? `${r.from.name} asks ${r.to.id === me ? "you" : r.to.name}` : `Asked by ${r.from.name}`;
  const num = dnum(r.number);
  // the avatar tooltip is always "Asked by <asker>" (prototype decisionsView row); the accessible name keeps who it waits on
  return { num, lead, board: showBoard, asks, tip: `Asked by ${r.from.name}`, label: [num, asks, showBoard ? r.board.name : "", r.status === "resolved" ? "Answered" : "", age(r.lastActivityAt)].filter(Boolean).join(", ") };
}
