// SPDX-License-Identifier: FSL-1.1-MIT
// Shared request plumbing: dependencies, the signed-in person, JSON errors, input validation, cookies.
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { z } from "zod";
import type { DB } from "./db/index.ts";
import type { Env } from "./env.ts";
import type { Mailer } from "./email/index.ts";
import type { RateLimiter } from "./ratelimit.ts";
import type { ErrorReporter } from "./observe.ts";
import type { User } from "./auth/session.ts";
import type { GoogleOAuth } from "./auth/google.ts";
import type { Storage } from "./storage.ts";
import type { Hub } from "./realtime.ts";
import type { SlackApi } from "./notify/slack.ts";
import type { GitHubApi } from "./github.ts";
import type { TrelloApi } from "./imports/trello.ts";
import type { WebhookSender } from "./webhooks.ts";
import { SESSION_MS } from "./auth/session.ts";
import { auditLog } from "./db/schema.ts";
import { findSecretIn, scansPath, secretMessage } from "./secret-scan.ts";

// trello: the Trello API client (a fake in tests; the key comes per workspace, src/server/imports/trello-key.ts); imports: wakes the import runner.
// slack: the Slack Web API when the Slack app is configured (a fake in tests). slackKick: reply to stored Slack DMs now
// (1.12.0; set by start.ts, absent in tests). push: the browser push sender when the VAPID keys are set (1.25.0; a fake in tests).
// storage: attachment files (src/server/storage.ts). google: the OAuth client when GOOGLE_CLIENT_ID/SECRET are set (a fake in tests). webDir: the built SPA (dist/web).
export interface Deps { db: DB; env: Env; mailer: Mailer; limiter: RateLimiter; storage: Storage; now: () => Date; fetchImpl?: typeof fetch; resolve?: import("./netsafe.ts").Resolve; google?: GoogleOAuth | null; webDir?: string; hub?: Hub; slack?: SlackApi | null; push?: import("./notify/push.ts").PushSender | null; github?: GitHubApi | null; trello?: TrelloApi | null; imports?: { kick: () => void }; reporter?: ErrorReporter; inngest?: (c: import("hono").Context) => Promise<Response>; webhooks?: WebhookSender; slackKick?: () => void; stripe?: import("./stripe.ts").StripeApi | null }
export interface AppEnv { Variables: { deps: Deps; user: User | null; sessionId: string | null; requestId: string } }
export type C = Context<AppEnv>;

export class ApiError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 429 | 503;
  code: string;
  field: string | undefined;
  extra: Record<string, unknown> | undefined;
  constructor(status: ApiError["status"], code: string, message: string, field?: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status; this.code = code; this.field = field; this.extra = extra;
  }
}
export const fail = (status: ApiError["status"], code: string, message: string, field?: string, extra?: Record<string, unknown>): never => { throw new ApiError(status, code, message, field, extra); };

export async function body<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return fail(400, "bad_json", "The request body isn't JSON."); }
  const r = schema.safeParse(raw);
  if (!r.success) {
    const issue = r.error.issues[0];
    return fail(400, "invalid", issue?.message || "Check the form.", issue?.path.map(String).join(".") || undefined);
  }
  if (scansPath(c.req.path)) { const s = findSecretIn(r.data); if (s) return fail(400, "secret_detected", secretMessage(s.kind), s.field); } // 1.23.6
  return r.data;
}

export function requireUser(c: C): User {
  const u = c.get("user");
  if (!u) return fail(401, "signed_out", "Sign in to continue.");
  return u;
}

// The client address for rate limits and the audit log. Behind a CDN that sets its own client-address header (Cloudflare's
// CF-Connecting-IP), TRUSTED_CLIENT_IP_HEADER names it and it is read first; it is never read unless configured, since
// a client could send it. Otherwise: proxies append to X-Forwarded-For, so the leftmost entries are whatever the client
// sent; count PROXY_HOPS (default 1) trusted proxies from the right instead.
export const ip = (c: Context): string => {
  const env = (c.get("deps" as never) as Deps | undefined)?.env;
  if (env?.clientIpHeader) {
    const v = (c.req.header(env.clientIpHeader) ?? "").trim();
    if (v && /^[0-9A-Fa-f:.]+$/.test(v)) return v.slice(0, 64);
  }
  const xs = (c.req.header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!xs.length) return "local";
  const hops = env?.proxyHops ?? 1;
  return xs[Math.max(0, xs.length - Math.max(1, hops))]!.slice(0, 64);
};

export async function limit(c: C, key: string, n: number, windowMs: number) {
  if (!(await c.get("deps").limiter.take(key, n, windowMs))) {
    c.header("retry-after", String(Math.ceil(windowMs / 1000)));
    fail(429, "rate_limited", "Too many tries. Wait a moment and try again.");
  }
}

// production cookies use the __Host- prefix: Secure, Path=/, no Domain
export const cookieName = (env: Env) => env.appUrl.startsWith("https://") ? "__Host-kumiban_session" : "kumiban_session";
export const readCookie = (c: C) => getCookie(c, cookieName(c.get("deps").env));
export function writeCookie(c: C, token: string) {
  const env = c.get("deps").env;
  setCookie(c, cookieName(env), token, { httpOnly: true, secure: env.appUrl.startsWith("https://"), sameSite: "Lax", path: "/", maxAge: SESSION_MS / 1000 });
}
export const clearCookie = (c: C) => { const env = c.get("deps").env; deleteCookie(c, cookieName(env), { path: "/", secure: env.appUrl.startsWith("https://") }); };

// the audit log keeps an IP only for sign-ins and agent connections (cleared after 90 days, src/server/purge.ts)
export const AUDIT_IP_ACTIONS = new Set(["signin", "signin_google", "signin_failed", "signup", "signup_google", "agent.connected", "agent.reconnected"]);
export async function audit(c: C, action: string, o: { workspaceId?: string | null; actorId?: string | null; target?: string | null } = {}) {
  await c.get("deps").db.insert(auditLog).values({ workspaceId: o.workspaceId ?? null, actorType: o.actorId === undefined || o.actorId ? "user" : "system", actorId: o.actorId ?? c.get("user")?.id ?? null, action, target: o.target ?? null, ip: AUDIT_IP_ACTIONS.has(action) ? ip(c) : null, createdAt: c.get("deps").now() });
}

export const normEmail = (e: string) => e.trim().toLowerCase();
export const initialsOf = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
// avatar and workspace colours: the prototype's swatches, picked from the name so they stay stable
const SWATCH = ["#3343B8", "#7C3AED", "#0F766E", "#BE123C", "#B45309", "#0369A1", "#4D7C0F", "#9D174D"];
export const colorFor = (s: string) => SWATCH[[...s].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % SWATCH.length] as string;
// the address of an agent's uploaded picture (SPEC 7.2); the stored key changes on every upload, so it can be cached for good
export const pictureUrl = (a: { id: string; pictureKey: string | null }) => a.pictureKey ? `/api/agents/${a.id}/picture?v=${(a.pictureKey.split("/").pop() ?? "").replace(/\.webp$/, "")}` : null;
