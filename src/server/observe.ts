// SPDX-License-Identifier: FSL-1.1-MIT
// Observability: a request id on every request (X-Request-Id, kept when a proxy sends a sane one), one JSON
// log line per request (with its query and row counts), per-agent request metrics in Postgres, and opt-in error tracking. Nothing leaves the server
// unless SENTRY_DSN is set: no telemetry by default.
import crypto from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { sql } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { agentRequestStats } from "./db/schema.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";
import { type Meter, metered, newMeter } from "./db/meter.ts";

// paths go to the log without their query, and long opaque segments (invite and sign-in tokens) are masked
export const logPath = (p: string) => p.split("/").map((s) => s.length >= 24 && !UUID.test(s) ? ":token" : s).join("/").slice(0, 200);

// Errors as they may be logged or reported: customer content never goes with them. A failed query's message carries its
// parameters (drizzle: "Failed query: <sql>\nparams: <values>"); the SQL stays, the values go. Postgres messages that
// echo an input value lose the value, email addresses keep only their domain, and the chain of causes is walked the
// same way. Fields such as a driver error's "detail" (which quotes row values) are never read.
const MAX_CAUSES = 5;
export function safeMessage(msg: string): string {
  return msg
    .replace(/\nparams: [\s\S]*$/, "\nparams: [redacted]")
    .replace(/(invalid input (?:syntax|value) for (?:type |enum )?[\w ]+): [\s\S]*$/i, "$1: [redacted]")
    .replace(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g, "…@$1")
    .slice(0, 2000);
}
const framesOf = (e: Error) => (e.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 30);
export function safeError(err: unknown, o: { stack?: boolean } = {}): string {
  const out: string[] = [];
  let e: unknown = err;
  for (let i = 0; i <= MAX_CAUSES && e !== undefined && e !== null; i++) {
    if (e instanceof Error) {
      const c = (e as { code?: unknown }).code, code = typeof c === "string" ? ` [${c.slice(0, 20)}]` : "";
      out.push(`${i ? "caused by: " : ""}${e.name}${code}: ${safeMessage(e.message)}`);
      if (o.stack) out.push(...framesOf(e));
      e = (e as { cause?: unknown }).cause;
    } else { out.push(`${i ? "caused by: " : ""}${safeMessage(typeof e === "string" ? e : "non-error value")}`); break; }
  }
  return out.join("\n");
}

export function log(level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields });
  if (level === "error") console.error(line); else console.log(line);
}

type Obs = { db: DB; logRequests: boolean; now: () => Date };
// c.var.requestId for handlers; agent routes set c.var.agent so the request counts toward that agent's metrics
export function observe(o: Obs): MiddlewareHandler {
  return async (c, next) => {
    const inId = c.req.header("x-request-id");
    const id = inId && /^[A-Za-z0-9._-]{8,64}$/.test(inId) ? inId : crypto.randomUUID();
    c.set("requestId" as never, id as never);
    const t0 = performance.now(), m = newMeter();
    await metered(m, next);
    c.header("x-request-id", id);
    const ms = Math.round(performance.now() - t0), status = c.res.status;
    const agent = c.get("agent" as never) as { id: string; workspaceId: string } | undefined;
    const user = c.get("user" as never) as { id: string } | null | undefined;
    if (agent) await recordAgentRequest(o.db, agent, o.now(), ms, status).catch((e) => log("error", "agent metrics write failed", { requestId: id, error: safeError(e) }));
    if (o.logRequests && c.req.path !== "/health") log(status >= 500 ? "error" : "info", "request", { requestId: id, method: c.req.method, path: logPath(c.req.path), status, ms, ...(user ? { userId: user.id } : {}), ...(agent ? { agentId: agent.id } : {}), ...meterFields(m) });
  };
}

// the request's database use on its log line: queries run, rows returned, and for an MCP request the tools it called
export const meterFields = (m: Meter) => ({ queries: m.queries, rows: m.rows, ...(m.tool ? { tool: m.tool } : {}) });

export async function recordAgentRequest(db: DB, a: { id: string; workspaceId: string }, now: Date, ms: number, status: number) {
  const err = status >= 500 ? 1 : 0, rl = status === 429 ? 1 : 0;
  await db.insert(agentRequestStats).values({ agentId: a.id, workspaceId: a.workspaceId, day: now.toISOString().slice(0, 10), requests: 1, errors: err, rateLimited: rl, totalMs: ms })
    .onConflictDoUpdate({ target: [agentRequestStats.agentId, agentRequestStats.day], set: {
      requests: sql`${agentRequestStats.requests} + 1`, errors: sql`${agentRequestStats.errors} + ${err}`,
      rateLimited: sql`${agentRequestStats.rateLimited} + ${rl}`, totalMs: sql`${agentRequestStats.totalMs} + ${ms}`,
    } });
}

/* ---------- error tracking: opt-in, a Sentry-compatible DSN (Sentry, GlitchTip, ...) ---------- */
export interface ErrorReporter { report(err: unknown, ctx?: Record<string, unknown>): void }
export const noReporter: ErrorReporter = { report() {} };

// SENTRY_DSN = https://<key>@<host>/<project>. Sends one envelope per error; failures to send are logged, never thrown.
export function dsnReporter(dsn: string, fetchImpl: typeof fetch = fetch, environment = "production"): ErrorReporter {
  const u = new URL(dsn), project = u.pathname.replace(/^\/+|\/+$/g, ""), key = decodeURIComponent(u.username);
  if (!key || !project) throw new Error("SENTRY_DSN should look like https://<key>@<host>/<project>");
  const endpoint = `${u.protocol}//${u.host}/api/${project}/envelope/`;
  return {
    report(err, ctx = {}) {
      const e = err instanceof Error ? err : new Error(safeMessage(typeof err === "string" ? err : "non-error value"));
      const eventId = crypto.randomUUID().replace(/-/g, "");
      const event = { event_id: eventId, timestamp: Date.now() / 1000, platform: "node", level: "error", environment, server_name: "kumiban",
        // the message without query parameters or other content (safeMessage), and only the "at …" lines of the stack: a
        // multi-line message would otherwise leak into the frames
        exception: { values: [{ type: e.name, value: safeMessage(e.message).slice(0, 1000), stacktrace: { frames: framesOf(e).reverse().map((l) => ({ function: l.trim().slice(0, 300) })) } }] },
        tags: Object.fromEntries(Object.entries(ctx).filter(([, v]) => typeof v === "string").map(([k, v]) => [k, String(v).slice(0, 200)])) };
      const body = `${JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}\n`;
      fetchImpl(endpoint, { method: "POST", body, headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${key}, sentry_client=kumiban/1.0` }, signal: AbortSignal.timeout(10_000) }) // fetch has no default timeout
        .catch((x) => log("warn", "error report not sent", { error: safeError(x) }));
    },
  };
}

export const requestIdOf = (c: Context) => (c.get("requestId" as never) as string | undefined) ?? crypto.randomUUID();
