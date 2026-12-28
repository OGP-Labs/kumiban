// SPDX-License-Identifier: FSL-1.1-MIT
// Accounts (SPEC §1, §7 Sign in / Sign up / Reset, Non-functional requirements › Auth, "System pages" › Self-hosted first run).
import { validZone } from "../../shared/time-zone.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AppEnv, C, Deps } from "../http.ts";
import { audit, body, clearCookie, colorFor, fail, initialsOf, ip, limit, normEmail, readCookie, requireUser, writeCookie } from "../http.ts";
import { decisions, dmMessages, emailTokens, users, workspaceMembers, workspaces } from "../db/schema.ts";
import { checkPassword, hashPassword, passwordProblem } from "../auth/password.ts";
import { inviteRequestsOn } from "../env.ts";
import { createSession, revokeAllSessions, revokeSession } from "../auth/session.ts";
import type { User } from "../auth/session.ts";
import { hashToken, newToken } from "../auth/tokens.ts";
import { resetEmail, verifyEmail } from "../email/index.ts";
import { emailChangeConfirmEmail, emailChangedEmail, passwordChangedEmail, welcomeEmail } from "../email/account.ts";
import { inBackground, sendQuiet } from "../email/send.ts";
import { createWorkspace, slugField } from "./workspaces.ts";
import { liveBoardsOf, planOf } from "../billing.ts";

const VERIFY_MS = 24 * 3600e3, RESET_MS = 3600e3;
const MIN = 60e3, HOUR = 3600e3;

const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
const name = z.string().trim().min(1, "Enter your name.").max(80);
const password = z.string().max(256);

const PW_MESSAGES = { too_short: "Use at least 8 characters.", too_long: "Use at most 256 characters.", breached: "This password has appeared in a data breach. Choose another." } as const;
export async function checkNewPassword(c: C, pw: string, field = "password") {
  const d = c.get("deps");
  const p = await passwordProblem(pw, { pwnedCheck: d.env.pwnedCheck, fetchImpl: d.fetchImpl });
  if (p) fail(400, `password_${p}`, PW_MESSAGES[p], field);
}

export const TIPS = ["dec", "chat", "decchip", "sess"] as const;
export const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name, initials: u.initials, avatarColor: u.avatarColor, theme: u.theme, timeZone: u.timeZone ?? null, tipsDismissed: u.tipsDismissed ?? [], verified: !!u.emailVerifiedAt, hasPassword: !!u.passwordHash, hasGoogle: !!u.googleSub });

export async function signIn(c: C, userId: string) {
  const d = c.get("deps");
  const old = c.get("sessionId");
  if (old) await revokeSession(d.db, old); // a new session on every sign-in
  const token = await createSession(d.db, userId, d.now(), { ip: ip(c), ua: c.req.header("user-agent") });
  writeCookie(c, token);
}

// a failed send is logged and returns false, never an error: the account change already happened, and the page's
// Resend (verify banner, Settings › Account) asks for another
export async function sendVerify(c: C, u: { id: string; email: string; name?: string }, to = u.email): Promise<boolean> {
  const d = c.get("deps"), token = newToken();
  await d.db.insert(emailTokens).values({ userId: u.id, kind: "verify", tokenHash: hashToken(token), email: to, expiresAt: new Date(d.now().getTime() + VERIFY_MS), createdAt: d.now() });
  // a new address for an existing account gets "Confirm your new email"; sign-up gets "Verify your email"
  return sendQuiet(d.mailer, to === u.email ? verifyEmail(d.env.appUrl, to, token) : emailChangeConfirmEmail(d.env.appUrl, to, token, { name: u.name ?? "Someone", from: u.email }));
}

const anyAccount = async (d: Deps) => !!(await d.db.select({ id: users.id }).from(users).limit(1)).length;
export const hasAccounts = async (c: C) => anyAccount(c.get("deps"));
// "Set up Kumiban" is open only on a server with no accounts yet, and never when FIRST_RUN_SETUP is off (hosted service)
export const setupOpen = async (c: C) => c.get("deps").env.firstRunSetup && !(await hasAccounts(c));

// GET /api/config and GET /api/me, as functions: the app's HTML carries both for the first paint (src/server/web.ts)
export async function publicConfig(d: Deps) {
  return { setupNeeded: d.env.firstRunSetup && !(await anyAccount(d)), allowSignup: d.env.allowSignup, google: !!d.google, billing: d.env.billingEnabled, sourceUrl: d.env.sourceUrl, chatKeepDays: d.env.chatKeepDays, activityKeepDays: d.env.activityKeepDays, contactEmail: d.env.contactEmail, inviteRequests: inviteRequestsOn(d.env), ...(d.env.push && d.push ? { push: true } : {}) }; // 1.25.0: push only when on
}
export async function meFor(d: Deps, u: User) {
  const ws = await d.db.select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug, color: workspaces.color, role: workspaceMembers.role, title: workspaceMembers.title, decisionsOnly: workspaces.decisionsOnly, startPage: workspaces.startPage, minimalEmail: workspaces.minimalEmail, minimalMe: workspaceMembers.minimalEmail })
    .from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, u.id)).orderBy(workspaces.createdAt);
  // a tip is skipped once the person used the feature: answered a decision, or sent an agent a chat message
  const [answered] = await d.db.select({ id: decisions.id }).from(decisions).where(and(eq(decisions.answeredByType, "user"), eq(decisions.answeredById, u.id))).limit(1);
  const [chatted] = await d.db.select({ id: dmMessages.id }).from(dmMessages).where(and(eq(dmMessages.userId, u.id), eq(dmMessages.sender, "user"))).limit(1);
  const used = [...(answered ? ["dec", "decchip"] : []), ...(chatted ? ["chat"] : [])];
  // billing on: each workspace's plan for the switcher and Settings › Workspace (prototype planLabel), and on Free its
  // live board count ("2 of 3 boards"), not for guests; only workspaces this person is a member of
  const withPlan = d.env.billingEnabled ? await Promise.all(ws.map(async (w) => {
    const p = await planOf(d, w.id);
    const plan = p?.exempt ? "exempt" as const : p?.plan ?? "free";
    return { ...w, plan, ...(plan === "free" && w.role !== "guest" ? { planBoards: (await liveBoardsOf(d.db, w.id)).length } : {}) };
  })) : ws;
  return { user: publicUser(u), tipsUsed: used, workspaces: withPlan, config: { billing: d.env.billingEnabled, sourceUrl: d.env.sourceUrl } };
}

export async function newUser(c: C, v: { name: string; email: string; password: string | null; verified: boolean }): Promise<User> {
  const d = c.get("deps");
  const [u] = await d.db.insert(users).values({
    email: v.email, name: v.name, initials: initialsOf(v.name), avatarColor: colorFor(v.email),
    passwordHash: v.password ? await hashPassword(v.password) : null, emailVerifiedAt: v.verified ? d.now() : null, createdAt: d.now(), updatedAt: d.now(),
  }).onConflictDoNothing().returning();
  if (!u) return fail(409, "email_taken", "An account with this email already exists. Sign in instead.", "email");
  return u;
}

async function useToken(c: C, kind: "verify" | "reset", token: string) {
  const d = c.get("deps");
  const [t] = await d.db.select().from(emailTokens).where(and(eq(emailTokens.tokenHash, hashToken(token)), eq(emailTokens.kind, kind)));
  if (!t) return fail(404, "link_invalid", "This link isn't valid. Ask for a new one.");
  if (t.usedAt) return fail(410, "link_used", "This link was already used. Ask for a new one.");
  if (t.expiresAt <= d.now()) return fail(410, "link_expired", "This link has expired. Ask for a new one.");
  const [claimed] = await d.db.update(emailTokens).set({ usedAt: d.now() }).where(and(eq(emailTokens.id, t.id), isNull(emailTokens.usedAt))).returning();
  if (!claimed) return fail(410, "link_used", "This link was already used. Ask for a new one.");
  return t;
}

export const auth = new Hono<AppEnv>()

  // what the signed-out pages need to know (public; no account data)
  .get("/config", async (c) => c.json(await publicConfig(c.get("deps"))))

  // first run of a self-hosted server: no accounts yet → "Set up Kumiban"
  .get("/setup", async (c) => c.json({ needed: await setupOpen(c) }))
  .post("/setup", async (c) => {
    await limit(c, `setup:${ip(c)}`, 10, 10 * MIN);
    if (!c.get("deps").env.firstRunSetup) return fail(403, "setup_off", "This server has no setup page. Sign up instead.");
    const v = await body(c, z.object({ name, email, password, workspace: z.string().trim().min(1, "Name your workspace.").max(60), slug: slugField.optional() }));
    await checkNewPassword(c, v.password);
    const d = c.get("deps");
    // the advisory lock makes two simultaneous first-run requests create one owner, not two
    const u = await d.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(4242)`);
      if ((await tx.select({ id: users.id }).from(users).limit(1)).length) return null;
      const [row] = await tx.insert(users).values({ email: v.email, name: v.name, initials: initialsOf(v.name), avatarColor: colorFor(v.email), passwordHash: await hashPassword(v.password), emailVerifiedAt: d.now(), createdAt: d.now(), updatedAt: d.now() }).returning();
      return row ?? null;
    });
    if (!u) return fail(409, "setup_done", "Kumiban is already set up. Sign in instead.");
    const ws = await createWorkspace(c, u.id, { name: v.workspace, title: null, decisionsOnly: false, slug: v.slug ?? null });
    await signIn(c, u.id);
    await audit(c, "setup", { workspaceId: ws.id, actorId: u.id });
    return c.json({ user: publicUser(u), workspaceId: ws.id }, 201);
  })

  .post("/auth/signup", async (c) => {
    const d = c.get("deps");
    await limit(c, `signup:${ip(c)}`, 5, 10 * MIN);
    if (await setupOpen(c)) return fail(409, "setup_needed", "Set up Kumiban first.");
    if (!d.env.allowSignup) return fail(403, "signup_closed", "Sign-up is by invite. Ask someone in your team to invite you.");
    const v = await body(c, z.object({ name, email, password }));
    await checkNewPassword(c, v.password);
    const u = await newUser(c, { ...v, verified: false });
    // the account and its session first: a failed verify email must not leave an account the person can't get into
    await signIn(c, u.id);
    await audit(c, "signup", { actorId: u.id });
    await d.limiter.take(`resend:${u.id}`, 1, 30e3); // the resend cooldown starts with this first email
    await sendVerify(c, u); // failure is logged; the verify banner's Resend sends another
    return c.json({ user: publicUser(u) }, 201);
  })

  .post("/auth/signin", async (c) => {
    const d = c.get("deps");
    const v = await body(c, z.object({ email, password }));
    await limit(c, `signin:ip:${ip(c)}`, 20, 10 * MIN);
    await limit(c, `signin:email:${v.email}`, 8, 10 * MIN);
    const [u] = await d.db.select().from(users).where(eq(users.email, v.email));
    // one message and the same password work whether or not the account exists (never reveal which)
    if (!(await checkPassword(u?.passwordHash ?? null, v.password)) || !u) {
      if (u) await audit(c, "signin_failed", { actorId: u.id });
      return fail(401, "invalid_credentials", "That email and password don't match.");
    }
    await signIn(c, u.id);
    await audit(c, "signin", { actorId: u.id });
    return c.json({ user: publicUser(u) });
  })

  .post("/auth/signout", async (c) => {
    const s = c.get("sessionId");
    if (s) await revokeSession(c.get("deps").db, s);
    clearCookie(c);
    return c.json({ ok: true });
  })
  .post("/auth/signout-everywhere", async (c) => {
    const u = requireUser(c);
    await revokeAllSessions(c.get("deps").db, u.id);
    clearCookie(c);
    await audit(c, "signout_everywhere", { actorId: u.id });
    return c.json({ ok: true });
  })

  .post("/auth/verify", async (c) => {
    const d = c.get("deps");
    const v = await body(c, z.object({ token: z.string().min(10).max(200) }));
    const t = await useToken(c, "verify", v.token);
    const [u] = await d.db.select().from(users).where(eq(users.id, t.userId));
    if (!u) return fail(404, "link_invalid", "This link isn't valid. Ask for a new one.");
    if (t.email !== u.email) {
      // confirming a new address from Settings › Account
      const [taken] = await d.db.select({ id: users.id }).from(users).where(eq(users.email, t.email));
      if (taken) return fail(409, "email_taken", "Another account uses this email now.");
      await d.db.update(users).set({ email: t.email, emailVerifiedAt: d.now(), updatedAt: d.now() }).where(eq(users.id, u.id));
      await audit(c, "email_changed", { actorId: u.id, target: t.email });
      await sendQuiet(d.mailer, emailChangedEmail(d.env.appUrl, u.email, t.email)); // to the old address
    } else if (!u.emailVerifiedAt) {
      const [first] = await d.db.update(users).set({ emailVerifiedAt: d.now(), updatedAt: d.now() }).where(and(eq(users.id, u.id), isNull(users.emailVerifiedAt))).returning({ id: users.id });
      if (first) await sendQuiet(d.mailer, welcomeEmail(d.env.appUrl, u.email, u.name)); // once: only the call that verified it
    }
    return c.json({ ok: true, email: t.email });
  })
  .post("/auth/verify/resend", async (c) => {
    const u = requireUser(c);
    if (u.emailVerifiedAt) return c.json({ ok: true, verified: true });
    await limit(c, `resend:${u.id}`, 1, 30e3); // the page shows a 30 s cooldown
    await limit(c, `resend-h:${u.id}`, 6, HOUR);
    if (!(await sendVerify(c, u))) return fail(503, "email_failed", "We couldn't send the email just now. Try again in a minute.");
    return c.json({ ok: true });
  })

  .post("/auth/forgot", async (c) => {
    const d = c.get("deps");
    const v = await body(c, z.object({ email }));
    await limit(c, `forgot:ip:${ip(c)}`, 10, HOUR);
    await limit(c, `forgot:email:${v.email}`, 3, HOUR);
    const [u] = await d.db.select().from(users).where(eq(users.email, v.email));
    if (u) {
      // after the response: awaiting the token and SMTP only when the account exists would tell who has one by timing
      const token = newToken(), now = d.now();
      inBackground("reset email", async () => {
        await d.db.insert(emailTokens).values({ userId: u.id, kind: "reset", tokenHash: hashToken(token), email: u.email, expiresAt: new Date(now.getTime() + RESET_MS), createdAt: now });
        await sendQuiet(d.mailer, resetEmail(d.env.appUrl, u.email, token));
      });
    }
    return c.json({ ok: true }); // the same answer, in the same time, either way
  })
  // the reset page's "For <email>.": only for a live, unused reset link; the link already proves the inbox
  .get("/auth/reset", async (c) => {
    const d = c.get("deps");
    await limit(c, `reset-peek:${ip(c)}`, 30, 10 * MIN);
    const token = c.req.query("token") ?? "";
    const [t] = token.length >= 10 && token.length <= 200 ? await d.db.select({ userId: emailTokens.userId, usedAt: emailTokens.usedAt, expiresAt: emailTokens.expiresAt }).from(emailTokens).where(and(eq(emailTokens.tokenHash, hashToken(token)), eq(emailTokens.kind, "reset"))) : [];
    if (!t || t.usedAt || t.expiresAt <= d.now()) return fail(404, "link_invalid", "This link isn't valid. Ask for a new one.");
    const [u] = await d.db.select({ email: users.email }).from(users).where(eq(users.id, t.userId));
    if (!u) return fail(404, "link_invalid", "This link isn't valid. Ask for a new one.");
    return c.json({ email: u.email });
  })
  .post("/auth/reset", async (c) => {
    const d = c.get("deps");
    await limit(c, `reset:${ip(c)}`, 10, 10 * MIN);
    const v = await body(c, z.object({ token: z.string().min(10).max(200), password }));
    await checkNewPassword(c, v.password);
    const t = await useToken(c, "reset", v.token);
    // the link proves the inbox, so the address counts as verified; every other session ends
    await d.db.update(users).set({ passwordHash: await hashPassword(v.password), emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, ${d.now()})`, updatedAt: d.now() }).where(eq(users.id, t.userId));
    await revokeAllSessions(d.db, t.userId);
    c.set("sessionId", null);
    await signIn(c, t.userId);
    await audit(c, "password_reset", { actorId: t.userId });
    const [pu] = await d.db.select({ email: users.email }).from(users).where(eq(users.id, t.userId));
    if (pu) await sendQuiet(d.mailer, passwordChangedEmail(d.env.appUrl, pu.email, d.now()));
    return c.json({ ok: true });
  })

  .get("/me", async (c) => c.json(await meFor(c.get("deps"), requireUser(c))))
  .patch("/me", async (c) => {
    const u = requireUser(c);
    const v = await body(c, z.object({ name: name.optional(), theme: z.enum(["system", "light", "dark", "crisp", "warm"]).optional(),
      // v1.3.0: the browser's zone on load, or the Settings › Account pick; an IANA name only
      timeZone: z.string().max(64).refine((v) => validZone(v) !== null, "Pick a time zone from the list.").transform((v) => validZone(v)!).optional() }));
    const d = c.get("deps");
    const [row] = await d.db.update(users).set({ ...v, ...(v.name ? { initials: initialsOf(v.name) } : {}), updatedAt: d.now() }).where(eq(users.id, u.id)).returning();
    return c.json({ user: publicUser(row as User) });
  })
  // first-run tips: Got it / × hides one for good; Settings › Account › Tips shows them all again
  .post("/me/tips", async (c) => {
    const u = requireUser(c);
    const v = await body(c, z.object({ dismiss: z.enum(TIPS) }));
    const d = c.get("deps");
    const next = [...new Set([...(u.tipsDismissed ?? []), v.dismiss])];
    await d.db.update(users).set({ tipsDismissed: next, updatedAt: d.now() }).where(eq(users.id, u.id));
    return c.json({ tipsDismissed: next });
  })
  .delete("/me/tips", async (c) => {
    const u = requireUser(c);
    const d = c.get("deps");
    await d.db.update(users).set({ tipsDismissed: [], updatedAt: d.now() }).where(eq(users.id, u.id));
    return c.json({ tipsDismissed: [] });
  })
  // change email: an unverified address is replaced at once; a verified one changes when the new one is confirmed
  .post("/me/email", async (c) => {
    const u = requireUser(c);
    const d = c.get("deps");
    const v = await body(c, z.object({ email, password: password.optional() }));
    await limit(c, `email:${u.id}`, 5, HOUR);
    if (u.passwordHash && !(await checkPassword(u.passwordHash, v.password ?? ""))) return fail(403, "wrong_password", "That password isn't right.", "password");
    const [taken] = await d.db.select({ id: users.id }).from(users).where(eq(users.email, v.email));
    if (taken && taken.id !== u.id) return fail(409, "email_taken", "Another account uses this email.", "email");
    if (!u.emailVerifiedAt) {
      const [row] = await d.db.update(users).set({ email: v.email, updatedAt: d.now() }).where(eq(users.id, u.id)).returning();
      await sendVerify(c, row as User);
      return c.json({ user: publicUser(row as User), pending: false });
    }
    await sendVerify(c, u, v.email);
    return c.json({ user: publicUser(u), pending: true });
  })
  .post("/me/password", async (c) => {
    const u = requireUser(c);
    const d = c.get("deps");
    const v = await body(c, z.object({ current: password.optional(), password }));
    await limit(c, `pw:${u.id}`, 10, HOUR);
    if (u.passwordHash && !(await checkPassword(u.passwordHash, v.current ?? ""))) return fail(403, "wrong_password", "Your current password isn't right.", "current");
    await checkNewPassword(c, v.password);
    await d.db.update(users).set({ passwordHash: await hashPassword(v.password), updatedAt: d.now() }).where(eq(users.id, u.id));
    await revokeAllSessions(d.db, u.id, c.get("sessionId") ?? undefined); // other devices sign in again
    await audit(c, "password_changed", { actorId: u.id });
    await sendQuiet(d.mailer, passwordChangedEmail(d.env.appUrl, u.email, d.now()));
    return c.json({ ok: true });
  });

