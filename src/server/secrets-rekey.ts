// SPDX-License-Identifier: FSL-1.1-MIT
// 1.17.0: moves secrets sealed with an older per-integration key (SLACK_TOKEN_KEY, GITHUB_TOKEN_KEY, WEBHOOK_SECRET_KEY;
// "v1.…", and webhook secrets stored plain before encryption, "whsec_…") to the key derived from ENCRYPTION_KEY ("v2.…").
// Runs once at startup on every web process when ENCRYPTION_KEY is set: batched, and each row is written only if it
// still holds the value that was read, so two processes never fight. A row that can't be opened is left as it is and
// counted. One log line with counts, never values.
import { and, asc, eq, gt, isNotNull, not, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Deps } from "./http.ts";
import { githubInstallations, slackInstallations, webhooks } from "./db/schema.ts";
import { isCurrent, openValue, ringOf, sealValue } from "./secrets-key.ts";
import type { SealKey } from "./secrets-key.ts";

type D = Pick<Deps, "db" | "env">;
export interface RekeyResult { slack: number; github: number; webhooks: number; left: number }

const BATCH = 200;
const old = (c: PgColumn) => not(sql`${c} like 'v2.%'`);

// one column of one table: every value not yet on v2, re-sealed; returns [moved, left]
async function column(d: D, key: SealKey, table: PgTable & { id: PgColumn }, col: PgColumn, prop: string, plainOk: (v: string) => boolean): Promise<[number, number]> {
  let moved = 0, left = 0, after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const rows = await d.db.select({ id: table.id, v: col }).from(table).where(and(isNotNull(col), old(col), gt(table.id, after))).orderBy(asc(table.id)).limit(BATCH) as { id: string; v: string | null }[];
    if (!rows.length) break;
    for (const r of rows) {
      after = r.id;
      if (!r.v || isCurrent(r.v)) continue;
      let plain: string;
      try { plain = plainOk(r.v) ? r.v : openValue(key, r.v); } catch { left++; continue; }
      const done = await d.db.update(table).set({ [prop]: sealValue(key, plain) } as never)
        .where(and(eq(table.id, r.id), eq(col, r.v))).returning({ id: table.id });
      if (done.length) moved++;
    }
  }
  return [moved, left];
}

export async function rekeySecrets(d: D): Promise<RekeyResult | null> {
  if (!d.env.encryptionKey) return null;
  const out: RekeyResult = { slack: 0, github: 0, webhooks: 0, left: 0 };
  const never = () => false, whsec = (v: string) => v.startsWith("whsec_");
  const add = (k: "slack" | "github" | "webhooks", [m, l]: [number, number]) => { out[k] += m; out.left += l; };
  // only kinds that are on; with ENCRYPTION_KEY set, each ring has its v2 key, and v1 when the old variable is still set
  if (d.env.slack && ringOf(d.env.slack.tokenKey).v2) add("slack", await column(d, d.env.slack.tokenKey, slackInstallations, slackInstallations.botTokenEnc, "botTokenEnc", never));
  if (d.env.github && ringOf(d.env.github.tokenKey).v2) add("github", await column(d, d.env.github.tokenKey, githubInstallations, githubInstallations.installationIdEnc, "installationIdEnc", never));
  if (d.env.webhookKey && ringOf(d.env.webhookKey).v2) {
    add("webhooks", await column(d, d.env.webhookKey, webhooks, webhooks.secret, "secret", whsec));
    add("webhooks", await column(d, d.env.webhookKey, webhooks, webhooks.prevSecret, "prevSecret", whsec));
  }
  return out;
}

// what is still on an older key (or unreadable), across the kinds this server runs
export async function countOld(d: D): Promise<number> {
  const n = async (table: PgTable, where: SQL) => (await d.db.select({ n: sql<number>`count(*)::int` }).from(table).where(where))[0]?.n ?? 0;
  let left = 0;
  if (d.env.slack) left += await n(slackInstallations, old(slackInstallations.botTokenEnc));
  if (d.env.github) left += await n(githubInstallations, old(githubInstallations.installationIdEnc));
  if (d.env.webhookKey) left += await n(webhooks, or(old(webhooks.secret), and(isNotNull(webhooks.prevSecret), old(webhooks.prevSecret))) as SQL);
  return left;
}

// startup: re-encrypt, then one summary line
export async function rekeyAtStartup(d: D) {
  const r = await rekeySecrets(d);
  if (!r) return;
  const left = await countOld(d);
  console.log(JSON.stringify({ level: "info", msg: `secrets: re-encrypted ${r.slack} slack, ${r.github} github, ${r.webhooks} webhooks; ${left} still on old keys` }));
}
