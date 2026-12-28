// SPDX-License-Identifier: FSL-1.1-MIT
// Test harness: the real app on an in-memory Postgres (PGlite) with a mailer that keeps emails. No network.
import type { StripeApi } from "../src/server/stripe.ts";
import "./net-guard.ts";
import { after, afterEach, beforeEach } from "node:test";
import { createApp } from "../src/server/app.ts";
import { closeMemoryDatabases, memory, memoryMark } from "../src/server/db/index.ts";
import { readEnv } from "../src/server/env.ts";
import type { Env } from "../src/server/env.ts";
import { MemoryMailer } from "../src/server/email/index.ts";
import { PgRateLimiter } from "../src/server/ratelimit.ts";
import { cheapPasswordsForTests } from "../src/server/auth/password.ts";
import { memoryBlobs, signedStorage } from "../src/server/storage.ts";
import { Hub } from "../src/server/realtime.ts";
import type { SlackApi } from "../src/server/notify/slack.ts";
import type { PushSender } from "../src/server/notify/push.ts";
import type { GitHubApi } from "../src/server/github.ts";
import type { TrelloApi } from "../src/server/imports/trello.ts";
import type { GoogleOAuth } from "../src/server/auth/google.ts";

// No network in tests (test/net-guard.ts, also loaded for every file by the test command). PGlite and app.request() need none.

cheapPasswordsForTests();
// after each test, close the databases it opened (closing empties one and keeps it for the next test, which is much
// cheaper than starting a new one; src/server/db/index.ts memory()); a stack, so a subtest closes only its own. After
// the file, close everything, so the test process can exit.
const marks: number[] = [];
beforeEach(() => { marks.push(memoryMark()); });
afterEach(() => closeMemoryDatabases(marks.pop() ?? memoryMark()));
after(() => closeMemoryDatabases());

export const APP_URL = "http://kumiban.test";
export const TEST_WEBHOOK_KEY = Buffer.alloc(32, 7).toString("base64"); // test-only

export async function harness(over: Partial<Env> = {}, fetchImpl?: typeof fetch, slack?: SlackApi, trello?: TrelloApi, google?: GoogleOAuth, github?: GitHubApi, stripe?: StripeApi, push?: PushSender) {
  const { db, close, listen } = await memory();
  const hub = new Hub();
  await listen(hub.receive);
  const mailer = new MemoryMailer();
  let t = Date.parse("2026-12-08T12:00:00Z");
  const clock = { now: () => new Date(t), advance: (ms: number) => { t += ms; } };
  // quiet logs; per-IP budgets high (every test browser shares one IP); test/hardening.test.ts sets its own
  const env = { ...readEnv({ APP_URL, ALLOW_SIGNUP: "true", WEBHOOK_SECRET_KEY: TEST_WEBHOOK_KEY, LOG_REQUESTS: "false", RATE_LIMIT_API_PER_MIN: "1000000", RATE_LIMIT_AGENT_IP_PER_MIN: "1000000" }), ...over };
  const storage = signedStorage("memory", memoryBlobs(), Buffer.alloc(32, 7), () => t);
  const deps = { db, env, mailer, limiter: new PgRateLimiter(db, () => t), storage, now: clock.now, hub, ...(fetchImpl ? { fetchImpl } : {}), ...(slack ? { slack } : {}), ...(trello ? { trello } : {}), ...(google ? { google } : {}), ...(github ? { github } : {}), ...(stripe ? { stripe } : {}), ...(push ? { push } : {}) };
  const app = createApp(deps);
  // a second app server on the same database, like another replica: its own Hub (events and long-poll waiters) and its
  // own LISTEN subscription, so anything it hears from the first one came through Postgres NOTIFY
  const replica = async () => {
    const hub2 = new Hub();
    await listen(hub2.receive);
    return { app: createApp({ ...deps, limiter: new PgRateLimiter(db, () => t), hub: hub2 }), hub: hub2 };
  };
  return { app, db, mailer, clock, close, env, storage, replica, hub, ...(slack ? { slack } : {}) };
}

// replica and hub are optional so hand-built harnesses (test/web.test.ts) still fit
export type H = Omit<Awaited<ReturnType<typeof harness>>, "replica" | "hub"> & { replica?: Awaited<ReturnType<typeof harness>>["replica"]; hub?: Hub };

// a browser: keeps its cookie, sends the app's Origin
export function browser(h: H, ip = "203.0.113.1") {
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await h.app.request(path, {
      method, headers: { origin: APP_URL, "x-forwarded-for": ip, ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const set = r.headers.get("set-cookie");
    if (set) { const [kv] = set.split(";"); cookie = /=$/.test(kv ?? "") || /Max-Age=0/i.test(set) ? "" : (kv ?? ""); }
    const text = await r.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, headers: r.headers };
  };
  return {
    get: (p: string) => call("GET", p), post: (p: string, b: unknown = {}, hd?: Record<string, string>) => call("POST", p, b, hd),
    patch: (p: string, b: unknown) => call("PATCH", p, b), put: (p: string, b: unknown = {}) => call("PUT", p, b), del: (p: string, b?: unknown) => call("DELETE", p, b),
    get cookie() { return cookie; }, set cookie(v: string) { cookie = v; },
  };
}

// the token in the last email's link to this address
export function linkToken(h: H, to: string, kind: "verify" | "reset" | "invite"): string {
  const m = h.mailer.last(to);
  if (!m) throw new Error(`no email to ${to}`);
  const re = kind === "invite" ? /\/invite\/([A-Za-z0-9_-]+)/ : new RegExp(`/${kind}\\?token=([A-Za-z0-9_-]+)`);
  const x = re.exec(m.text);
  if (!x?.[1]) throw new Error(`no ${kind} link in "${m.subject}"`);
  return x[1];
}

// set up the server and return the owner's browser
export async function setUp(h: H, o: { name?: string; email?: string; password?: string; workspace?: string } = {}) {
  const b = browser(h);
  const r = await b.post("/api/setup", { name: o.name ?? "Ana Ruiz", email: o.email ?? "ana@example.test", password: o.password ?? "a long passphrase", workspace: o.workspace ?? "Northwind" });
  if (r.status !== 201) throw new Error(`setup failed: ${JSON.stringify(r.json)}`);
  return { b, workspaceId: r.json.workspaceId as string, user: r.json.user };
}

// a built fonts stylesheet as Vite writes it (assets/fonts-*.css): every Inter weight's latin face, one other subset and
// the "Inter Fallback" faces (src/server/fonts.ts)
export const FONTS_CSS = [400, 500, 600, 700, 800].map((w) =>
  `@font-face{font-family:Inter;font-style:normal;font-display:swap;font-weight:${w};src:url(/assets/inter-cyrillic-${w}-normal-c${w}.woff2) format("woff2");unicode-range:U+0301,U+0400-045F}` +
  `@font-face{font-family:Inter;font-style:normal;font-display:swap;font-weight:${w};src:url(/assets/inter-latin-${w}-normal-h${w}.woff2) format("woff2"),url(/assets/inter-latin-${w}-normal-h${w}.woff) format("woff");unicode-range:U+0000-00FF}`).join("") +
  `@font-face{font-family:JetBrains Mono;font-weight:500;src:url(/assets/jetbrains-mono-latin-500-normal-j.woff2) format("woff2")}` +
  `@font-face{font-family:"Inter Fallback";font-style:normal;font-weight:100 500;src:local("Arial");size-adjust:107.12%;ascent-override:90.44%;descent-override:22.52%;line-gap-override:0%}` +
  `@font-face{font-family:"Inter Fallback";font-style:normal;font-weight:600 900;src:local("Arial Bold");size-adjust:107.12%;ascent-override:90.44%;descent-override:22.52%;line-gap-override:0%}`;
