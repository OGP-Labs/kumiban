// SPDX-License-Identifier: FSL-1.1-MIT
// What a push says (SPEC §6.4 "Push", "What a push contains", 1.25.3). Pure: the engine resolves the names, this file
// only words and cuts them. Title = where ("{Workspace} · {Board}", at most 60 characters, the board cut first).
// Body = two lines: line 1 what happened and who, with the card id; line 2 the item. At most 160 characters in all.
// Minimal content: the workspace as the title, line 1 without names of things, no line 2.
import type { NotifyEvent } from "../db/schema.ts";

export const TITLE_MAX = 60, BODY_MAX = 160, EXCERPT_MAX = 120, NAME_MAX = 40, BOARD_MIN = 4;
const SEP = " · ";

// one line: whitespace collapsed, at most n characters, an ellipsis when cut
export const cut = (s: string, n = BODY_MAX) => {
  const cs = [...s.replace(/\s+/g, " ").trim()];
  return cs.length > n ? `${cs.slice(0, Math.max(0, n - 1)).join("").trimEnd()}…` : cs.join("");
};
const len = (s: string) => [...s].length;
// a whole body: each line cut as above, the newlines kept, at most 160 characters in all
export const cutBody = (s: string) => {
  const cs = [...s.split("\n").map((l) => cut(l)).filter(Boolean).join("\n")];
  return cs.length > BODY_MAX ? `${cs.slice(0, BODY_MAX - 1).join("").trimEnd()}…` : cs.join("");
};

export type PushKind = "ask" | "answer" | "mention" | "reply" | "comment" | "chat" | "assign" | "moved" | "due" | "overdue" | "limit" | "unpicked" | "reminder" | "summary" | "test";
export interface PushFacts {
  kind: PushKind;
  workspace: string;
  board?: string | null; // the board the item is on; none for chat, limit and the like
  who?: string | null; // the agent or person who did it
  card?: string | null; // the card id, e.g. PAY-142; never cut
  item?: string | null; // line 2: the question, the card title or the excerpt
  option?: string | null; // answer: the option picked
  list?: string | null; // moved: the list it moved to
  when?: string | null; // due: "tomorrow" or "today"; reminder: how long one decision waited ("3 h")
  count?: number; // reminder and summary
  minimal: boolean;
}

// "{Workspace} · {Board}", else "{Workspace}"; over 60 characters the board is cut first, and left out when fewer than
// 4 of its characters would remain
export function pushTitle(workspace: string, board?: string | null) {
  const ws = cut(workspace, TITLE_MAX), b = board ? cut(board, TITLE_MAX) : "";
  if (!b) return ws;
  const room = TITLE_MAX - len(ws) - len(SEP);
  return room >= BOARD_MIN ? `${ws}${SEP}${cut(b, room)}` : ws;
}

// the summary's line 2: "2 decisions, 1 answer, 3 comments", in a fixed order
const TALLY: [NotifyEvent, string, string][] = [["ask", "decision", "decisions"], ["answer", "answer", "answers"], ["mention", "mention", "mentions"], ["comment", "comment", "comments"], ["chat", "chat reply", "chat replies"], ["assign", "card assigned", "cards assigned"], ["moved", "card moved", "cards moved"], ["due", "due date", "due dates"], ["limit", "spending limit", "spending limits"], ["reminder", "reminder", "reminders"]];
export function summaryLine(evs: NotifyEvent[]) {
  return TALLY.map(([ev, one, many]) => { const n = evs.filter((e) => e === ev).length; return n ? `${n} ${n === 1 ? one : many}` : ""; }).filter(Boolean).join(", ");
}

export function pushFormat(f: PushFacts): { title: string; body: string } {
  const who = cut(f.who || "Someone", NAME_MAX), on = f.card ? `${SEP}${f.card}` : "", card = f.card || "A card", n = f.count ?? 1;
  const line1: Record<PushKind, string> = {
    ask: `${who} asks you${on}`,
    answer: `${who} answered${on}`,
    mention: `${who} mentioned you${on}`,
    reply: `${who} replied${on}`,
    comment: `${who} commented${on}`,
    chat: `${who} replied in chat`,
    assign: `${who} assigned you${on}`,
    moved: f.minimal || !f.list ? `${card} moved` : `${card} moved to ${cut(f.list, NAME_MAX)}`,
    due: `${card} is due ${f.when || "tomorrow"}`,
    overdue: `${card} is overdue`,
    limit: `${who} stopped: spending limit`,
    unpicked: `${who} hasn't picked this up${on}`,
    reminder: n === 1 ? `Waiting on you${f.when ? ` ${f.when}` : ""}` : `${n} decisions waiting on you`,
    summary: `${n} ${n === 1 ? "thing" : "things"} waited for you`,
    test: "Test push",
  };
  const l1 = line1[f.kind];
  if (f.minimal && f.kind !== "test") return { title: pushTitle(f.workspace), body: l1 };
  const room = BODY_MAX - len(l1) - 1, item = f.item ?? "";
  let l2: string;
  if (f.kind === "answer" && f.option) {
    const opt = ` → ${cut(f.option, NAME_MAX)}`;
    l2 = item ? `${cut(item, Math.max(1, room - len(opt)))}${opt}` : cut(f.option, NAME_MAX);
  } else {
    const fixed: Partial<Record<PushKind, string>> = { limit: "Raise the limit to let it continue", test: "Push works on this device.", unpicked: item || "Your chat message" };
    const max = f.kind === "mention" || f.kind === "reply" || f.kind === "chat" ? EXCERPT_MAX : BODY_MAX;
    l2 = cut(fixed[f.kind] ?? item, Math.min(max, room));
  }
  l2 = cut(l2, room);
  return { title: pushTitle(f.workspace, f.board), body: l2 && room >= 2 ? `${l1}\n${l2}` : l1 };
}
