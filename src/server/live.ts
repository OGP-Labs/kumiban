// SPDX-License-Identifier: FSL-1.1-MIT
// Realtime events (SPEC §9): a write announces what changed through Postgres NOTIFY, inside its own transaction, so
// only committed changes are heard. src/server/realtime.ts listens and streams them to the tabs that may see them.
import { sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { CHANNEL } from "./db/index.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
// board: a change on that board (card, list, decision…); access: who can see what changed; boards: the board list;
// notify: new notifications for users; dm: chat with an agent; agents: agent status, sessions or "Working on";
// decision: one of an agent's decisions got its outcome (board proposals, SPEC §11d item 30), for that agent's MCP
// stream only (users: [] keeps it from every browser); inbox: an event addressed to an agent (v1.3.0,
// src/server/agent-inbox.ts), for that agent's MCP streams only: session (null: all of them), seq (its id) and event;
// webhooks: a delivery finished (Settings › Webhooks refreshes its list); a hint with no content, the refetch goes
// through the normal, authorised API
export interface LiveEvent { type: "board" | "access" | "boards" | "notify" | "dm" | "agents" | "decision" | "inbox" | "webhooks"; ws: string; board?: string | null; card?: string | null; users?: string[]; agent?: string; decision?: string; status?: string; session?: string | null; seq?: number; event?: string; comment?: string | null; message?: string | null; memory?: string | null }

export async function emit(db: DB | Tx, e: LiveEvent) {
  await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify(e)})`);
}

/* ---------- long-poll wake-ups (SPEC §6: ask_person / get_decision wait, read_messages wait) ---------- */
// keys: "d:<decision id>" and "a:<agent id>". Each process keeps its own waiters (one Wakes on its Hub). A write sends
// the keys it wakes through the same channel, inside its transaction ({"wake": [...]}, ids only), so every process
// wakes its waiters once the change is committed, whichever process holds the long-poll. The writing process also
// wakes its own waiters straight after the commit; waking twice only means one extra re-read.
export class Wakes {
  private waiters = new Map<string, Set<() => void>>();
  wake(...keys: string[]) {
    for (const k of keys) { const s = this.waiters.get(k); if (!s) continue; this.waiters.delete(k); for (const f of s) f(); }
  }
  // every waiter re-reads (the LISTEN connection came back and may have missed wake-ups meanwhile)
  all() { this.wake(...this.waiters.keys()); }
  sleep(keys: string[], ms: number): Promise<void> {
    return new Promise((resolve) => {
      let done = false;
      const f = () => { if (done) return; done = true; clearTimeout(t); for (const k of keys) this.waiters.get(k)?.delete(f); resolve(); };
      const t = setTimeout(f, Math.max(0, ms));
      for (const k of keys) { const s = this.waiters.get(k) ?? new Set(); s.add(f); this.waiters.set(k, s); }
    });
  }
}
export const WAKE_MAX = 20;
export async function emitWake(db: DB | Tx, keys: string[]) {
  if (keys.length) await db.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify({ wake: keys.slice(0, WAKE_MAX) })})`);
}
