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
