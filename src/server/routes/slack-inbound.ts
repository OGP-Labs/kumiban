// SPDX-License-Identifier: FSL-1.1-MIT
// Requests from Slack (1.12.0): both signed with SLACK_SIGNING_SECRET (v0 HMAC of "v0:<timestamp>:<body>", at most
// 5 minutes old, compared in constant time); no session or CSRF origin, like the GitHub webhook. 404 while the Slack app
// isn't configured.
//   POST /api/slack/interactivity: an option button in a decision DM. The Slack user maps to a Kumiban person through
//     slack_links (team and user); the answer goes through the same access rule and write as the app's
//     POST /api/decisions/:id/answer (src/server/decision-answer.ts). The message is then updated through its
//     response_url: the buttons become the answered line. A second click changes nothing and shows the answer.
//   POST /api/slack/events: url_verification, and message.im (a DM to the Kumiban app). Each DM is stored once per
//     event_id (Slack retries) and answered by the slack-inbound job (src/server/slack/inbound.ts). 1.23.7: a DM that
//     looks like it holds a secret is stored as its kind only, and answered with the secret message.
import { Hono } from "hono";
import { z } from "zod";
import { eq } from "drizzle-orm";
import type { AppEnv, Deps } from "../http.ts";
import { ApiError } from "../http.ts";
import { decisions, slackInbound, slackInstallations, users } from "../db/schema.ts";
import type { Decision } from "../decisions.ts";
import { answerDecision, decisionAccess } from "../decision-answer.ts";
import type { SlackResponse } from "../notify/slack.ts";
import { answeredLine, answeredMessage, ephemeral, isResponseUrl, mx, verifySlack } from "../notify/slack.ts";
import { MAX_TEXT, connectReply, linkedPeople, secretMarker } from "../slack/inbound.ts";
import { findSecret } from "../secret-scan.ts";
import { jobEvent } from "../job-events.ts";
import { log, safeError } from "../observe.ts";

export const SLACK_BODY_MAX = 1024 * 1024;
// clicks per person: generous for real use, a stop for a stuck client
const CLICK_LIMIT = { n: 60, windowMs: 10 * 60e3 };

const id = z.string().min(1).max(64);
const BLOCK_ACTIONS = z.object({
  type: z.literal("block_actions"),
  team: z.object({ id }).nullable().optional(),
  user: z.object({ id, team_id: id.optional() }),
  response_url: z.string().max(2000).refine(isResponseUrl, "not a Slack response_url").optional(),
  actions: z.array(z.object({ action_id: z.string().max(255), block_id: z.string().max(255).optional(), value: z.string().max(2000).optional() })).max(25),
  message: z.object({ text: z.string().max(40000).optional(), blocks: z.array(z.record(z.string(), z.unknown())).max(50).optional() }).optional(),
});
const ANSWER_VALUE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([A-Za-z0-9]{1,10})$/i;

const URL_VERIFICATION = z.object({ type: z.literal("url_verification"), challenge: z.string().max(500) });
const EVENT_CALLBACK = z.object({
  type: z.literal("event_callback"),
  team_id: id,
  event_id: id,
  event: z.object({
    type: z.string().max(64), channel_type: z.string().max(32).optional(), user: id.optional(), bot_id: z.string().max(64).optional(),
    app_id: z.string().max(64).optional(), subtype: z.string().max(64).optional(), text: z.string().optional(),
  }).passthrough(),
});

// the signed raw body, or null (unsigned, stale, too large)
async function signedBody(d: Deps, c: import("hono").Context<AppEnv>): Promise<string | null> {
  const s = d.env.slack;
  if (!s) return null;
  if (Number(c.req.header("content-length") ?? 0) > SLACK_BODY_MAX) return null;
  const raw = await c.req.text();
  if (raw.length > SLACK_BODY_MAX) return null;
  return verifySlack(s.signingSecret, c.req.header("x-slack-request-timestamp"), c.req.header("x-slack-signature"), raw, d.now()) ? raw : null;
}

// what an answered (or no longer open) decision looks like in the message
async function stateLine(d: Deps, dec: Decision) {
  if (dec.status !== "resolved" || !dec.answeredAt) return answeredLine({ closed: true });
  const opt = dec.answerOption === "other" ? "Something else" : dec.answerOption ? `${dec.answerOption} · ${dec.options.find((o) => o.key === dec.answerOption)?.label ?? ""}`.replace(/ · $/, "") : null;
  const [u] = dec.answeredByType === "user" && dec.answeredById ? await d.db.select({ name: users.name }).from(users).where(eq(users.id, dec.answeredById)) : [];
  return answeredLine({ option: opt, by: u?.name ?? null });
}

export function slackInboundRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  // reply through response_url without holding Slack's 3-second window; a failure is logged (the answer is saved)
  const respond = (url: string | undefined, msg: SlackResponse) => {
    if (!url || !deps.slack) return;
    void deps.slack.respond(url, msg).catch((e: unknown) => log("error", "slack respond failed", { error: safeError(e) }));
  };

  app.post("/interactivity", async (c) => {
    const d = deps;
    if (!d.env.slack) return c.json({ error: { code: "slack_off", message: "Slack isn't set up on this server." } }, 404);
    const raw = await signedBody(d, c);
    if (raw === null) return c.json({ error: { code: "bad_signature", message: "Bad signature." } }, 401);
    let json: unknown;
    try { json = JSON.parse(new URLSearchParams(raw).get("payload") ?? ""); } catch { return c.json({ error: { code: "invalid", message: "Not a Slack payload." } }, 400); }
    const p = BLOCK_ACTIONS.safeParse(json);
    if (!p.success) return c.body(null, 200); // other interaction types: nothing to do
    const act = p.data.actions.find((a) => a.action_id.startsWith("answer_"));
    const m = act?.value ? ANSWER_VALUE.exec(act.value) : null;
    if (!m) return c.body(null, 200); // a link button: Slack opens the link itself
    const decisionId = (m[1] as string).toLowerCase(), key = m[2] as string, url = p.data.response_url;
    if (d.env.maintenance) { respond(url, ephemeral("Kumiban is down for maintenance. Nothing is lost; try again shortly.")); return c.body(null, 200); }
    const teamId = p.data.team?.id ?? p.data.user.team_id ?? "";
    const people = (await linkedPeople(d.db, d.env, teamId, p.data.user.id)).filter((x) => !x.deletedAt);
    if (!people.length) { respond(url, ephemeral(connectReply(d.env.appUrl).text)); return c.body(null, 200); }
    // two Kumiban accounts on one Slack user: the one the decision waits on, if either
    const [dec0] = await d.db.select({ toId: decisions.toId }).from(decisions).where(eq(decisions.id, decisionId));
    const person = people.find((x) => x.userId === dec0?.toId) ?? (people[0] as (typeof people)[number]);
    if (!(await d.limiter.take(`slackact:${person.userId}`, CLICK_LIMIT.n, CLICK_LIMIT.windowMs))) { respond(url, ephemeral("Too many tries. Wait a moment and try again.")); return c.body(null, 200); }
    const blocks = p.data.message?.blocks ?? [], text = p.data.message?.text ?? "";
    try {
      const a = await decisionAccess(d.db, { id: person.userId, deletedAt: person.deletedAt }, decisionId);
      // already answered, withdrawn or archived: show how it stands, change nothing
      if (a.dec.status !== "open" || a.dec.archivedAt || a.card?.archivedAt) { respond(url, answeredMessage(blocks, text, decisionId, await stateLine(d, a.dec))); return c.body(null, 200); }
      await answerDecision(d, a, { option: key }, { source: "slack" });
      const label = a.dec.options.find((o) => o.key === key)?.label ?? "";
      respond(url, answeredMessage(blocks, text, decisionId, answeredLine({ option: label ? `${key} · ${label}` : key, by: person.name })));
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === "not_open") {
        // answered in the app a moment earlier: show that answer
        const a = await decisionAccess(d.db, { id: person.userId, deletedAt: person.deletedAt }, decisionId).catch(() => null);
        respond(url, a ? answeredMessage(blocks, text, decisionId, await stateLine(d, a.dec)) : ephemeral(mx(e.message)));
      } else respond(url, ephemeral(mx(e.message)));
    }
    return c.body(null, 200);
  });

  app.post("/events", async (c) => {
    const d = deps;
    if (!d.env.slack) return c.json({ error: { code: "slack_off", message: "Slack isn't set up on this server." } }, 404);
    const raw = await signedBody(d, c);
    if (raw === null) return c.json({ error: { code: "bad_signature", message: "Bad signature." } }, 401);
    let json: unknown;
    try { json = JSON.parse(raw); } catch { return c.json({ error: { code: "invalid", message: "Not JSON." } }, 400); }
    const v = URL_VERIFICATION.safeParse(json);
    if (v.success) return c.json({ challenge: v.data.challenge });
    const e = EVENT_CALLBACK.safeParse(json);
    if (!e.success) return c.body(null, 200);
    const ev = e.data.event;
    // only a person's own new DM to the app: no bots (ours included), edits, deletions, joins or other subtypes
    if (ev.type !== "message" || ev.channel_type !== "im" || !ev.user || ev.bot_id || ev.app_id || ev.subtype || typeof ev.text !== "string") return c.body(null, 200);
    const [inst] = await d.db.select({ bot: slackInstallations.botUserId }).from(slackInstallations).where(eq(slackInstallations.teamId, e.data.team_id));
    if (!inst || ev.user === inst.bot) return c.body(null, 200);
    const now = d.now();
    // 1.23.7: a DM that looks like it holds a secret is never stored: the row keeps only the kind, and the job replies
    // with the same message people and agents get (secret-scan.ts)
    const kind = findSecret(ev.text);
    const text = kind ? secretMarker(kind) : ev.text.slice(0, MAX_TEXT);
    const fresh = await d.db.transaction(async (tx) => {
      const [row] = await tx.insert(slackInbound).values({ eventId: e.data.event_id, teamId: e.data.team_id, slackUserId: ev.user as string, text, createdAt: now })
        .onConflictDoNothing().returning({ id: slackInbound.eventId });
      // the inngest driver: a slack.message event for this row (a no-op with the other drivers)
      if (row) await jobEvent(tx, "slack.message", { id: row.id });
      return !!row;
    });
    // inline: this process replies now; worker: the worker's sweep within seconds
    if (fresh) d.slackKick?.();
    return c.body(null, 200);
  });
  return app;
}
