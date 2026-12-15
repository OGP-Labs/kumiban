// SPDX-License-Identifier: FSL-1.1-MIT
// Shared agent memory in the web app (v1.3.0, SPEC §6.2d and §11e item 25): the payload shapes of
// GET /api/workspaces/:id/memory and the pure helpers the Memory tab, the board menu and the proposal card share.
// No React here, so test/release-1-3-0-memory-ui.test.ts runs it directly.

import { firstName } from "./card-people.ts";
import { MEMORY_TYPES, TITLE_MAX, WHY_MAX } from "../../../shared/memory.ts";
import type { MemoryType } from "../../../shared/memory.ts";
export { MEMORY_TYPES, TITLE_MAX, WHY_MAX };
export type { MemoryType };
export type MemoryScope = "workspace" | "board";
export const TYPE_LABEL: Record<MemoryType, string> = { rule: "Rule", convention: "Convention", lesson: "Lesson", feedback: "Feedback", fact: "Fact", preference: "Preference" };
// each type's one-line meaning: the type chips' tooltips and the line under the edit dialog's select (prototype MEMT_HINT)
export const TYPE_HINT: Record<MemoryType, string> = {
  rule: "Something agents must or must not do.", convention: "How this team does a thing.", lesson: "What went wrong once, and how to avoid it.",
  feedback: "What a person said about agents’ work: keep doing it, or stop.", fact: "Something true about the code or the product.", preference: "A person’s taste, when there’s no rule.",
};
// the Memory tab's second chip row: the types in use, in MEMORY_TYPES order; shown only when two or more are in use
export const typesInUse = (rows: { type: string }[]) => MEMORY_TYPES.filter((t) => rows.some((r) => r.type === t));

export interface MemoryBoard { id: string; name: string; prefix: string }
export interface MemoryEntry {
  id: string; scope: MemoryScope; board: MemoryBoard | null; title: string; type: MemoryType; typeLabel: string; why: string; on: boolean;
  author: { type: "user" | "agent"; id: string | null; name: string }; addedBy: { id: string; name: string } | null; proposalId: string | null;
  createdAt: string; updatedAt: string; canEdit: boolean;
}
export type MemoryStatus = "pending" | "added" | "declined" | "expired" | "closed";
export interface MemoryProposalView {
  kind: "memory"; id: string; workspaceId: string; status: MemoryStatus; title: string; type: MemoryType; why: string; scope: MemoryScope;
  board: MemoryBoard | null; memoryId: string | null; edited: boolean; note: string | null; agent: { id: string; name: string } | null;
  from: { sessionId: string; repo: string | null; branch: string | null; line: string } | null;
  canAdd: boolean; canDecline: boolean; addNote: string | null; at: string; decidedAt: string | null; expiresAt: string;
}
export interface MemoryList { canAdd: boolean; memories: MemoryEntry[]; pending: MemoryProposalView[] }

// the filter chips: All, Whole workspace, each board. In the address as ?show=workspace or ?show=<board id>.
export type MemoryFilter = "all" | "workspace" | { board: string };
export const filterOf = (q: string | null): MemoryFilter => (!q || q === "all" ? "all" : q === "workspace" ? "workspace" : { board: q });
export const filterKey = (f: MemoryFilter) => (typeof f === "string" ? f : f.board);
export function matches(f: MemoryFilter, x: { scope: MemoryScope; board: { id: string } | null }) {
  if (f === "all") return true;
  if (f === "workspace") return x.scope === "workspace";
  return x.scope === "board" && x.board?.id === f.board;
}
export const filterMemories = <T extends { scope: MemoryScope; board: { id: string } | null }>(rows: T[], f: MemoryFilter) => rows.filter((r) => matches(f, r));

// "Agent memory · N" on the board menu: the board's entries that agents see (on)
export const onCount = (rows: { on: boolean }[]) => rows.filter((r) => r.on).length;

export const typeLabel = (t: string) => TYPE_LABEL[t as MemoryType] ?? t;
export const scopeName = (x: { scope: MemoryScope; board: { name: string } | null }) => (x.scope === "workspace" ? "Whole workspace" : x.board?.name ?? "A board");

// the meta line under an entry: "Whole workspace · added by Lena" / "Payments · proposed by Claude Code · Lena, approved
// by Ana" (SPEC §11h item 6: the approver's first name; "approved" alone when that person is gone)
export function whoLine(m: Pick<MemoryEntry, "author" | "addedBy">) {
  if (m.author.type === "agent") return `proposed by ${m.author.name}, approved${m.addedBy ? ` by ${firstName(m.addedBy.name)}` : ""}`;
  return `added by ${m.author.name}`;
}

// the scope a form value stands for: "workspace" or a board id
export const scopeValue = (x: { scope: MemoryScope; board: { id: string } | null }) => (x.scope === "workspace" || !x.board ? "workspace" : x.board.id);
export const scopeBody = (v: string) => (v === "workspace" ? { scope: "workspace" as const, boardId: null } : { scope: "board" as const, boardId: v });

// what the form sends; null when the title is missing
export interface MemoryDraft { title: string; type: MemoryType; why: string; scope: string }
export function draftBody(d: MemoryDraft) {
  const title = d.title.trim().replace(/\s+/g, " ");
  if (!title) return null;
  return { title: title.slice(0, TITLE_MAX), type: d.type, why: d.why.trim().slice(0, WHY_MAX), ...scopeBody(d.scope) };
}

// the answered memory proposal's footer line (SPEC §11e item 25)
export function proposalResult(p: Pick<MemoryProposalView, "status" | "edited" | "note" | "scope" | "board">, agent: string) {
  switch (p.status) {
    case "added": return `Added to memory${p.edited ? " after editing" : ""}. Agents on ${scopeName(p)} see it from their next start.`;
    case "declined": return `Declined${p.note ? `: “${p.note}”.` : "."} ${agent} was told.`;
    case "expired": return `No answer in 7 days, so it expired. ${agent} was told and can propose again.`;
    case "closed": return `Closed: it can’t be added any more, so ${agent} was told no.`;
    default: return "";
  }
}
