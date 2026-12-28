// SPDX-License-Identifier: FSL-1.1-MIT
// Configuration, only from environment variables (.env.example lists them all).
import { keyring } from "./secrets-key.ts";
import type { SealKey } from "./secrets-key.ts";
import crypto from "node:crypto";
import path from "node:path";
import type { StorageEnv } from "./storage.ts";
import { parseDbSsl } from "./db/ssl.ts";
import type { DbSslMode } from "./db/ssl.ts";
import { z } from "zod";
import { JOB_GROUPS } from "./job-events.ts";
import type { JobGroup, JobsDriver } from "./job-events.ts";

export interface Env {
  appUrl: string; // every absolute link, email and MCP snippet
  sourceUrl: string;
  sourceUrlSet: boolean; // SOURCE_URL was given (not the placeholder default): the landing footer links to the repository's docs
  contactEmail: string; // CONTACT_EMAIL: the landing page's "Book a demo" and "Contact" links; empty = those links are removed
  production: boolean;
  allowSignup: boolean; // false: sign-up is by invite (self-hosted default)
  firstRunSetup: boolean; // false: no "Set up Kumiban" page; the first person signs up like anyone else (hosted service)
  billingEnabled: boolean;
  // 1.19.0: Stripe (SPEC §6b), used only while billing is on. null = STRIPE_SECRET_KEY unset: billing actions answer 503.
  stripe: { secretKey: string; webhookSecret: string; automaticTax: boolean } | null;
  // 1.19.0: BILLING_EXEMPT_DOMAINS, lower-cased email domains whose workspaces (owner verified on one) get Pro for free
  billingExemptDomains: string[];
  maintenance: boolean;
  // the maintenance page: MAINTENANCE_UNTIL is free text ("14:00 UTC"), STATUS_URL an http(s) address; both optional
  maintenanceUntil: string;
  statusUrl: string;
  // retention of chat with agents and of activity history, in days: 365 and 730 unless a self-hoster sets them
  chatKeepDays: number;
  activityKeepDays: number;
  emailFrom: string;
  smtpUrl: string;
  pwnedCheck: boolean; // check new passwords against Have I Been Pwned (k-anonymity); a third-party request, so opt-in
  google: { clientId: string; clientSecret: string } | null; // "Continue with Google" shows only when both are set
  maxUploadMb: number; // per-file limit while billing is off (SPEC §6c)
  // STORAGE=s3 (S3_* below) or local (a folder under DATA_DIR); default s3 when S3_BUCKET is set, otherwise local
  storage: StorageEnv;
  trelloApiKey: string; // "Connect Trello" in Import (read-only token) for workspaces without their own key; JSON upload always works
  // ENCRYPTION_KEY (1.17.0, 32 bytes): every secret at rest is sealed with a key derived from it per purpose
  // (src/server/secrets-key.ts). A workspace's Trello key needs it; Slack, GitHub and webhooks fall back to their old keys.
  encryptionKey: Buffer | null;
  // the Kumiban Slack app (SPEC "Slack"): off unless the three Slack values and a key are set; tokenKey seals bot tokens
  // at rest (derived from ENCRYPTION_KEY, and SLACK_TOKEN_KEY for values sealed before 1.17.0)
  slack: { clientId: string; clientSecret: string; signingSecret: string; tokenKey: SealKey } | null;
  // 1.25.0: browser push (SPEC §6.4 "Push"): off unless VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are all set
  // and valid (see pushFrom); off, every push route is 404 and the engine marks push as decided without sending
  push: PushEnv | null;
  // the Kumiban GitHub App (SPEC "Sessions, repositories and boards"): off unless all six are set and the key parses;
  // tokenKey seals installation ids at rest and signs the connect state (32 bytes)
  github: GitHubEnv | null;
  logRequests: boolean; // one JSON line per request (LOG_REQUESTS, on by default)
  sentryDsn: string; // opt-in error tracking: a Sentry-compatible DSN; empty = nothing is sent anywhere
  // per-minute budgets: the session API per IP, each agent, and all agent calls from one IP
  rate: { apiPerIp: number; agent: number; agentPerIp: number };
  webhookKey: SealKey | null; // seals webhook signing secrets at rest (ENCRYPTION_KEY, and WEBHOOK_SECRET_KEY for older values); without either, endpoints can't be added
  webhooksAllowPrivate: boolean; // WEBHOOKS_ALLOW_PRIVATE: let webhooks reach private/loopback addresses (self-hosting on one network)
  proxyHops: number; // trusted proxies in front of the server (PROXY_HOPS, default 1): which X-Forwarded-For entry is the client
  // TRUSTED_CLIENT_IP_HEADER (e.g. CF-Connecting-IP): a header the CDN in front sets to the client address; when set it is
  // read instead of X-Forwarded-For. Off by default: a client could send any header, so only name one your proxy overwrites.
  clientIpHeader: string;
  // CLOUDFLARE_ANALYTICS_TOKEN: Cloudflare Web Analytics' public site token. Empty (the default) = no analytics. When set,
  // only the public landing page carries the beacon; the app, its sign-in pages, the API and OAuth pages never do.
  cfAnalyticsToken: string;
  // 1.18.0: TURNSTILE_SITE_KEY (public) and TURNSTILE_SECRET_KEY (secret): Cloudflare Turnstile for the landing page's
  // "Request an invite" form. The form is on only when sign-up is by invite and both keys are set
  // (inviteRequestsOn); otherwise "Request an invite" stays the mail link.
  turnstileSiteKey: string;
  turnstileSecretKey: string;
  // DATABASE_URL (empty when unset: main.ts stops with a message), DB_SSL, DB_SSL_CA, DB_POOL_MAX (default 10)
  database: DatabaseEnv;
  port: number; // PORT, default 3000
  emailTemplatesDir: string; // EMAIL_TEMPLATES_DIR: a folder whose files replace the bundled emails one by one; empty = none
  // GITHUB_APP_ID / SLACK_CLIENT_ID given although the rest is missing: start.ts warns that the integration is off
  partial: { github: boolean; slack: boolean; push: boolean };
  // who runs background jobs (src/server/job-events.ts). Unset = inline (one process, as before 1.11.0), so an
  // upgrade never stops a job; self-hosted installs are advised to run JOBS_DRIVER=worker beside src/server/worker.ts.
  jobsDriver: JobsDriver;
  // JOBS_DRIVER=inngest only: both keys are required; INNGEST_GROUPS lists the groups Inngest runs (default all), the
  // rest keep their timers in the web process while a rollout moves one group at a time
  // baseUrl: INNGEST_BASE_URL, a self-hosted Inngest server (e.g. http://inngest:8288); empty = Inngest Cloud
  inngest: { eventKey: string; signingKey: string; signingKeyFallback: string; groups: JobGroup[]; baseUrl: string } | null;
}

// JOBS_DRIVER, INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY, INNGEST_SIGNING_KEY_FALLBACK, INNGEST_GROUPS, INNGEST_BASE_URL
const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v);
const jobsSchema = z.object({
  JOBS_DRIVER: z.preprocess(blank, z.enum(["inline", "worker", "inngest"]).default("inline")),
  INNGEST_EVENT_KEY: z.preprocess(blank, z.string().max(500).optional()),
  INNGEST_SIGNING_KEY: z.preprocess(blank, z.string().max(500).optional()),
  INNGEST_SIGNING_KEY_FALLBACK: z.preprocess(blank, z.string().max(500).optional()),
  INNGEST_GROUPS: z.preprocess(blank, z.string().optional()),
  INNGEST_BASE_URL: z.preprocess(blank, z.url({ protocol: /^https?$/ }).max(500).optional()),
});
export function jobsFrom(e: NodeJS.ProcessEnv): Pick<Env, "jobsDriver" | "inngest"> {
  const r = jobsSchema.safeParse(e);
  if (!r.success) throw new Error(r.error.issues.some((i) => i.path[0] === "INNGEST_BASE_URL") ? `INNGEST_BASE_URL must be an http(s) address such as http://inngest:8288 (got "${e.INNGEST_BASE_URL}")` : `JOBS_DRIVER must be inline, worker or inngest (got "${e.JOBS_DRIVER}")`);
  const v = r.data;
  if (v.JOBS_DRIVER !== "inngest") return { jobsDriver: v.JOBS_DRIVER, inngest: null };
  if (!v.INNGEST_EVENT_KEY || !v.INNGEST_SIGNING_KEY) throw new Error("JOBS_DRIVER=inngest needs INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY (see .env.example)");
  const names = v.INNGEST_GROUPS ? v.INNGEST_GROUPS.split(",").map((g) => g.trim()).filter(Boolean) : [...JOB_GROUPS];
  const bad = names.filter((g) => !(JOB_GROUPS as readonly string[]).includes(g));
  if (bad.length || !names.length) throw new Error(`INNGEST_GROUPS lists groups from ${JOB_GROUPS.join(", ")} (got "${v.INNGEST_GROUPS}")`);
  return { jobsDriver: "inngest", inngest: { eventKey: v.INNGEST_EVENT_KEY, signingKey: v.INNGEST_SIGNING_KEY, signingKeyFallback: v.INNGEST_SIGNING_KEY_FALLBACK ?? "", groups: [...new Set(names)] as JobGroup[], baseUrl: (v.INNGEST_BASE_URL ?? "").replace(/\/+$/, "") } };
}
export interface DatabaseEnv { url: string; ssl: DbSslMode; sslCa: string; poolMax: number }

// a whole number in [min, max]; unset or empty gives the default, anything else stops startup with the variable's name
export function intVar(name: string, v: string | undefined, dflt: number, min: number, max: number): number {
  if (v === undefined || v.trim() === "") return dflt;
  const n = Number(v.trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max} (got "${v}")`);
  return n;
}

// webhookSecret (GITHUB_WEBHOOK_SECRET, v1.3.0): the app's webhook secret; optional, POST /api/github/webhook is
// off (404) without it
export interface GitHubEnv { appId: string; slug: string; privateKey: string; clientId: string; clientSecret: string; tokenKey: SealKey; webhookSecret: string | null }

// GITHUB_APP_PRIVATE_KEY: the app's PEM, with real newlines or "\n" escapes (one-line env vars); null unless it parses
export function githubFrom(e: NodeJS.ProcessEnv): GitHubEnv | null {
  const pem = (e.GITHUB_APP_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim(), tokenKey = keyring(keyFrom(e.ENCRYPTION_KEY), "github", keyFrom(e.GITHUB_TOKEN_KEY));
  if (!e.GITHUB_APP_ID || !/^\d+$/.test(e.GITHUB_APP_ID) || !e.GITHUB_APP_SLUG || !/^[a-z0-9-]{1,100}$/i.test(e.GITHUB_APP_SLUG) || !pem || !e.GITHUB_CLIENT_ID || !e.GITHUB_CLIENT_SECRET || !tokenKey) return null;
  try { crypto.createPrivateKey(pem); } catch { return null; }
  return { appId: e.GITHUB_APP_ID, slug: e.GITHUB_APP_SLUG, privateKey: pem, clientId: e.GITHUB_CLIENT_ID, clientSecret: e.GITHUB_CLIENT_SECRET, tokenKey, webhookSecret: (e.GITHUB_WEBHOOK_SECRET ?? "").trim() || null };
}

// 1.25.0: the VAPID key pair (npx web-push generate-vapid-keys): the public key is a P-256 point (65 bytes), the private
// key 32 bytes, both base64url; the subject is an https:// address or a mailto: link. null unless all three are valid.
export interface PushEnv { publicKey: string; privateKey: string; subject: string }
const b64urlBytes = (v: string) => (/^[A-Za-z0-9_-]+={0,2}$/.test(v) ? Buffer.from(v, "base64url").length : 0);
export function pushFrom(e: NodeJS.ProcessEnv): PushEnv | null {
  const publicKey = (e.VAPID_PUBLIC_KEY ?? "").trim(), privateKey = (e.VAPID_PRIVATE_KEY ?? "").trim(), subject = (e.VAPID_SUBJECT ?? "").trim();
  if (b64urlBytes(publicKey) !== 65 || b64urlBytes(privateKey) !== 32) return null;
  const okSubject = /^mailto:[^\s@]+@[^\s@]+$/.test(subject) || (() => { try { return new URL(subject).protocol === "https:"; } catch { return false; } })();
  return okSubject && subject.length <= 300 ? { publicKey, privateKey, subject } : null;
}

// ENCRYPTION_KEY, and the older SLACK_TOKEN_KEY, WEBHOOK_SECRET_KEY, GITHUB_TOKEN_KEY: 32 bytes as base64 or hex (openssl rand -base64 32)
export function keyFrom(v: string | undefined): Buffer | null {
  if (!v) return null;
  const b = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  return b.length === 32 ? b : null;
}

const flag = (v: string | undefined, dflt: boolean) => v === undefined || v === "" ? dflt : ["1", "true", "on", "yes"].includes(v.toLowerCase());
const num = (v: string | undefined, dflt: number) => { const n = Number(v); return Number.isFinite(n) && n >= 1 ? Math.floor(n) : dflt; };

const httpUrl = (v: string | undefined) => { try { const u = new URL((v ?? "").trim()); return u.protocol === "https:" || u.protocol === "http:" ? u.href : ""; } catch { return ""; } };

export function readEnv(e: NodeJS.ProcessEnv = process.env): Env {
  const appUrl = (e.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
  return {
    appUrl,
    sourceUrl: e.SOURCE_URL || "https://github.com/OGP-Labs/kumiban",
    sourceUrlSet: !!e.SOURCE_URL,
    contactEmail: /^[^\s@<>"'?&#]+@[^\s@<>"'?&#/]+\.[^\s@<>"'?&#/]+$/.test(e.CONTACT_EMAIL ?? "") ? (e.CONTACT_EMAIL as string) : "",
    production: e.NODE_ENV === "production",
    allowSignup: flag(e.ALLOW_SIGNUP, false),
    firstRunSetup: flag(e.FIRST_RUN_SETUP, true),
    billingEnabled: flag(e.BILLING_ENABLED, false),
    stripe: e.STRIPE_SECRET_KEY ? { secretKey: e.STRIPE_SECRET_KEY, webhookSecret: e.STRIPE_WEBHOOK_SECRET || "", automaticTax: flag(e.STRIPE_AUTOMATIC_TAX, true) } : null,
    billingExemptDomains: domainList(e.BILLING_EXEMPT_DOMAINS),
    maintenance: flag(e.MAINTENANCE, false),
    maintenanceUntil: (e.MAINTENANCE_UNTIL ?? "").trim().slice(0, 60),
    statusUrl: httpUrl(e.STATUS_URL),
    chatKeepDays: num(e.CHAT_KEEP_DAYS, 365),
    activityKeepDays: num(e.ACTIVITY_KEEP_DAYS, 730),
    emailFrom: e.EMAIL_FROM || "Kumiban <no-reply@localhost>",
    smtpUrl: e.SMTP_URL || "",
    pwnedCheck: flag(e.PWNED_CHECK, false),
    maxUploadMb: Math.max(1, Number(e.MAX_UPLOAD_MB) || 250),
    storage: {
      driver: (e.STORAGE || (e.S3_BUCKET ? "s3" : "local")) === "s3" ? "s3" : "local",
      dir: path.join(e.DATA_DIR || "data", "files"),
      s3: { endpoint: e.S3_ENDPOINT || "", publicEndpoint: e.S3_PUBLIC_ENDPOINT || "", bucket: e.S3_BUCKET || "", region: e.S3_REGION || "us-east-1", accessKeyId: e.S3_ACCESS_KEY_ID || "", secretAccessKey: e.S3_SECRET_ACCESS_KEY || "", forcePathStyle: flag(e.S3_FORCE_PATH_STYLE, true) },
    },
    trelloApiKey: e.TRELLO_API_KEY || "",
    encryptionKey: keyFrom(e.ENCRYPTION_KEY),
    logRequests: flag(e.LOG_REQUESTS, true),
    sentryDsn: e.SENTRY_DSN || "",
    proxyHops: num(e.PROXY_HOPS, 1),
    clientIpHeader: /^[A-Za-z0-9-]{1,64}$/.test((e.TRUSTED_CLIENT_IP_HEADER ?? "").trim()) ? (e.TRUSTED_CLIENT_IP_HEADER as string).trim().toLowerCase() : "",
    cfAnalyticsToken: /^[A-Za-z0-9_-]{1,128}$/.test((e.CLOUDFLARE_ANALYTICS_TOKEN ?? "").trim()) ? (e.CLOUDFLARE_ANALYTICS_TOKEN as string).trim() : "",
    turnstileSiteKey: /^[A-Za-z0-9_-]{1,128}$/.test((e.TURNSTILE_SITE_KEY ?? "").trim()) ? (e.TURNSTILE_SITE_KEY as string).trim() : "",
    turnstileSecretKey: (e.TURNSTILE_SECRET_KEY ?? "").trim(),
    webhookKey: keyring(keyFrom(e.ENCRYPTION_KEY), "webhooks", keyFrom(e.WEBHOOK_SECRET_KEY)),
    webhooksAllowPrivate: flag(e.WEBHOOKS_ALLOW_PRIVATE, false),
    rate: { apiPerIp: num(e.RATE_LIMIT_API_PER_MIN, 1200), agent: num(e.RATE_LIMIT_AGENT_PER_MIN, 120), agentPerIp: num(e.RATE_LIMIT_AGENT_IP_PER_MIN, 600) },
    slack: e.SLACK_CLIENT_ID && e.SLACK_CLIENT_SECRET && e.SLACK_SIGNING_SECRET && keyring(keyFrom(e.ENCRYPTION_KEY), "slack", keyFrom(e.SLACK_TOKEN_KEY))
      ? { clientId: e.SLACK_CLIENT_ID, clientSecret: e.SLACK_CLIENT_SECRET, signingSecret: e.SLACK_SIGNING_SECRET, tokenKey: keyring(keyFrom(e.ENCRYPTION_KEY), "slack", keyFrom(e.SLACK_TOKEN_KEY)) as SealKey } : null,
    github: githubFrom(e),
    push: pushFrom(e),
    google: e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET } : null,
    database: { url: (e.DATABASE_URL ?? "").trim(), ssl: parseDbSsl(e.DB_SSL), sslCa: e.DB_SSL_CA ?? "", poolMax: intVar("DB_POOL_MAX", e.DB_POOL_MAX, 10, 1, 1000) },
    port: intVar("PORT", e.PORT, 3000, 1, 65535),
    emailTemplatesDir: (e.EMAIL_TEMPLATES_DIR ?? "").trim(),
    partial: { github: !!e.GITHUB_APP_ID, slack: !!e.SLACK_CLIENT_ID, push: !!(e.VAPID_PUBLIC_KEY || e.VAPID_PRIVATE_KEY || e.VAPID_SUBJECT) },
    ...jobsFrom(e),
  };
}

// 1.18.0: the "Request an invite" form (src/server/routes/invite-requests.ts) is on only on an invite-only server with
// both Turnstile keys; requests are read in the invite_requests table (no email is sent)
// "a.example, B.example " → ["a.example", "b.example"]; a leading "@" is dropped, anything that isn't a domain is ignored
export function domainList(v: string | undefined): string[] {
  return [...new Set((v ?? "").split(",").map((x) => x.trim().toLowerCase().replace(/^@/, "")).filter((x) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(x)))];
}

export const inviteRequestsOn = (env: Pick<Env, "allowSignup" | "turnstileSiteKey" | "turnstileSecretKey">) =>
  !env.allowSignup && !!env.turnstileSiteKey && !!env.turnstileSecretKey;
