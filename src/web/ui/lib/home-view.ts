// SPDX-License-Identifier: FSL-1.1-MIT
// Home's pure rules (prototype screens/home.js): the due chip on Cards that need you and when
// Recently opened shows. No React here, so test/release-1-3-3-home.test.ts runs it directly.
import { calendarDate } from "../../../shared/dates.ts";

// "Cards that need you" shows 5, then "Show N more" (DECISIONS.md 2026-12-10)
export const NY_CAP = 5;
export const RECENT_MAX = 4;

// the prototype's dueChip: Overdue in --bad, else neutral (1.21.0: due soon is no longer amber; the words say it, "Today ·",
// "Tomorrow ·"). Cards here are never done.
export function dueChip(due: string, now = new Date()): { text: string; cls: "c-bad" | "c-n" } {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const d = new Date(`${due}T00:00:00`);
  const diff = Math.round((d.getTime() - today.getTime()) / 86400e3);
  const txt = calendarDate(due);
  return { text: `${diff < 0 ? "Overdue · " : diff === 0 ? "Today · " : diff === 1 ? "Tomorrow · " : ""}${txt}`, cls: diff < 0 ? "c-bad" : "c-n" };
}

// Recently opened: up to 4 boards you opened last, only when the workspace has more than 4 boards and you opened 2 or more
export function recentToShow<T extends { id: string }>(recentIds: string[], boards: T[]): T[] {
  if (boards.length <= RECENT_MAX) return [];
  const l = recentIds.map((id) => boards.find((b) => b.id === id)).filter((b): b is T => !!b).slice(0, RECENT_MAX);
  return l.length >= 2 ? l : [];
}

// The board card face's due chip (SPEC §11m.5, prototype screens/board.js cardHTML): due soon is neutral and the words say
// it, "Today" or "Tomorrow" (title "Due today · Dec 20"); overdue stays --bad; done is --ok.
export function cardFaceDue(due: string, done: boolean, now = new Date()): { text: string; title: string; cls: "" | " pill b-ok" | " pill b-bad" } {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(`${due}T00:00:00`).getTime() - today.getTime()) / 86400e3);
  const txt = calendarDate(due);
  if (done) return { text: txt, title: "Complete", cls: " pill b-ok" };
  if (diff < 0) return { text: txt, title: "Overdue", cls: " pill b-bad" };
  const soon = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : "";
  return soon ? { text: soon, title: `Due ${soon.toLowerCase()} · ${txt}`, cls: "" } : { text: txt, title: "Due", cls: "" };
}
