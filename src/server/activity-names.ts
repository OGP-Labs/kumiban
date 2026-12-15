// SPDX-License-Identifier: FSL-1.1-MIT
// Names saved into activity payloads when the event is written, so the sentence still reads right after a label or
// board is renamed or deleted: "added label Bug", "moved this from Payments to Ops (was PAY-142)".
import { inArray } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { labels } from "./db/schema.ts";

type Tx = DB | Parameters<Parameters<DB["transaction"]>[0]>[0];

// card_labels: the names of the labels added and removed (ids stay in labelIds as before)
export async function labelChange(db: Tx, before: string[], after: string[]): Promise<{ added: string[]; removed: string[] }> {
  const add = [...new Set(after)].filter((id) => !before.includes(id)), drop = [...new Set(before)].filter((id) => !after.includes(id));
  const ids = [...add, ...drop];
  const rows = ids.length ? await db.select({ id: labels.id, name: labels.name }).from(labels).where(inArray(labels.id, ids)) : [];
  const name = (id: string) => rows.find((r) => r.id === id)?.name;
  return { added: add.map(name).filter((n): n is string => !!n), removed: drop.map(name).filter((n): n is string => !!n) };
}
