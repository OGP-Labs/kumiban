// SPDX-License-Identifier: FSL-1.1-MIT
// Pull request status chips (1.3.2; SPEC "GitHub — A8"): the state (Open, Draft, Merged, Closed) and checks
// (passing, failing, pending) of a GitHub pull request linked on a card or a decision, read through the workspace's own
// GitHub App installation and only for a repository that installation covers. Cached per workspace in
// github_pr_status: a read refreshes rows older than PR_STATUS_MS (at most PR_FETCH_MAX per read), and a pull_request
// webhook event drops the rows for that pull request. Without GitHub set up, the installation, or the repository, the
// answer is null and the chip shows no status. Callers check that the person can see the card or decision first.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import type { Deps } from "./http.ts";
import type { PrChecks, PrState } from "./db/schema.ts";
import { githubInstallations, githubPrStatus } from "./db/schema.ts";
import { PR_PERMS, appJwt, cachedRepos } from "./github.ts";
import { open } from "./notify/slack.ts";
import { githubPr } from "../shared/card-links.ts";
import { safeError } from "./observe.ts";

export const PR_STATUS_MS = 5 * 60e3;
export const PR_FETCH_MAX = 10;
export interface PrStatus { repo: string; number: number; state: PrState; checks: PrChecks | null; title: string; at: string }
// github: whether this workspace has GitHub connected (the chip says nothing either way when it isn't)
export interface PrStatuses { github: boolean; statuses: Record<string, PrStatus | null> }

// max: links answered per read (a card or decision: 50; a board's card faces: PR_BOARD_MAX); fetches stay at PR_FETCH_MAX
export const PR_BOARD_MAX = 500;
export async function prStatuses(d: Pick<Deps, "db" | "env" | "github" | "now">, ws: string, urls: string[], max = 50): Promise<PrStatuses> {
  const prs = [...new Set(urls)].map((url) => ({ url, pr: githubPr(url) })).filter((x): x is { url: string; pr: NonNullable<ReturnType<typeof githubPr>> } => !!x.pr).slice(0, max);
  const none = (github: boolean): PrStatuses => ({ github, statuses: Object.fromEntries(prs.map((x) => [x.url, null])) });
  const g = d.env.github, api = d.github;
  if (!g || !api || !prs.length) return none(false);
  const [row] = await d.db.select().from(githubInstallations).where(eq(githubInstallations.workspaceId, ws));
  if (!row) return none(false);
  const now = d.now();
  const inst = Number(open(g.tokenKey, row.installationIdEnc));
  let token: string | null = null;
  const tokenFor = async () => (token ??= await api.installationToken(appJwt(g.appId, g.privateKey, now), inst, { ...PR_PERMS }));
  // the repositories the installation covers (cached a minute); GitHub not answering: the last known statuses, no fetch
  let covered: Set<string> | null;
  try { covered = new Set((await cachedRepos(api, row.id, now, async () => api.installationRepos(await api.installationToken(appJwt(g.appId, g.privateKey, now), inst)))).map((r) => r.repo.toLowerCase())); }
  catch (e) { console.error(JSON.stringify({ level: "warn", msg: "github repos failed", error: safeError(e) })); covered = null; }
  const repos = [...new Set(prs.map((x) => x.pr.repo.toLowerCase()).filter((r) => !covered || covered.has(r)))];
  const cached = repos.length ? await d.db.select().from(githubPrStatus).where(and(eq(githubPrStatus.workspaceId, ws), inArray(githubPrStatus.repo, repos))) : [];
  const key = (repo: string, n: number) => `${repo.toLowerCase()}#${n}`;
  const have = new Map(cached.map((r) => [key(r.repo, r.number), r]));
  const out: Record<string, PrStatus | null> = {};
  let fetched = 0;
  for (const { url, pr } of prs) {
    if (covered && !covered.has(pr.repo.toLowerCase())) { out[url] = null; continue; }
    const k = key(pr.repo, pr.number);
    let r = have.get(k);
    if (covered && (!r || now.getTime() - r.fetchedAt.getTime() > PR_STATUS_MS) && fetched < PR_FETCH_MAX) {
      fetched++;
      try {
        const p = await api.pullStatus(await tokenFor(), pr.repo, pr.number);
        const merged = p.mergedAt ? new Date(p.mergedAt) : null;
        const v = { workspaceId: ws, repo: pr.repo.toLowerCase(), number: pr.number, state: p.state, checks: p.checks, title: p.title, mergedAt: merged && !Number.isNaN(merged.getTime()) ? merged : null, fetchedAt: now };
        await d.db.insert(githubPrStatus).values(v).onConflictDoUpdate({ target: [githubPrStatus.workspaceId, githubPrStatus.repo, githubPrStatus.number], set: { state: v.state, checks: v.checks, title: v.title, mergedAt: v.mergedAt, fetchedAt: now } });
        r = v;
        have.set(k, v);
      } catch (e) { console.error(JSON.stringify({ level: "warn", msg: "github pull status failed", error: safeError(e) })); } // the last known one, if any
    }
    out[url] = r ? { repo: pr.repo, number: pr.number, state: r.state, checks: r.checks ?? null, title: r.title, at: r.fetchedAt.toISOString() } : null;
  }
  return { github: true, statuses: out };
}

// The card status line's "Merged Dec 3" (1.3.2): per card, the merge time of its most recently merged pull request
// link, from the cached statuses only (the board load never calls GitHub; the chips' reads keep the cache fresh)
export async function mergedPrDates(db: DB, ws: string, links: { cardId: string; url: string }[]): Promise<Map<string, string>> {
  const prs = links.map((l) => ({ ...l, pr: githubPr(l.url) })).filter((x) => !!x.pr);
  const out = new Map<string, string>();
  if (!prs.length) return out;
  const repos = [...new Set(prs.map((x) => x.pr!.repo.toLowerCase()))];
  const rows = await db.select({ repo: githubPrStatus.repo, number: githubPrStatus.number, mergedAt: githubPrStatus.mergedAt }).from(githubPrStatus)
    .where(and(eq(githubPrStatus.workspaceId, ws), inArray(githubPrStatus.repo, repos), eq(githubPrStatus.state, "merged"), isNotNull(githubPrStatus.mergedAt)));
  const at = new Map(rows.map((r) => [`${r.repo}#${r.number}`, r.mergedAt!.toISOString()]));
  for (const x of prs) {
    const m = at.get(`${x.pr!.repo.toLowerCase()}#${x.pr!.number}`);
    if (m && (!out.has(x.cardId) || m > out.get(x.cardId)!)) out.set(x.cardId, m);
  }
  return out;
}

// 1.6.0: a pull request merged or closed (webhook): the cache says so at once in that workspace (state, merge
// time, title), so the chip and the card status line's "Merged Dec 3" agree before any read asks GitHub again
export async function recordPr(db: DB, ws: string, p: { repo: string; number: number; state: PrState; title: string; mergedAt: Date | null }, now: Date) {
  const v = { workspaceId: ws, repo: p.repo.toLowerCase(), number: p.number, state: p.state, title: p.title, mergedAt: p.mergedAt, fetchedAt: now };
  await db.insert(githubPrStatus).values(v).onConflictDoUpdate({ target: [githubPrStatus.workspaceId, githubPrStatus.repo, githubPrStatus.number], set: { state: v.state, title: v.title, mergedAt: v.mergedAt, fetchedAt: now } });
}

// any other pull_request webhook event: the next read fetches this pull request again, in every workspace
export async function forgetPr(db: DB, repo: string, number: number) {
  await db.delete(githubPrStatus).where(and(eq(githubPrStatus.repo, repo.toLowerCase()), eq(githubPrStatus.number, number)));
}
