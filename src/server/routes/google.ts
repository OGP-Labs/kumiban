// SPDX-License-Identifier: FSL-1.1-MIT
// "Continue with Google" routes. Off unless GOOGLE_CLIENT_ID/SECRET are set (GET /api/config tells the pages).
// Links by google_sub, then by a verified email; a new Google account counts as verified.
import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { AppEnv, C } from "../http.ts";
import { audit, ip, limit } from "../http.ts";
import { invitations, users } from "../db/schema.ts";
import { pkce } from "../auth/google.ts";
import { revokeAllSessions } from "../auth/session.ts";
import { newUser, setupOpen, signIn } from "./auth.ts";
import { welcomeEmail } from "../email/account.ts";
import { sendQuiet } from "../email/send.ts";
import { safeError } from "../observe.ts";

const COOKIE = "kumiban_oauth", PATH = "/api/auth/google";
// only same-site paths, never "//host" or a scheme
export const safeNext = (n: string | undefined | null) => n && /^\/(?!\/)[\w\-./?=&%~]*$/.test(n) && !n.startsWith("/api/") ? n : null;
const redirectUri = (c: C) => `${c.get("deps").env.appUrl}${PATH}/callback`;
const back = (c: C, code: string) => c.redirect(`/signin?error=${code}`, 302);

export const google = new Hono<AppEnv>()
  .get("/auth/google/start", async (c) => {
    const g = c.get("deps").google;
    if (!g) return c.json({ error: { code: "not_found", message: "Not found." } }, 404);
    await limit(c, `google:${ip(c)}`, 30, 600e3);
    const p = pkce(), next = safeNext(c.req.query("next"));
    const secure = c.get("deps").env.appUrl.startsWith("https://");
    // ?link=1 from Settings › Account › Sign-in methods: connect Google to the signed-in account
    const me = c.req.query("link") === "1" ? c.get("user") : null;
    setCookie(c, COOKIE, Buffer.from(JSON.stringify({ s: p.state, v: p.verifier, n: next, ...(me ? { l: me.id } : {}) })).toString("base64url"), { httpOnly: true, secure, sameSite: "Lax", path: PATH, maxAge: 600 });
    return c.redirect(g.authUrl({ state: p.state, challenge: p.challenge, redirectUri: redirectUri(c) }), 302);
  })
  .get("/auth/google/callback", async (c) => {
    const d = c.get("deps"), g = d.google;
    if (!g) return c.json({ error: { code: "not_found", message: "Not found." } }, 404);
    let saved: { s?: string; v?: string; n?: string | null; l?: string } = {};
    try { saved = JSON.parse(Buffer.from(getCookie(c, COOKIE) ?? "", "base64url").toString("utf8")); } catch { /* falls through to the state check */ }
    deleteCookie(c, COOKIE, { path: PATH, secure: d.env.appUrl.startsWith("https://") });
    const code = c.req.query("code"), state = c.req.query("state");
    if (!code || !state || !saved.s || !saved.v || state !== saved.s) return back(c, "google_failed");
    let p;
    try { p = await g.exchange({ code, verifier: saved.v, redirectUri: redirectUri(c) }); } catch (e) { console.error(JSON.stringify({ level: "warn", msg: "google sign-in failed", error: safeError(e) })); return back(c, "google_failed"); }
    if (saved.l) {
      // connecting: only for the same signed-in person who started it; a Google account already on another login is refused
      const me = c.get("user"), done = (r: string) => c.redirect(`/app?settings=account&google=${r}`, 302);
      if (!me || me.id !== saved.l) return back(c, "google_failed");
      const [other] = await d.db.select({ id: users.id }).from(users).where(eq(users.googleSub, p.sub));
      if (other && other.id !== me.id) return done("taken");
      await d.db.update(users).set({ googleSub: p.sub, updatedAt: d.now() }).where(eq(users.id, me.id));
      await audit(c, "google_connected", { actorId: me.id });
      return done("connected");
    }
    if (!p.email || !p.emailVerified) return back(c, "google_unverified");
    if (await setupOpen(c)) return c.redirect("/setup", 302);
    let [u] = await d.db.select().from(users).where(eq(users.googleSub, p.sub));
    if (!u) {
      [u] = await d.db.select().from(users).where(eq(users.email, p.email));
      if (u) {
        // an unverified account was never proven to own this address: Google now proves it, so whoever set its
        // password (possibly someone else, pre-registering the address) loses it, and its sessions end
        const unproven = !u.emailVerifiedAt;
        await d.db.update(users).set({ googleSub: p.sub, emailVerifiedAt: u.emailVerifiedAt ?? d.now(), ...(unproven ? { passwordHash: null } : {}), updatedAt: d.now() }).where(eq(users.id, u.id));
        if (unproven) { await revokeAllSessions(d.db, u.id); c.set("sessionId", null); }
      }
    }
    if (!u) {
      // a new account: open sign-up, or a pending invite to this address (invite-only servers)
      const [inv] = await d.db.select({ id: invitations.id }).from(invitations).where(and(eq(invitations.email, p.email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, d.now()))).limit(1);
      if (!d.env.allowSignup && !inv) return back(c, "signup_closed");
      u = await newUser(c, { name: p.name || p.email, email: p.email, password: null, verified: true });
      // first Google sign-in; not for people joining through an invite (design/emails README: they get nothing extra)
      if (!inv) await sendQuiet(d.mailer, welcomeEmail(d.env.appUrl, u.email, u.name));
      await d.db.update(users).set({ googleSub: p.sub }).where(eq(users.id, u.id));
      await audit(c, "signup_google", { actorId: u.id });
    }
    await signIn(c, u.id);
    await audit(c, "signin_google", { actorId: u.id });
    return c.redirect(safeNext(saved.n) ?? "/app", 302);
  });
