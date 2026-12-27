// SPDX-License-Identifier: FSL-1.1-MIT
// The Kumiban v1 server: one Hono app, dependencies passed in (tests use an in-memory database and mailer).
import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv, Deps } from "./http.ts";
import { ApiError, ip, readCookie } from "./http.ts";
import { log, logPath, noReporter, observe, safeError } from "./observe.ts";
import { readSession } from "./auth/session.ts";
import { auth } from "./routes/auth.ts";
import { invites, ws } from "./routes/workspaces.ts";
import { google } from "./routes/google.ts";
import { account } from "./routes/account.ts";
import { exportPages, exportRoutes } from "./routes/exports.ts";
import { boardRoutes } from "./routes/boards.ts";
import { boardMoveRoutes } from "./routes/board-move.ts";
import { searchRoutes } from "./routes/search.ts";
import { cardRoutes, fileRoutes } from "./routes/cards.ts";
import { agentRoutes } from "./routes/agents.ts";
import { usageRoutes } from "./routes/usage.ts";
import { decisionRoutes } from "./routes/decisions.ts";
import { mcpRoutes } from "./agents/mcp.ts";
import { connectApi, oauthRoutes } from "./agents/oauth.ts";
import { restRoutes } from "./agents/rest.ts";
import { web } from "./web.ts";
import { csp } from "./csp.ts";
import { Hub, announce, eventRoutes } from "./realtime.ts";
import { chatRoutes } from "./routes/chat.ts";
import { proposalRoutes } from "./routes/proposals.ts";
import { memoryRoutes } from "./routes/memory.ts";
import { notificationRoutes, notifyPages } from "./routes/notifications.ts";
import { importRoutes } from "./routes/imports.ts";
import { auditRoutes } from "./routes/audit.ts";
import { webhookRoutes } from "./routes/webhooks.ts";
import { linkRoutes } from "./routes/links.ts";
import { githubRoutes } from "./routes/github.ts";
import { slackRoutes } from "./routes/slack.ts";
import { githubWebhook } from "./github-webhook.ts";
import { billingRoutes, stripeWebhook } from "./routes/billing.ts";
import { slackInboundRoutes } from "./routes/slack-inbound.ts";
import { shortRoutes } from "./routes/short.ts";
import { inviteRequestRoutes } from "./routes/invite-requests.ts";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();
  const origin = new URL(deps.env.appUrl).origin;
  // the hub also holds this process's long-poll waiters, which the agent tools reach through deps.hub
  if (!deps.hub) deps = { ...deps, hub: new Hub() };
  const hub = deps.hub!;

  const reporter = deps.reporter ?? noReporter;
  app.use("*", async (c, next) => { c.set("deps", deps); await next(); });
  app.use("*", observe({ db: deps.db, logRequests: deps.env.logRequests, now: deps.now }));
  app.get("/health", (c) => c.json({ ok: true }));
  app.use(secureHeaders({ crossOriginEmbedderPolicy: false }));
  app.use(csp(deps.env.storage)); // HTML pages only; file downloads keep their sandboxed policy

  // agents authenticate with a Bearer token, never a cookie: no CSRF check or session on these
  const rest = restRoutes(deps);
  // "Down for maintenance" covers agents on both REST addresses (SPEC "System pages"; MCP checks it in mcp.ts)
  const agentMaintenance: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (deps.env.maintenance) { c.header("retry-after", "600"); return c.json({ error: { code: "maintenance", message: "Kumiban is down for maintenance. Try again shortly." } }, 503); }
    await next();
  };
  app.use("/api/v1/*", agentMaintenance);
  app.use("/v1/*", agentMaintenance);
  app.route("/api/v1", rest);
  app.route("/v1", rest);
  // GitHub's pull request events: signed, no session or CSRF origin (v1.3.0; src/server/github-webhook.ts)
  app.route("/api/github", githubWebhook(deps));
  // 1.19.0: Stripe's billing events: signed (STRIPE_WEBHOOK_SECRET), no session or CSRF origin (src/server/routes/billing.ts)
  app.route("/api/stripe", stripeWebhook(deps));
  // Slack button clicks and DM events: signed, no session or CSRF origin (1.12.0; src/server/routes/slack-inbound.ts)
  app.route("/api/slack", slackInboundRoutes(deps));
  // JOBS_DRIVER=inngest (src/server/inngest.ts): Inngest syncs and runs functions here; the SDK checks each call's
  // signature with INNGEST_SIGNING_KEY. No session or CSRF origin. Absent (404) with the other drivers.
  if (deps.inngest) { const h = deps.inngest; app.on(["GET", "PUT", "POST"], "/api/inngest", (c) => h(c)); }

  app.use("/api/*", async (c, next) => {
    c.set("deps", deps);
    c.set("user", null);
    c.set("sessionId", null);
    // "Down for maintenance": 503 with Retry-After for the API (SPEC "System pages")
    // the app's maintenance page reads until and statusUrl; both empty unless set
    if (deps.env.maintenance) { c.header("retry-after", "600"); return c.json({ error: { code: "maintenance", message: "Kumiban is down for maintenance. Nothing is lost; try again shortly.", until: deps.env.maintenanceUntil, statusUrl: deps.env.statusUrl } }, 503); }
    // every API call counts against its IP; the stricter per-route limits come on top
    if (!(await deps.limiter.take(`api:${ip(c)}`, deps.env.rate.apiPerIp, 60e3))) { c.header("retry-after", "60"); return c.json({ error: { code: "rate_limited", message: "Too many requests. Wait a minute and try again." } }, 429); }
    // CSRF: a state-changing request must come from the app's own origin (cookies are also SameSite=Lax)
    if (!SAFE.has(c.req.method)) {
      const o = c.req.header("origin"), site = c.req.header("sec-fetch-site");
      if (o ? o !== origin : site !== "same-origin") return c.json({ error: { code: "bad_origin", message: "This request didn't come from Kumiban." } }, 403);
    }
    const s = await readSession(deps.db, readCookie(c), deps.now());
    if (s) { c.set("user", s.user); c.set("sessionId", s.sessionId); }
    c.header("cache-control", "no-store");
    await next();
  });
  app.use("/api/*", announce);

  app.route("/api", auth);
  app.route("/api", ws);
  app.route("/api", invites);
  app.route("/api", inviteRequestRoutes); // 1.18.0: "Request an invite" (404 unless on)
  app.route("/api", google);
  app.route("/api", account);
  app.route("/api", exportRoutes);
  app.route("/api", boardRoutes);
  app.route("/api", billingRoutes); // 1.19.0: Settings › Billing (404 while billing is off)
  app.route("/api", shortRoutes);
  app.route("/api", boardMoveRoutes);
  app.route("/api", searchRoutes);
  app.route("/api", cardRoutes);
  app.route("/api", fileRoutes);
  app.route("/api", agentRoutes);
  app.route("/api", usageRoutes); // 1.24.0: agent usage and cost (hosted Pro)
  app.route("/api", decisionRoutes);
  app.route("/api", connectApi);
  app.route("/api", chatRoutes);
  app.route("/api", proposalRoutes);
  app.route("/api", memoryRoutes);
  app.route("/api", notificationRoutes);
  app.route("/api", importRoutes);
  app.route("/api", auditRoutes);
  app.route("/api", webhookRoutes);
  app.route("/api", linkRoutes);
  app.route("/api", githubRoutes);
  app.route("/api", slackRoutes);
  app.route("/api", eventRoutes(hub));
  app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "Not found." } }, 404));
  app.route("/", mcpRoutes(deps));
  app.route("/", oauthRoutes(deps));
  app.route("/", notifyPages(deps));
  app.route("/", exportPages);
  app.route("/", web(deps));

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json({ error: { code: err.code, message: err.message, ...(err.field ? { field: err.field } : {}), ...(err.extra || {}) } }, err.status);
    const id = c.get("requestId") ?? crypto.randomUUID();
    log("error", "unhandled error", { requestId: id, method: c.req.method, path: logPath(c.req.path), error: safeError(err, { stack: true }) });
    reporter.report(err, { requestId: id, route: logPath(c.req.path), method: c.req.method });
    return c.json({ error: { code: "server_error", message: "Something went wrong.", requestId: id } }, 500);
  });
  return app;
}
