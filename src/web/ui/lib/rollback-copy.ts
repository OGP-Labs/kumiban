// SPDX-License-Identifier: FSL-1.1-MIT
// SPEC §11d item 31 "Edits don't wait": an optimistic change that the server refuses rolls back with a toast saying
// what failed and why, e.g. "Couldn’t move PAY-142. You don’t have access any more."
import { ApiErr } from "../../integration/errors.ts";

export function rollbackReason(e: unknown): string {
  if (!(e instanceof ApiErr)) return "Try again.";
  if (e.status === 403) return "You don’t have access any more.";
  if (e.status === 404) return "It was deleted or moved.";
  if (e.status === 0) return "Check your connection and try again.";
  return e.message || "Try again.";
}

// what: "move PAY-142", "rename this list"…; without one the toast says "Couldn’t save that."
export function rollbackMsg(e: unknown, what = "save that"): string {
  return `Couldn’t ${what}. ${rollbackReason(e)}`;
}
