// SPDX-License-Identifier: FSL-1.1-MIT
// GitHub pull request events move cards (v1.3.0; SPEC "GitHub — A8", §6 "Agent workflow"). The Kumiban GitHub
// App sends `pull_request` events to POST /api/github/webhook, signed with GITHUB_WEBHOOK_SECRET (off without
// it). The installation maps to workspaces through github_installations; only boards in those workspaces are touched,
// and only for a repository the installation lists (1.3.0 review).
//   opened (not a draft) / ready_for_review: the cards linked to the PR, and the cards its title or body names on boards
//     linked to that repository, go to the review stage (stageMove: right only, never into the people-only list)
//   merged: the list right after the review list (a person merged: that is the approval), else a note
//   closed without merging: a note only
// Every change is an activity row with the system actor and payload.by "GitHub". Redeliveries (same delivery id) do
// nothing twice (github_deliveries); other events and actions get 204.
import type { SealKey } from "./secrets-key.ts";
import crypto from "node:crypto";
import { Hono } from "hono";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db/index.ts";
import type { AppEnv, Deps } from "./http.ts";
import { activityEvents, boards, cardLinks, cards, githubDeliveries, githubInstallations } from "./db/schema.ts";
import { open } from "./notify/slack.ts";
import { appJwt, cachedRepos } from "./github.ts";
import { forgetPr, recordPr } from "./github-pr.ts";
import { publish } from "./events.ts";
import { addLinks, tooMany } from "./card-links.ts";
import { cardLinkOf, cardRefsIn, githubPr } from "../shared/card-links.ts";
import { mergedMove, stageMove } from "./workflow.ts";
import type { StageResult } from "./workflow.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Board = typeof boards.$inferSelect;
type Card = typeof cards.$inferSelect;
export const GITHUB_BODY_MAX = 5 * 1024 * 1024;

// X-Hub-Signature-256: "sha256=" + hex HMAC-SHA256 of the raw body with the webhook secret, compared in constant time
export function verifyGitHubSignature(secret: string, header: string | undefined | null, raw: string): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec((header ?? "").trim());
  if (!m || !secret) return false;
  const want = crypto.createHmac("sha256", secret).update(raw, "utf8").digest();
  return crypto.timingSafeEqual(want, Buffer.from(m[1]!, "hex"));
}

export type PrAction = "opened" | "merged" | "closed";
const PR_EVENT = z.object({
  action: z.string().max(60),
  installation: z.object({ id: z.number().int().positive() }).optional(),
  repository: z.object({ full_name: z.string().max(200) }),
  pull_request: z.object({
    html_url: z.string().max(2000), number: z.number().int().positive(), title: z.string().max(2000).nullable().optional(),
    body: z.string().nullable().optional(), merged: z.boolean().nullable().optional(), merged_at: z.string().max(40).nullable().optional(), draft: z.boolean().nullable().optional(),
    author_association: z.string().max(40).nullable().optional(),
  }),
});
export type PrEvent = z.infer<typeof PR_EVENT>;

// what a pull_request action means here; null = ignored (a draft opened, edited, labeled, synchronize…)
export function prAction(e: Pick<PrEvent, "action" | "pull_request">): PrAction | null {
  if (e.action === "opened") return e.pull_request.draft ? null : "opened";
  if (e.action === "ready_for_review") return "opened";
  if (e.action === "closed") return e.pull_request.merged ? "merged" : "closed";
  return null;
}

// the workspaces this installation is connected to (the installation id is sealed at rest, so each row is opened)
async function workspacesOf(db: DB, key: SealKey, installationId: number): Promise<{ ws: string; rowId: string }[]> {
  const rows = await db.select({ id: githubInstallations.id, ws: githubInstallations.workspaceId, enc: githubInstallations.installationIdEnc }).from(githubInstallations);
  return rows.filter((r) => { try { return open(key, r.enc) === String(installationId); } catch { return false; } }).map((r) => ({ ws: r.ws, rowId: r.id }));
}
// the repositories the installation gives a workspace (owner/name, lower case); an event for any other is ignored there
export type ReposOf = (rowId: string, installationId: number) => Promise<Set<string>>;

// activity with the system actor, "GitHub" in the payload; outgoing webhooks and open boards hear it
async function sysLog(db: DB | Tx, b: Board, cardId: string, type: string, payload: Record<string, unknown>, now: Date) {
  const p = { ...payload, by: "GitHub" };
  await db.insert(activityEvents).values({ workspaceId: b.workspaceId, boardId: b.id, cardId, actorType: "system", actorId: null, type, payload: p, createdAt: now });
  await publish(db, { type: "activity", ws: b.workspaceId, actor: { type: "system", id: null }, boardId: b.id, cardId, payload: { activity: type, data: p, live: true }, now });
}

// card ids named in a PR's text count only from people with write access to the repository (or for a merge, which
// needs it): on a public repository anyone can open a pull request that says "Fixes PAY-142"
const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
export const namesCount = (e: Pick<PrEvent, "pull_request">, action: PrAction) => action === "merged" || TRUSTED.has(e.pull_request.author_association ?? "");

// the cards in one workspace this pull request is about: linked to it (any board), or named in its title or body on a
// board linked to its repository (those get the link too). Archived and deleted cards and boards are left alone.
async function cardsFor(db: DB, ws: string, e: PrEvent, action: PrAction, now: Date) {
  const repo = e.repository.full_name.toLowerCase(), n = e.pull_request.number;
  const hits = await db.select({ cardId: cardLinks.cardId, url: cardLinks.url }).from(cardLinks)
    .where(and(eq(cardLinks.workspaceId, ws), like(cardLinks.url, `%/pull/${n}%`)));
  const ids = new Set(hits.filter((h) => { const p = githubPr(h.url); return p && p.repo.toLowerCase() === repo && p.number === n; }).map((h) => h.cardId));
  const named = new Set<string>();
  const refs = namesCount(e, action) ? cardRefsIn(`${e.pull_request.title ?? ""}\n${e.pull_request.body ?? ""}`) : [];
  if (refs.length) {
    const bs = await db.select().from(boards).where(and(eq(boards.workspaceId, ws), eq(boards.repo, repo), isNull(boards.deletedAt)));
    for (const b of bs) {
      const nums = refs.filter((r) => r.prefix === b.prefix.toUpperCase()).map((r) => r.number);
      if (!nums.length) continue;
      const ks = await db.select({ id: cards.id }).from(cards).where(and(eq(cards.boardId, b.id), eq(cards.workspaceId, ws), inArray(cards.number, nums), isNull(cards.deletedAt)));
      for (const k of ks) if (!ids.has(k.id)) named.add(k.id);
    }
  }
  const all = [...ids, ...named];
  if (!all.length) return [];
  const rows = await db.select({ card: cards, board: boards }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(eq(cards.workspaceId, ws), eq(boards.workspaceId, ws), inArray(cards.id, all), isNull(cards.deletedAt), isNull(cards.archivedAt), isNull(boards.deletedAt)));
  // a card named in the PR gets the PR as a link (unless it is full), so it shows on the card and later events find it
  const link = cardLinkOf(e.pull_request.html_url);
  if (link && githubPr(link.url)) {
    for (const r of rows.filter((x) => named.has(x.card.id))) {
      await db.transaction(async (tx) => {
        if (await tooMany(tx, ws, r.card.id, [link.url])) return;
        const [row] = await addLinks(tx, { workspaceId: ws, cardId: r.card.id, actor: { type: "system", id: null }, links: [link], now });
        if (row) await sysLog(tx, r.board, r.card.id, "link_added", { linkId: row.id, url: row.url, title: row.title, kind: row.kind }, now);
      });
    }
  }
  return rows;
}

export interface PrOutcome { card: string; moved: boolean; to?: string; reason?: string }
export async function handlePullRequest(db: DB, key: SealKey, e: PrEvent, action: PrAction, now: Date, reposOf: ReposOf): Promise<PrOutcome[]> {
  if (!e.installation) return [];
  const out: PrOutcome[] = [];
  const pr = { action, url: e.pull_request.html_url.slice(0, 2000), repo: e.repository.full_name.slice(0, 200), number: e.pull_request.number, title: (e.pull_request.title ?? "").slice(0, 200) };
  for (const { ws, rowId } of await workspacesOf(db, key, e.installation.id)) {
    if (!(await reposOf(rowId, e.installation.id)).has(e.repository.full_name.toLowerCase())) continue;
    if (action !== "opened") {
      const at = e.pull_request.merged_at ? new Date(e.pull_request.merged_at) : null;
      await recordPr(db, ws, { repo: e.repository.full_name, number: e.pull_request.number, state: action, title: pr.title, mergedAt: action === "merged" ? (at && !Number.isNaN(at.getTime()) ? at : now) : null }, now);
    }
    for (const { card: k, board: b } of await cardsFor(db, ws, e, action, now)) {
      const ref = `${b.prefix}-${k.number}`;
      const log = (tx: Tx, c: Card, p: Record<string, unknown>) => sysLog(tx, b, c.id, "card_moved", { ...p, pr }, now);
      let r: StageResult;
      if (action === "closed") r = { moved: false, reason: "Closed without merging." };
      else if (k.done) r = { moved: false, reason: "The card is done; it stays." };
      else r = action === "opened" ? await stageMove(db, b, k, "review", now, log) : await mergedMove(db, b, k, now, log);
      if (!r.moved) await sysLog(db, b, k.id, "github_pr", { ...pr, reason: r.reason }, now);
      out.push(r.moved ? { card: ref, moved: true, to: r.to } : { card: ref, moved: false, reason: r.reason });
    }
  }
  return out;
}

// POST /api/github/webhook, mounted before the /api middleware (no session, no CSRF origin check: the signature is the
// authentication). 404 while GitHub or GITHUB_WEBHOOK_SECRET isn't set up.
export function githubWebhook(deps: Deps) {
  return new Hono<AppEnv>().post("/webhook", async (c) => {
    const g = deps.env.github;
    if (!g?.webhookSecret) return c.json({ error: { code: "github_off", message: "GitHub webhooks aren't set up on this server." } }, 404);
    if (Number(c.req.header("content-length") ?? 0) > GITHUB_BODY_MAX) return c.json({ error: { code: "too_large", message: "Too large." } }, 413);
    const raw = await c.req.text();
    if (raw.length > GITHUB_BODY_MAX || !verifyGitHubSignature(g.webhookSecret, c.req.header("x-hub-signature-256"), raw)) return c.json({ error: { code: "bad_signature", message: "Bad signature." } }, 401);
    const event = c.req.header("x-github-event") ?? "", delivery = (c.req.header("x-github-delivery") ?? "").trim();
    if (event !== "pull_request") return c.body(null, 204);
    if (!delivery || delivery.length > 100) return c.json({ error: { code: "invalid", message: "X-GitHub-Delivery is required." } }, 400);
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return c.json({ error: { code: "invalid", message: "Not JSON." } }, 400); }
    const p = PR_EVENT.safeParse(body);
    if (!p.success) return c.json({ error: { code: "invalid", message: "Not a pull request event." } }, 400);
    const action = prAction(p.data);
    // 1.3.2: any pull request event (pushed, edited, draft, ready…) makes the status chip read it again; 1.6.0:
    // merged or closed is written into the cache instead (recordPr, in handlePullRequest), so it never reads as open
    if (action !== "merged" && action !== "closed") await forgetPr(deps.db, p.data.repository.full_name, p.data.pull_request.number);
    if (!action) return c.body(null, 204);
    const now = deps.now();
    const [fresh] = await deps.db.insert(githubDeliveries).values({ deliveryId: delivery, event: `pull_request.${action}`, createdAt: now }).onConflictDoNothing().returning();
    if (!fresh) return c.json({ ok: true, duplicate: true });
    try {
      const api = deps.github;
      // the installation's own repository list (cached a minute, as for the picker); without the API client, none
      const reposOf: ReposOf = async (rowId, inst) => !api ? new Set() : new Set((await cachedRepos(api, rowId, now, async () =>
        api.installationRepos(await api.installationToken(appJwt(g.appId, g.privateKey, now), inst)))).map((r) => r.repo.toLowerCase()));
      return c.json({ ok: true, action, cards: await handlePullRequest(deps.db, g.tokenKey, p.data, action, now, reposOf) });
    } catch (err) {
      // let GitHub's redelivery try again
      await deps.db.delete(githubDeliveries).where(eq(githubDeliveries.deliveryId, delivery));
      throw err;
    }
  });
}
