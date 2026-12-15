// SPDX-License-Identifier: FSL-1.1-MIT
// Board values the server enforces and the web app shows: one home for each.

export const MAX_LISTS = 10; // lists a new board or a board proposal starts with
// the 12 preset backgrounds (SPEC §7 Board menu); the web draws them as var(--bgp-<id>)
export const BG_PRESETS = ["ocean", "forest", "plum", "night", "slate", "sunset", "sky", "aurora", "berry", "peach", "mint", "sand"] as const;
export type BgPreset = (typeof BG_PRESETS)[number];

// "Mobile app v3" → MAV; one word → its first three letters (SPEC §7 New board)
export function prefixFrom(name: string): string {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const p = words.length > 1 ? words.map((w) => w[0]).join("") : (words[0] ?? "");
  return p.slice(0, 3) || "B";
}

export const PROPOSAL_DAYS = 7; // a board or memory proposal expires after this many days without an answer

// Free plan (SPEC §6b), enforced on the server while billing is on
export const FREE_BOARDS = 3; // boards only: Free has no card limit (SPEC "Free card limit: removed")
// the copy for a new board over the limit (New board dialog, a board proposal's Create board)
export const boardLimitMessage = (workspace: string) => `${workspace} is on the Free plan, which has ${FREE_BOARDS} boards. Upgrade to Pro, or archive a board, then create this one.`;

// 1.6.0 (D-29): a card is done when it is marked done or sits in its board's last list (src/server/done.ts is the
// same rule in SQL)
export const cardDone = (k: { done: boolean; listId: string }, lastListId: string | null | undefined) => k.done || (!!lastListId && k.listId === lastListId);
