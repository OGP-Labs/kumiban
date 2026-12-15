// SPDX-License-Identifier: FSL-1.1-MIT
// The board form shared by New board and a board proposal's Edit first (1.2.0): pure helpers, so they can be tested
// without a browser. Enter never creates the board by accident: in a list name it adds a list after it, elsewhere it
// does nothing; Cmd/Ctrl+Enter (or the Create board button) creates.
import { DEFAULT_BOARD_LISTS } from "../../../shared/workflow.ts";
import { MAX_LISTS, prefixFrom } from "../../../shared/boards.ts";

export { MAX_LISTS };
export const DEFAULT_LISTS = [...DEFAULT_BOARD_LISTS]; // the default template (src/shared/workflow.ts DEFAULT_TEMPLATE)

// "Mobile app v3" → MAV; one word → its first three letters
export const prefixOf = prefixFrom;
export const cleanPrefix = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);

export function addListAfter(lists: string[], i: number): string[] {
  if (lists.length >= MAX_LISTS) return lists;
  return [...lists.slice(0, i + 1), "", ...lists.slice(i + 1)];
}
export function moveList(lists: string[], i: number, by: -1 | 1): string[] {
  const j = i + by;
  if (i < 0 || i >= lists.length || j < 0 || j >= lists.length) return lists;
  const out = [...lists];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}
export const removeList = (lists: string[], i: number) => (lists.length < 2 ? lists : lists.filter((_, j) => j !== i));

export type EnterAction = "create" | "addList" | "ignore" | null;
// what a key press in the form does; null = leave it to the browser (textareas, buttons, other keys)
export function enterAction(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; isComposing?: boolean }, field: "list" | "input" | "other"): EnterAction {
  if (e.key !== "Enter" || e.isComposing) return null;
  if (e.metaKey || e.ctrlKey) return "create";
  if (field === "list" && !e.shiftKey) return "addList";
  return field === "other" ? null : "ignore";
}
