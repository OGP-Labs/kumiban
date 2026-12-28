// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Notifications (SPEC §6.4): the person's own email/Slack settings, connecting the Kumiban Slack
// app (OAuth), a test DM, disconnecting; plus the pages emails and Slack DMs link to: one-click unsubscribe and the
// short links (/decision/<id>, /card/<id>, /settings/notifications) that open the exact thing in the app.
import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppEnv, C, Deps } from "../http.ts";
import { audit, body, fail, limit, requireUser } from "../http.ts";
import { pushSubscriptions, sessions, slackInstallations, slackLinks, slackWorkspaces, unsubscribeTokens, userNotificationPrefs, users, workspaceMembers, workspaces } from "../db/schema.ts";
import type { NotifyEvent } from "../db/schema.ts";
import { hashToken, newToken } from "../auth/tokens.ts";
import { prefsInput, prefsOf, withSaved } from "../notify/prefs.ts";
import { open, seal, testPost, verifySlack } from "../notify/slack.ts";
import { ENDPOINT_MAX, PRESENT_WRITE_MS, enabledSubs, pushEndpointOk, pushTo } from "../notify/push.ts";
import { pushFormat } from "../notify/push-format.ts";
import { safeError } from "../observe.ts";
import { verifySlackState } from "../slack-channels.ts";
import { workspaceCallback } from "./slack.ts";
import { ICONS, cardPage, fontsFileOf } from "../card-page.ts";

const STATE = "kumiban_slack_state";
const back = (r: "connected" | "error" | "denied") => `/app?settings=notifications&slack=${r}`;

/* ---------- push (1.25.0, SPEC §6.4 "Push") ---------- */
// off (404) unless the VAPID keys are set and the server has a sender
const pushOn = (d: Deps) => !!(d.env.push && d.push);
const needPush = (d: Deps) => { if (!pushOn(d)) fail(404, "push_off", "Push isn't set up on this server."); return d.env.push as NonNullable<Deps["env"]["push"]>; };
// base64url of exactly n bytes: the browser's P-256 public key (65) and auth secret (16)
const b64 = (n: number) => z.string().max(200).regex(/^[A-Za-z0-9_-]+={0,2}$/, "Check the push keys.").refine((v) => Buffer.from(v, "base64url").length === n, "Check the push keys.");
const subInput = z.object({
  endpoint: z.string().max(ENDPOINT_MAX).refine(pushEndpointOk, "That push address isn't from a browser's push service."),
  keys: z.object({ p256dh: b64(65), auth: b64(16) }),
  label: z.string().trim().max(100).default(""), // the browser and system, e.g. "Chrome on macOS"
});
const PUSH_MAX = 20; // devices per person

async function slackOf(d: Deps, userId: string) {
  const [r] = await d.db.select({ link: slackLinks, team: slackInstallations.teamName, enc: slackInstallations.botTokenEnc, instId: slackInstallations.id }).from(slackLinks).innerJoin(slackInstallations, eq(slackInstallations.id, slackLinks.installationId)).where(eq(slackLinks.userId, userId));
  return r ?? null;
}

export const notificationRoutes = new Hono<AppEnv>()
  .get("/me/notifications", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    const { prefs, row } = await prefsOf(d.db, u.id);
    const s = await slackOf(d, u.id);
    return c.json({ prefs, saved: !!row, verified: !!u.emailVerifiedAt, slack: { available: !!(d.env.slack && d.slack), connected: s ? { team: s.team, user: s.link.slackUserName } : null }, push: { available: pushOn(d) } });
  })
  .put("/me/notifications", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    await limit(c, `notif:${u.id}`, 120, 3600e3);
    const v = withSaved(await body(c, prefsInput), (await prefsOf(d.db, u.id)).prefs);
    const now = d.now();
    await d.db.insert(userNotificationPrefs).values({ userId: u.id, ...v, updatedAt: now }).onConflictDoUpdate({ target: userNotificationPrefs.userId, set: { ...v, updatedAt: now } });
    return c.json({ prefs: v });
  })

  /* ---------- push: the public key, this person's devices, "not while open" ---------- */
  .get("/push/key", (c) => {
    requireUser(c);
    return c.json({ publicKey: needPush(c.get("deps")).publicKey });
  })
  .get("/me/push/subscriptions", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    needPush(d);
    const rows = await d.db.select({ id: pushSubscriptions.id, label: pushSubscriptions.label, createdAt: pushSubscriptions.createdAt, lastUsedAt: pushSubscriptions.lastUsedAt, disabledAt: pushSubscriptions.disabledAt }).from(pushSubscriptions).where(eq(pushSubscriptions.userId, u.id)).orderBy(desc(pushSubscriptions.createdAt));
    return c.json({ subscriptions: rows.map(({ disabledAt, ...r }) => ({ ...r, disabled: !!disabledAt })) });
  })
  // Turn on push on this device: the browser's subscription. The same endpoint again (or after another person signed in
  // on that browser) moves it to this person and turns it back on.
  .post("/me/push/subscriptions", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    needPush(d);
    await limit(c, `push:${u.id}`, 30, 3600e3);
    const v = await body(c, subInput), now = d.now();
    const [n] = await d.db.select({ n: sql<number>`count(*)::int` }).from(pushSubscriptions).where(and(eq(pushSubscriptions.userId, u.id), sql`${pushSubscriptions.endpoint} <> ${v.endpoint}`));
    if (Number(n?.n ?? 0) >= PUSH_MAX) return fail(409, "push_limit", `Push is on for ${PUSH_MAX} devices already. Turn one off first.`);
    const set = { userId: u.id, p256dh: v.keys.p256dh, auth: v.keys.auth, label: v.label, failures: 0, disabledAt: null };
    const [row] = await d.db.insert(pushSubscriptions).values({ ...set, endpoint: v.endpoint, createdAt: now }).onConflictDoUpdate({ target: pushSubscriptions.endpoint, set }).returning({ id: pushSubscriptions.id, label: pushSubscriptions.label, createdAt: pushSubscriptions.createdAt, lastUsedAt: pushSubscriptions.lastUsedAt });
    await audit(c, "push_subscribed", { target: row!.id });
    return c.json({ subscription: { ...row!, disabled: false } }, 201);
  })
  // Turn off: only this person's own devices
  .delete("/me/push/subscriptions/:id", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    needPush(d);
    await limit(c, `push:${u.id}`, 30, 3600e3);
    const id = c.req.param("id");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail(404, "not_found", "That device isn't in your list.");
    const gone = await d.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.id, id), eq(pushSubscriptions.userId, u.id))).returning({ id: pushSubscriptions.id });
    if (!gone.length) return fail(404, "not_found", "That device isn't in your list.");
    await audit(c, "push_unsubscribed", { target: id });
    return c.json({ ok: true });
  })
  // 1.25.2, temporary until the design (KB-141 item 1): one test push to this person's own turned-on devices, right
  // away. It skips active hours and "not while open" on purpose: the point is to see it arrive. Same sender and the same
  // 404/410/failure bookkeeping as the engine. No audit row, like the Slack test DM.
  .post("/me/push/test", async (c) => {
    const u = requireUser(c), d = c.get("deps"), vapid = needPush(d);
    await limit(c, `pushtest:${u.id}`, 10, 3600e3);
    const subs = await enabledSubs(d.db, u.id);
    // 1.25.3: the title is the workspace the person joined first (this route isn't tied to a workspace)
    const [w] = await d.db.select({ name: workspaces.name }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, u.id)).orderBy(workspaceMembers.createdAt, workspaces.id).limit(1);
    const r = await pushTo({ db: d.db, push: d.push!, vapid }, subs, { ...pushFormat({ kind: "test", workspace: w?.name ?? "Kumiban", minimal: false }), url: `${d.env.appUrl}/settings/notifications`, tag: "kumiban-test" }, d.now());
    return c.json({ sent: r.sent, failed: subs.length - r.sent });
  })
  // The page is visible (src/web/integration/presence.ts, every 60 s while visible). Written at most every 30 s per
  // session, and only for people with a device turned on (nobody else gets a push to hold back): one statement either way.
  .post("/me/present", async (c) => {
    const u = requireUser(c), d = c.get("deps"), sid = c.get("sessionId");
    needPush(d);
    if (!sid) return c.json({ ok: true });
    const now = d.now();
    await d.db.update(sessions).set({ presentAt: now }).where(and(eq(sessions.id, sid), eq(sessions.userId, u.id),
      or(isNull(sessions.presentAt), lt(sessions.presentAt, new Date(now.getTime() - PRESENT_WRITE_MS))),
      sql`exists (select 1 from ${pushSubscriptions} where ${pushSubscriptions.userId} = ${u.id} and ${pushSubscriptions.disabledAt} is null)`));
    return c.json({ ok: true });
  })

  /* ---------- Slack: connect (OAuth v2), test DM, disconnect ---------- */
  .get("/slack/install", async (c) => {
    const u = c.get("user"), d = c.get("deps");
    if (!u) return c.redirect(`/signin?next=${encodeURIComponent("/app?settings=notifications")}`, 302);
    if (!d.env.slack || !d.slack) return fail(404, "slack_off", "Slack isn't set up on this server.");
    const state = newToken(24);
    // 1.12.0: the workspace Connect Slack was pressed in (?workspace=<id>, a member only): DMs asking Kumiban
    // are answered from it. Kept beside the state, never sent to Slack.
    const w = c.req.query("workspace") ?? "";
    const [inWs] = /^[0-9a-f-]{36}$/i.test(w) ? await d.db.select({ id: workspaceMembers.workspaceId }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, w), eq(workspaceMembers.userId, u.id))) : [];
    setCookie(c, STATE, inWs ? `${state}.${inWs.id}` : state, { httpOnly: true, secure: d.env.appUrl.startsWith("https://"), sameSite: "Lax", path: "/api/slack", maxAge: 600 });
    return c.redirect(d.slack.authorizeUrl({ clientId: d.env.slack.clientId, redirectUri: `${d.env.appUrl}/api/slack/callback`, state }), 302);
  })
  .get("/slack/callback", async (c) => {
    const u = c.get("user"), d = c.get("deps");
    if (!u) return c.redirect(`/signin?next=${encodeURIComponent("/app?settings=notifications")}`, 302);
    if (!d.env.slack || !d.slack) return c.redirect(back("error"), 302);
    // 1.12.0: a workspace install (Settings › Slack) comes back here too, with a signed state instead of the cookie's
    const ws = c.req.query("state")?.includes(".") ? verifySlackState(d.env.slack.tokenKey, c.req.query("state") ?? "", d.now()) : null;
    if (ws) return workspaceCallback(c, ws);
    // a personal install: the cookie holds the state, and since 1.12.0 the workspace it was started from
    const [state, linkWs] = (getCookie(c, STATE) ?? "").split(".");
    deleteCookie(c, STATE, { path: "/api/slack" });
    const q = c.req.query();
    if (q.error) return c.redirect(back("denied"), 302);
    if (!state || !q.state || q.state !== state || !q.code) return c.redirect(back("error"), 302);
    try {
      const inst = await d.slack.oauthAccess({ clientId: d.env.slack.clientId, clientSecret: d.env.slack.clientSecret, code: q.code, redirectUri: `${d.env.appUrl}/api/slack/callback` });
      const name = await d.slack.userName(inst.botToken, inst.userId).catch(() => "");
      const now = d.now(), enc = seal(d.env.slack.tokenKey, inst.botToken);
      await d.db.transaction(async (tx) => {
        const [row] = await tx.insert(slackInstallations).values({ teamId: inst.teamId, teamName: inst.teamName, botUserId: inst.botUserId, botTokenEnc: enc, installedBy: u.id, createdAt: now, updatedAt: now })
          .onConflictDoUpdate({ target: slackInstallations.teamId, set: { teamName: inst.teamName, botUserId: inst.botUserId, botTokenEnc: enc, updatedAt: now } }).returning({ id: slackInstallations.id });
        const workspaceId = linkWs || null;
        await tx.insert(slackLinks).values({ userId: u.id, installationId: row!.id, slackUserId: inst.userId, slackUserName: name, workspaceId, createdAt: now })
          .onConflictDoUpdate({ target: slackLinks.userId, set: { installationId: row!.id, slackUserId: inst.userId, slackUserName: name, workspaceId, createdAt: now } });
      });
      await audit(c, "slack_connected", { target: inst.teamId });
      // the test DM, once right after connecting (design/slack/test.json); a failure doesn't undo the connection
      await d.slack.postDm(inst.botToken, inst.userId, testPost(d.env.appUrl)).catch((e) => console.error(JSON.stringify({ level: "error", msg: "slack test dm failed", error: safeError(e) })));
      return c.redirect(back("connected"), 302);
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "slack connect failed", error: safeError(e) }));
      return c.redirect(back("error"), 302);
    }
  })
  .post("/slack/test", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    await limit(c, `slacktest:${u.id}`, 10, 3600e3);
    const s = await slackOf(d, u.id);
    if (!s || !d.env.slack || !d.slack) return fail(409, "slack_not_connected", "Connect Slack first.");
    try { await d.slack.postDm(open(d.env.slack.tokenKey, s.enc), s.link.slackUserId, testPost(d.env.appUrl)); }
    catch { return fail(503, "slack_failed", "Slack didn't take the message. Try again, or disconnect and connect again."); }
    return c.json({ ok: true });
  })
  .delete("/slack", async (c) => {
    const u = requireUser(c), d = c.get("deps");
    const s = await slackOf(d, u.id);
    if (!s) return c.json({ ok: true });
    await d.db.delete(slackLinks).where(eq(slackLinks.userId, u.id));
    // the last person in that Slack workspace, and no Kumiban workspace posting to its channels (1.12.0): revoke the bot
    // token and forget it
    const [left] = await d.db.select({ n: sql<number>`count(*)::int` }).from(slackLinks).where(eq(slackLinks.installationId, s.instId));
    const [chans] = await d.db.select({ n: sql<number>`count(*)::int` }).from(slackWorkspaces).where(eq(slackWorkspaces.installationId, s.instId));
    if (!left?.n && !chans?.n) {
      if (d.slack && d.env.slack) await d.slack.revoke(open(d.env.slack.tokenKey, s.enc)).catch(() => undefined);
      await d.db.delete(slackInstallations).where(eq(slackInstallations.id, s.instId));
    }
    await audit(c, "slack_disconnected");
    return c.json({ ok: true });
  });

/* ---------- pages outside /api: unsubscribe (mail clients POST without an Origin), short links, Slack requests ---------- */
const LOGO = path.join(path.dirname(new URL(import.meta.url).pathname), "../../../design/emails/assets/logo-48.png");
// read once, without blocking the event loop (every email open loads it)
let logoFile: Promise<Buffer | null> | undefined;
const logo = () => (logoFile ??= fs.promises.readFile(LOGO).catch(() => null));
const LABEL: Record<NotifyEvent, string> = { ask: "decisions waiting on you", answer: "answers to your questions", mention: "@mentions and replies", reminder: "hourly reminders", comment: "comments on things you own", chat: "chat replies",
  // 1.12.0
  assign: "cards assigned to you", moved: "cards you’re on moving list", due: "due dates", limit: "your agents’ spending limits" };
const UNSUB_MS = 60 * 86400e3;
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string);
const SETTINGS = "/app?settings=notifications";

export function notifyPages(_deps: Deps) {
  const app = new Hono<AppEnv>();
  // unsubscribe links work for 60 days (SPEC "Unsubscribe page")
  const find = async (d: Deps, token: string) => {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
    const [t] = await d.db.select().from(unsubscribeTokens).where(eq(unsubscribeTokens.tokenHash, hashToken(token)));
    return t && d.now().getTime() - t.createdAt.getTime() < UNSUB_MS ? t : null;
  };
  // the sign-in card (prototype system.js 'unsubscribe' states; src/server/card-page.ts), with the self-hosted fonts
  const fonts = fontsFileOf(_deps.webDir);
  const page = (title: string, inner: string) => cardPage({ title, inner, fontsCss: fonts });
  const whoOf = async (d: Deps, userId: string) => {
    const [u] = await d.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    const [s] = await d.db.select({ id: slackLinks.userId }).from(slackLinks).where(eq(slackLinks.userId, userId));
    // "You’ll still see them in Kumiban and Slack" only when the person has Slack connected
    return { email: esc(u?.email ?? ""), still: `You’ll still see them in Kumiban${s ? " and Slack" : ""}.` };
  };
  const bad = () => page("This link doesn’t work any more", `<span class="aico" aria-hidden="true">${ICONS.alert}</span><h1>This link doesn’t work any more</h1><p class="asub">Unsubscribe links work for 60 days. Sign in to change which emails you get.</p><a class="btn" href="/signin">Sign in</a>`);
  const setEmail = async (d: Deps, t: typeof unsubscribeTokens.$inferSelect, on: boolean) => {
    const now = d.now();
    const { prefs } = await prefsOf(d.db, t.userId);
    prefs.events[t.event].email = on;
    const { timeZone: _zone, ...saved } = prefs; // the zone lives on the person (users.time_zone)
    await d.db.insert(userNotificationPrefs).values({ userId: t.userId, ...saved, updatedAt: now }).onConflictDoUpdate({ target: userNotificationPrefs.userId, set: { events: prefs.events, updatedAt: now } });
    if (!on) await d.db.update(unsubscribeTokens).set({ usedAt: now }).where(and(eq(unsubscribeTokens.id, t.id), isNull(unsubscribeTokens.usedAt)));
  };
  const done = async (d: Deps, t: typeof unsubscribeTokens.$inferSelect, token: string) => {
    const w = await whoOf(d, t.userId);
    return page("You’re unsubscribed", `<span class="aico" aria-hidden="true">${ICONS.check}</span><h1>You’re unsubscribed</h1><p class="asub">No more emails about <b>${LABEL[t.event]}</b> for <b>${w.email}</b>. ${w.still}</p><form method="post" action="/unsubscribe/${token}/undo" class="row"><button type="submit" class="btn plain">Undo</button><a class="btn ghost" href="${SETTINGS}">All notification settings</a></form><p class="sample">Security, billing and account emails can’t be turned off.</p>`);
  };
  const nostore = (c: C) => { c.header("cache-control", "no-store"); c.header("referrer-policy", "no-referrer"); };
  app.get("/unsubscribe", (c) => c.redirect(`/unsubscribe/${encodeURIComponent(c.req.query("t") ?? "")}`, 302));
  // GET only asks: link scanners open links, and must not unsubscribe anyone (SPEC §11m "Unsubscribe, before confirming")
  app.get("/unsubscribe/:token", async (c) => {
    const t = await find(_deps, c.req.param("token"));
    nostore(c);
    if (!t) return c.html(bad(), 404);
    const w = await whoOf(_deps, t.userId);
    return c.html(page("Stop these emails?", `<span class="aico" aria-hidden="true">${ICONS.mail}</span><h1>Stop these emails?</h1><p class="asub">No more emails about <b>${LABEL[t.event]}</b> for <b>${w.email}</b>. ${w.still}</p><form method="post"><button type="submit" class="btn">Unsubscribe</button><a class="btn ghost" href="${SETTINGS}">All notification settings</a></form><p class="sample">Opening this link changed nothing. Security, billing and account emails can’t be turned off.</p>`));
  });
  // one-click (RFC 8058): the mail client POSTs "List-Unsubscribe=One-Click"; no sign-in needed, the token is the proof
  app.post("/unsubscribe/:token", async (c) => {
    const d = _deps, token = c.req.param("token"), t = await find(d, token);
    nostore(c);
    if (!t) return c.html(bad(), 404);
    await setEmail(d, t, false);
    return c.html(await done(d, t, token));
  });
  app.post("/unsubscribe/:token/undo", async (c) => {
    const d = _deps, t = await find(d, c.req.param("token"));
    nostore(c);
    if (!t) return c.html(bad(), 404);
    await setEmail(d, t, true);
    return c.html(page("You’re subscribed again", `<span class="aico" aria-hidden="true">${ICONS.check}</span><h1>You’re subscribed again</h1><p class="asub">You’ll get emails for <b>${LABEL[t.event]}</b> again.</p><a class="btn plain" href="${SETTINGS}">Notification settings</a>`));
  });
  // Slack calls this for button clicks; ours are link buttons, so it only needs a signed request and an empty 200
  app.post("/slack/actions", async (c) => {
    const d = _deps;
    if (!d.env.slack) return c.body(null, 404);
    const raw = await c.req.text();
    if (!verifySlack(d.env.slack.signingSecret, c.req.header("x-slack-request-timestamp"), c.req.header("x-slack-signature"), raw, d.now())) return c.body(null, 401);
    return c.body(null, 200);
  });
  // the links in emails and DMs (design/emails/README.md)
  // 1.3.2: /decision/<uuid> and /card/<uuid> are gone: web addresses never carry a uuid
  app.get("/decisions", (c) => c.redirect("/app/decisions", 302));
  app.get("/settings/notifications", (c) => c.redirect("/app?settings=notifications", 302));
  app.get("/email/logo-48.png", async (c) => {
    const buf = await logo();
    return buf ? c.body(new Uint8Array(buf), 200, { "content-type": "image/png", "cache-control": "public, max-age=86400" }) : c.body(null, 404);
  });
  return app;
}
