// SPDX-License-Identifier: FSL-1.1-MIT
// Undo toasts (SPEC §11d item 11): every one lasts 7 s, has an Undo button and answers ⌘Z / Ctrl+Z, and says
// "<thing> <past verb>". Pure, so test/move-workspace-undo.test.ts checks the copy against the SPEC's table.

export const UNDO_MS = 7000; // how long an undo toast stays (the server keeps a little slack: src/server/removals.ts)
export const TOAST_MS = 2800; // a toast without Undo (prototype components/toasts.js)

// "https://hooks.northwind.dev/kumiban" → "hooks.northwind.dev"
export function hostOf(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}
const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

export const undoCopy = {
  // the SPEC's table
  boardMember: (person: string, board: string) => `${person} removed from ${board}`,
  invite: (email: string) => `Invite for ${email} revoked`,
  decisionWithdrawn: () => "Decision withdrawn",
  picture: () => "Picture removed",
  webhook: (url: string) => `Webhook to ${hostOf(url)} deleted`,
  listArchived: (list: string) => `List “${list}” archived`,
  boardArchived: (board: string) => `${board} archived`,
  cardsArchived: (n: number, list: string) => `${cards(n)} in “${list}” archived`,
  // the same pattern everywhere else an action can be undone
  moved: (workspace: string) => `Moved to ${workspace}`,
  cardArchived: (ref: string) => `${ref} archived`,
  cardDeleted: (ref: string) => `${ref} deleted`,
  boardDeleted: (board: string) => `${board} deleted`,
  listDeleted: (list: string) => `List “${list}” deleted`,
  cardsMoved: (n: number, list: string) => `${cards(n)} moved to “${list}”`,
  listSorted: (list: string) => `List “${list}” sorted`,
  listMoved: (list: string, dir: "left" | "right") => `Moved “${list}” ${dir}`,
  // Delete list with cards (prototype board.js delete list): a full sentence each
  listDeletedMoved: (n: number, to: string) => `List deleted. ${cards(n)} moved to ${to}.`,
  listDeletedArchived: (n: number) => `List deleted. ${cards(n)} archived.`,
  // SPEC §11h item 4: name what went
  fileRemoved: (file: string) => `“${file}” removed`,
  checklistDeleted: (title: string) => `Checklist “${title}” deleted`,
  itemDeleted: () => "Checklist item deleted",
  commentDeleted: () => "Comment deleted",
  decisionArchived: () => "Decision archived",
  labelDeleted: (name: string) => (name ? `Label “${name}” deleted` : "Label deleted"),
  memberRemoved: (person: string, workspace: string) => `${person} removed from ${workspace}`,
  agentRemoved: (agent: string) => `${agent} removed`,
  agentOffCard: (agent: string, ref: string) => `${agent} removed from ${ref}`,
};

// ⌘Z / Ctrl+Z (and Z, SPEC §8) when not typing: typing keeps the browser's own text undo
export function isUndoKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }): boolean {
  return (e.key === "z" || e.key === "Z") && !e.altKey && !e.shiftKey && (!!e.metaKey !== !!e.ctrlKey);
}
