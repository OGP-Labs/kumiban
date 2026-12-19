// SPDX-License-Identifier: FSL-1.1-MIT
// Agents page and Manage › Sessions: open sessions first, live ones (Working, Listening) before idle ones; ended ones
// fold into one "N ended" row. v1.3.0: by `status` (1.2's `state`/`live` still read while a payload lacks it).
// 1.19.1: within each group, in the order the sessions started, so a refresh (the server lists by last seen) or a
// session switching between Working and Listening never moves a row.
import { isActive, isOpen } from "../../../shared/session-status.ts";
import type { StatusIn } from "../../../shared/session-status.ts";

type Started = StatusIn & { startedAt?: string | null };
const byStart = (x: Started, y: Started) => (x.startedAt ? Date.parse(x.startedAt) : 0) - (y.startedAt ? Date.parse(y.startedAt) : 0);
export const splitSessions = <T extends Started>(ss: T[]) => {
  const open = ss.filter(isOpen);
  return { open: [...open.filter(isActive).sort(byStart), ...open.filter((s) => !isActive(s)).sort(byStart)], ended: ss.filter((x) => !isOpen(x)).sort(byStart) };
};
// 1.19.1: the boards an agent works on, as chips in the workspace's board order (not the order its sessions were seen)
export const agentBoards = <B extends { id: string }>(ids: (string | null | undefined)[], boards: B[]) => { const set = new Set(ids); return boards.filter((b) => set.has(b.id)); };

// 1.21.0 (SPEC §11l) the chat's To picker. Label: the session's board, plus its branch when another open session has the
// same board ("Payments v2 · feat/retries"). Second line: its cards, else its task, then when it started ("On PAY-142 ·
// started 10:24"; a day or more ago reads as an age).
type ToRow = Started & { sessionId: string; boardName: string; branch: string | null; task: string | null; cards?: { ref: string }[] };
export const toLabel = (t: ToRow, all: ToRow[]) => (t.branch && all.some((x) => x.sessionId !== t.sessionId && isOpen(x) && x.boardName === t.boardName) ? `${t.boardName} · ${t.branch}` : t.boardName);
export function toSub(t: ToRow, now: number, age: (iso: string) => string) {
  const on = t.cards?.length ? `On ${t.cards.map((k) => k.ref).join(", ")}` : t.task ?? "", at = t.startedAt ? Date.parse(t.startedAt) : NaN;
  const started = Number.isNaN(at) ? "" : `started ${now - at < 864e5 ? new Date(at).toTimeString().slice(0, 5) : age(t.startedAt!)}`;
  return [on, started].filter(Boolean).join(" · ");
}
