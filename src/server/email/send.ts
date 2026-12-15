// SPDX-License-Identifier: FSL-1.1-MIT
// Sending the always-sent emails (account, workspace, agents): a failed send is logged and never fails the request
// that caused it; the change already happened.
import type { Email, Mailer } from "./index.ts";
import { log, safeError } from "../observe.ts";

export const emailFailure = (m: Email, err: unknown) => ({ kind: m.headers?.["List-Unsubscribe"] ? "notification" : "account", toDomain: m.to.split("@").pop()?.toLowerCase().slice(0, 100) ?? "", error: safeError(err) });

// true when every email went; false when one failed (logged)
export async function sendQuiet(mailer: Mailer, e: Email | Email[]): Promise<boolean> {
  let ok = true;
  for (const m of Array.isArray(e) ? e : [e]) {
    // the subject names decisions, cards and workspaces: only the kind of email and the recipient's domain are logged
    try { await mailer.send(m); } catch (err) { ok = false; log("error", "email failed", emailFailure(m, err)); }
  }
  return ok;
}

// Work the response must not wait for (e.g. the reset email, so /auth/forgot answers in the same time whether or not
// the account exists). A failure is logged. settleBackground() waits for all of it (tests; a graceful shutdown).
const pending = new Set<Promise<void>>();
export function inBackground(what: string, work: () => Promise<unknown>) {
  const p: Promise<void> = Promise.resolve().then(work).then(() => {}, (err) => log("error", `${what} failed`, { error: safeError(err) })).finally(() => { pending.delete(p); });
  pending.add(p);
}
export async function settleBackground() {
  while (pending.size) await Promise.all([...pending]);
}
