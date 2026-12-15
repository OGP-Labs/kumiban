// SPDX-License-Identifier: FSL-1.1-MIT
// Agent sign-in by address (SPEC §6.1, "Connecting agents by address"): MCP OAuth 2.1 with RFC 8414 server metadata,
// RFC 9728 protected-resource metadata, RFC 7591 dynamic registration (public clients) and PKCE S256.
// GET /authorize checks the request, keeps it 10 minutes and sends the browser to the app's consent page
// (/authorize?req=…), which reads and answers it through /api/connect/<req>.
import { mailAgentConnected } from "./mail.ts";
import { emit } from "../live.ts";
import crypto from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import type { AppEnv, C, Deps } from "../http.ts";
import { audit, body, fail, initialsOf, ip, limit, requireUser } from "../http.ts";
import { agentTokens, agents, auditLog, oauthClients, oauthGrants, oauthTokens, workspaceMembers, workspaces } from "../db/schema.ts";
import { can } from "../access.ts";
import { visibleBoards } from "../routes/boards.ts";
import { sha256 } from "./core.ts";

export const REQ_MS = 10 * 60e3, CODE_MS = 5 * 60e3, ACCESS_MS = 3600e3, REFRESH_MS = 90 * 24 * 3600e3;
// a refresh token used again this soon after its first use is another session of the same sign-in, not a stolen copy
export const REUSE_GRACE_MS = 60e3;
const rand = (n: number) => crypto.randomBytes(n).toString("base64url");
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

export function okRedirect(u: string) {
  let x: URL;
  try { x = new URL(u); } catch { return false; }
  if (x.hash) return false;
  if (x.protocol === "http:") return LOOPBACK.includes(x.hostname);
  if (x.protocol === "https:") return true;
  return /^[a-z][a-z0-9+.-]*:$/.test(x.protocol) && !["javascript:", "data:", "file:", "blob:", "vbscript:"].includes(x.protocol);
}
// loopback addresses match whatever the port (RFC 8252 §7.3); everything else matches exactly
function sameRedirect(registered: string, given: string) {
  if (registered === given) return true;
  try {
    const a = new URL(registered), b = new URL(given);
    return a.protocol === "http:" && LOOPBACK.includes(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch { return false; }
}

// the client's registered name -> one of the wizard's clients (key, label)
export const CLIENTS: [string, string][] = [["claude_code", "Claude Code"], ["cursor", "Cursor"], ["codex", "Codex"], ["vscode", "VS Code"], ["windsurf", "Windsurf"], ["gemini", "Gemini CLI"], ["claude", "Claude"], ["chatgpt", "ChatGPT"], ["mcp_other", "MCP client"]];
export const clientLabel = (k: string) => CLIENTS.find((c) => c[0] === k)?.[1] ?? (k === "rest" ? "REST" : "MCP client");
export function clientKey(name: string) {
  const n = name.toLowerCase();
  if (n.includes("claude code") || n.includes("claude-code")) return "claude_code";
  if (n.includes("visual studio code") || n.includes("vs code") || n.includes("vscode")) return "vscode";
  if (n.includes("gemini")) return "gemini";
  if (n.includes("chatgpt") || n.includes("openai")) return "chatgpt";
  for (const k of ["cursor", "codex", "windsurf", "claude"]) if (n.includes(k)) return k;
  return "mcp_other";
}

// a workspace's address slug among the person's own workspaces: the name's first word, or the whole name if two share it
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function slugs(ws: { id: string; name: string }[]) {
  const first = (n: string) => slugify(n.trim().split(/\s+/)[0] ?? "") || "workspace";
  const count = (f: (n: string) => string) => ws.reduce((m, w) => m.set(f(w.name), (m.get(f(w.name)) ?? 0) + 1), new Map<string, number>());
  const n1 = count(first), full = (n: string) => ((n1.get(first(n)) ?? 0) > 1 ? slugify(n) || "workspace" : first(n)), n2 = count(full);
  return new Map(ws.map((w) => [w.id, (n2.get(full(w.name)) ?? 0) > 1 ? `${full(w.name)}-${w.id.slice(0, 6)}` : full(w.name)]));
}

async function grant(d: Deps, kind: "request" | "code", secret: string) {
  const [g] = await d.db.select().from(oauthGrants).where(and(eq(oauthGrants.id, sha256(secret)), eq(oauthGrants.kind, kind), gt(oauthGrants.expiresAt, d.now())));
  return g ?? null;
}
// SPEC §6.1, §11d item 16: access tokens last 1 hour; a refresh token works once and is swapped for a new pair. Every
// token from one sign-in shares a family. A used refresh token is kept (used_at) until it expires, so presenting it
// again is recognised as reuse: someone else has a copy, and the whole sign-in is revoked.
async function issue(d: Deps, a: { id: string; workspaceId: string }, clientId: string, family: string = crypto.randomUUID()) {
  const now = d.now(), access = "kba_" + rand(32), refresh = "kbr_" + rand(32);
  await d.db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, now));
  await d.db.insert(oauthTokens).values([
    { id: sha256(access), kind: "access", workspaceId: a.workspaceId, agentId: a.id, clientId, family, expiresAt: new Date(now.getTime() + ACCESS_MS), createdAt: now },
    { id: sha256(refresh), kind: "refresh", workspaceId: a.workspaceId, agentId: a.id, clientId, family, expiresAt: new Date(now.getTime() + REFRESH_MS), createdAt: now },
  ]);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: "kumiban" };
}
// reuse detected: every access and refresh token of that sign-in goes, and the audit log says so (no email: the agent
// just signs in again)
async function revokeFamily(d: Deps, t: { id: string; family: string | null; workspaceId: string; agentId: string }) {
  const fam = t.family ?? t.id;
  await d.db.delete(oauthTokens).where(and(eq(oauthTokens.agentId, t.agentId), eq(oauthTokens.workspaceId, t.workspaceId), or(eq(oauthTokens.family, fam), eq(oauthTokens.id, t.id))));
  await d.db.insert(auditLog).values({ workspaceId: t.workspaceId, actorType: "system", actorId: null, action: "agent.signin_revoked", target: t.agentId, ip: null, createdAt: d.now() });
}

const cors = (c: Context) => { c.header("access-control-allow-origin", "*"); c.header("access-control-allow-headers", "authorization, content-type, mcp-protocol-version"); c.header("access-control-allow-methods", "GET, POST, OPTIONS"); };
async function form(c: Context): Promise<Record<string, string>> {
  const raw = await c.req.text().catch(() => "");
  if (raw.length > 64e3) return {};
  if (/json/.test(c.req.header("content-type") ?? "")) { try { const j = JSON.parse(raw || "{}"); return j && typeof j === "object" ? j : {}; } catch { return {}; } }
  return Object.fromEntries(new URLSearchParams(raw));
}
const oerr = (c: Context, status: 400 | 401, error: string, description: string) => c.json({ error, error_description: description }, status);

// the public OAuth endpoints (no cookie session)
export function oauthRoutes(d: Deps) {
  const app = new Hono();
  const base = d.env.appUrl;
  app.use("*", async (c, next) => { cors(c); if (c.req.method === "OPTIONS") return c.body(null, 204); await next(); });

  app.get("/.well-known/oauth-protected-resource/mcp/:slug?", (c) => {
    const slug = (c.req.param("slug") ?? "").toLowerCase().replace(/[^a-z0-9_-]/g, "");
    return c.json({ resource: `${base}/mcp${slug ? "/" + slug : ""}`, authorization_servers: [base], scopes_supported: ["kumiban"], bearer_methods_supported: ["header"], resource_name: "Kumiban" });
  });
  app.get("/.well-known/oauth-protected-resource", (c) => c.json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["kumiban"], bearer_methods_supported: ["header"], resource_name: "Kumiban" }));
  const meta = (c: Context) => c.json({
    issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, revocation_endpoint: `${base}/revoke`,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["kumiban"],
  });
  app.get("/.well-known/oauth-authorization-server", meta);
  app.get("/.well-known/oauth-authorization-server/*", meta);
  app.get("/.well-known/openid-configuration", meta);

  app.post("/register", async (c) => {
    if (!(await d.limiter.take(`oauth-register:${ip(c)}`, 30, 3600e3))) return c.json({ error: "slow_down", error_description: "Too many registrations." }, 429);
    const b = await form(c) as { redirect_uris?: unknown; client_name?: unknown };
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 10 || !uris.every((u) => u.length <= 2000 && okRedirect(u))) return oerr(c, 400, "invalid_redirect_uri", "redirect_uris must be loopback http, https or an app scheme");
    const id = "kbc_" + rand(16), name = String(b.client_name ?? "MCP client").trim().slice(0, 100) || "MCP client", now = d.now();
    await d.db.insert(oauthClients).values({ id, name, redirectUris: uris, createdAt: now });
    return c.json({ client_id: id, client_name: name, redirect_uris: uris, client_id_issued_at: Math.floor(now.getTime() / 1000), token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
  });

  // errors before the return address is known to be the client's are shown, never redirected (RFC 6749 §4.1.2.1)
  app.get("/authorize", async (c, next) => {
    const p = c.req.query();
    if (!p.client_id) return next(); // /authorize?req=… is the app's consent page
    const show = (msg: string) => c.html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Can't connect</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px"><h1 style="font-size:22px">Can't connect</h1><p>${msg}</p>`, 400);
    const [cl] = await d.db.select().from(oauthClients).where(eq(oauthClients.id, p.client_id.slice(0, 100)));
    if (!cl) return show("This app isn't registered with Kumiban. Start again from your agent.");
    const redirect = p.redirect_uri ?? (cl.redirectUris.length === 1 ? cl.redirectUris[0]! : "");
    if (!cl.redirectUris.some((r) => sameRedirect(r, redirect))) return show("This app's return address doesn't match. Start again from your agent.");
    const back = (error: string, desc?: string) => { const u = new URL(redirect); u.searchParams.set("error", error); if (desc) u.searchParams.set("error_description", desc); if (p.state) u.searchParams.set("state", p.state); return c.redirect(u.toString(), 302); };
    if (p.response_type !== "code") return back("unsupported_response_type");
    if (!p.code_challenge || p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(p.code_challenge)) return back("invalid_request", "PKCE with S256 is required");
    let slug = "";
    if (p.resource) {
      let path = "x";
      try { path = new URL(p.resource).pathname; } catch { /* checked below */ }
      const m = /^\/mcp(?:\/([A-Za-z0-9_-]{1,60}))?\/?$/.exec(path);
      if (!m) return back("invalid_target", "resource must be a Kumiban /mcp address");
      slug = (m[1] ?? "").toLowerCase();
    }
    const req = rand(18), now = d.now();
    await d.db.delete(oauthGrants).where(lt(oauthGrants.expiresAt, now));
    await d.db.insert(oauthGrants).values({ id: sha256(req), kind: "request", clientId: cl.id, data: { redirect, state: p.state ?? null, challenge: p.code_challenge, slug }, expiresAt: new Date(now.getTime() + REQ_MS), createdAt: now });
    return c.redirect(`/authorize?req=${encodeURIComponent(req)}`, 302);
  });

  app.post("/token", async (c) => {
    c.header("cache-control", "no-store");
    const b = await form(c);
    if (b.grant_type === "authorization_code") {
      const g = await grant(d, "code", String(b.code ?? ""));
      if (!g) return oerr(c, 400, "invalid_grant", "code expired or already used");
      await d.db.delete(oauthGrants).where(eq(oauthGrants.id, g.id)); // single use
      const x = g.data as { agentId: string; workspaceId: string; redirect: string; challenge: string };
      if (b.client_id && b.client_id !== g.clientId) return oerr(c, 400, "invalid_grant", "code was issued to another client");
      if (b.redirect_uri && !sameRedirect(x.redirect, String(b.redirect_uri))) return oerr(c, 400, "invalid_grant", "redirect_uri does not match");
      const v = crypto.createHash("sha256").update(String(b.code_verifier ?? "")).digest("base64url");
      if (!b.code_verifier || v !== x.challenge) return oerr(c, 400, "invalid_grant", "code_verifier does not match");
      const [a] = await d.db.select().from(agents).where(and(eq(agents.id, x.agentId), eq(agents.workspaceId, x.workspaceId), isNull(agents.removedAt)));
      if (!a) return oerr(c, 400, "invalid_grant", "the agent was removed");
      return c.json(await issue(d, a, g.clientId));
    }
    if (b.grant_type === "refresh_token") {
      const id = sha256(String(b.refresh_token ?? "")), now = d.now();
      const [t] = await d.db.select().from(oauthTokens).where(and(eq(oauthTokens.id, id), eq(oauthTokens.kind, "refresh"), gt(oauthTokens.expiresAt, now)));
      if (!t) return oerr(c, 400, "invalid_grant", "refresh token expired or revoked; sign in again");
      if (b.client_id && b.client_id !== t.clientId) return oerr(c, 400, "invalid_grant", "refresh token belongs to another client");
      // rotate: claim it in one statement, so two requests with the same token can't both get a new pair
      const [claimed] = await d.db.update(oauthTokens).set({ usedAt: now }).where(and(eq(oauthTokens.id, id), isNull(oauthTokens.usedAt))).returning({ id: oauthTokens.id });
      if (!claimed) {
        // 1.3.0: sessions of one agent on one machine share a sign-in, so two of them can refresh with the same token
        // at almost the same moment. Within REUSE_GRACE_MS of its first use, and while no later token of the sign-in
        // has been used, a second refresh gets its own pair. Later reuse is still treated as a stolen copy.
        // used_at is read again: the row read above may predate a claim that happened at the same moment. One grace
        // pair per token (grace_used_at, claimed in one statement); any further reuse is a stolen copy.
        const [cur] = await d.db.select({ usedAt: oauthTokens.usedAt }).from(oauthTokens).where(eq(oauthTokens.id, id));
        const usedAt = cur?.usedAt ?? null;
        if (usedAt && now.getTime() - usedAt.getTime() <= REUSE_GRACE_MS) {
          const fam = t.family ?? t.id;
          const [later] = await d.db.select({ id: oauthTokens.id }).from(oauthTokens).where(and(eq(oauthTokens.agentId, t.agentId), eq(oauthTokens.kind, "refresh"), eq(oauthTokens.family, fam), gt(oauthTokens.usedAt, usedAt))).limit(1);
          const grace = later ? [] : await d.db.update(oauthTokens).set({ graceUsedAt: now }).where(and(eq(oauthTokens.id, id), isNull(oauthTokens.graceUsedAt))).returning({ id: oauthTokens.id });
          if (grace.length) return c.json(await issue(d, { id: t.agentId, workspaceId: t.workspaceId }, t.clientId, fam));
        }
        await revokeFamily(d, t);
        return oerr(c, 400, "invalid_grant", "refresh token was already used, so this sign-in was revoked; sign in again");
      }
      return c.json(await issue(d, { id: t.agentId, workspaceId: t.workspaceId }, t.clientId, t.family ?? t.id));
    }
    return oerr(c, 400, "unsupported_grant_type", "use authorization_code or refresh_token");
  });

  app.post("/revoke", async (c) => {
    const b = await form(c);
    await d.db.delete(oauthTokens).where(eq(oauthTokens.id, sha256(String(b.token ?? ""))));
    return c.body(null, 200);
  });
  return app;
}

/* ---------- the consent page's API (signed in, under /api) ---------- */
const DEFAULT_PERMS = { create: true, move: true, edit: true, post: true, archive: false, lists: true };
async function connectInfo(c: C, reqId: string) {
  const d = c.get("deps"), u = requireUser(c);
  const g = await grant(d, "request", reqId);
  if (!g) return fail(404, "expired", "This sign-in link has expired. Start again from your agent.");
  const [cl] = await d.db.select().from(oauthClients).where(eq(oauthClients.id, g.clientId));
  const x = g.data as { redirect: string; state: string | null; challenge: string; slug: string };
  const mine = await d.db.select({ id: workspaces.id, name: workspaces.name, color: workspaces.color, role: workspaceMembers.role }).from(workspaceMembers).innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId)).where(eq(workspaceMembers.userId, u.id));
  const sl = slugs(mine), client = clientKey(cl?.name ?? ""), label = clientLabel(client);
  const first = u.name.trim().split(/\s+/)[0] || "you";
  const all = await Promise.all(mine.map(async (w) => {
    const bs = await visibleBoards(d.db, w.id, { userId: u.id, role: w.role });
    const own = (await d.db.select().from(agents).where(and(eq(agents.workspaceId, w.id), eq(agents.ownerId, u.id), eq(agents.client, client), isNull(agents.removedAt))));
    const ex = own.find((a) => a.auth === "oauth") ?? own[0] ?? null;
    return { id: w.id, name: w.name, color: w.color, role: w.role, slug: sl.get(w.id)!, can_connect: can(w.role, "connectAgents"),
      suggested: { name: `${label} · ${first}`, board_id: null, perms: DEFAULT_PERMS },
      existing_agent: ex && { id: ex.id, name: ex.name, board_ids: ex.boardScope ?? [], perms: { create: ex.permCreate, move: ex.permMove, edit: ex.permEdit, post: ex.permPost, archive: ex.permArchive, lists: ex.permLists } },
      boards: bs.map((b) => ({ id: b.id, prefix: b.prefix, name: b.name, color: b.color })) };
  }));
  const pre = all.find((w) => w.slug === x.slug && w.can_connect);
  const connectable = all.filter((w) => w.can_connect);
  return { g, x, client, label, all, picked: pre?.id ?? (connectable.length === 1 ? connectable[0]!.id : null), me: { id: u.id, name: u.name }, clientName: cl?.name ?? "" };
}

export const connectApi = new Hono<AppEnv>()
  // signed out, the consent page shows "Sign in to connect <client>": only the client's name, for a live request
  .get("/connect/:req/client", async (c) => {
    const d = c.get("deps");
    await limit(c, `connect-peek:${ip(c)}`, 60, 600e3);
    const g = await grant(d, "request", c.req.param("req"));
    if (!g) return fail(404, "expired", "This sign-in link has expired. Start again from your agent.");
    const [cl] = await d.db.select({ name: oauthClients.name }).from(oauthClients).where(eq(oauthClients.id, g.clientId));
    return c.json({ client: clientLabel(clientKey(cl?.name ?? "")) });
  })
  .get("/connect/:req", async (c) => {
    const r = await connectInfo(c, c.req.param("req"));
    return c.json({ client: r.label, client_key: r.client, client_name: r.clientName, address: `${c.get("deps").env.appUrl}/mcp${r.x.slug ? "/" + r.x.slug : ""}`, expires_at: r.g.expiresAt, workspace_id: r.picked, workspaces: r.all, me: r.me });
  })
  .post("/connect/:req", async (c) => {
    const reqId = c.req.param("req");
    await limit(c, `connect:${requireUser(c).id}`, 30, 600e3);
    const v = await body(c, z.object({
      allow: z.boolean(), workspace_id: z.string().uuid().optional(), name: z.string().trim().min(1, "Give the agent a name.").max(60).optional(), board_id: z.string().uuid().nullable().optional(),
      perms: z.object({ create: z.boolean(), move: z.boolean(), edit: z.boolean(), post: z.boolean(), archive: z.boolean(), lists: z.boolean() }).partial().optional(), instructions: z.string().max(4000).optional(), new_agent: z.boolean().optional(),
    }));
    const r = await connectInfo(c, reqId);
    const d = c.get("deps"), now = d.now();
    const back = new URL(r.x.redirect);
    if (r.x.state) back.searchParams.set("state", r.x.state);
    if (!v.allow) {
      await d.db.delete(oauthGrants).where(eq(oauthGrants.id, r.g.id));
      back.searchParams.set("error", "access_denied");
      return c.json({ redirect: back.toString() });
    }
    const w = r.all.find((x) => x.id === (v.workspace_id ?? r.picked));
    if (!w) return fail(400, "workspace", v.workspace_id ? "You aren't in that workspace." : "Pick a workspace.");
    if (!w.can_connect) return fail(403, "guest", "Guests can't connect agents. Ask an admin to make you a member.");
    let agent: { id: string; name: string; workspaceId: string };
    let tokenRevoked = false;
    if (w.existing_agent && !v.new_agent) {
      // SPEC §11d item 24: a token agent reconnected by sign-in loses its old kbn_ token at once
      const gone = await d.db.update(agentTokens).set({ revokedAt: now }).where(and(eq(agentTokens.agentId, w.existing_agent.id), eq(agentTokens.workspaceId, w.id), isNull(agentTokens.revokedAt))).returning({ id: agentTokens.id });
      tokenRevoked = gone.length > 0;
      await d.db.update(agents).set({ auth: "oauth", connectedAt: now, updatedAt: now }).where(and(eq(agents.id, w.existing_agent.id), eq(agents.workspaceId, w.id)));
      agent = { id: w.existing_agent.id, name: w.existing_agent.name, workspaceId: w.id };
      await audit(c, "agent.reconnected", { workspaceId: w.id, target: agent.id });
      if (tokenRevoked) await audit(c, "agent_token.revoked", { workspaceId: w.id, target: agent.id });
    } else {
      if (v.board_id && !w.boards.some((b) => b.id === v.board_id)) return fail(400, "board", "Pick a board you can see.", "board_id");
      const name = v.name ?? w.suggested.name, p = { ...DEFAULT_PERMS, ...(v.perms ?? {}) };
      const [a] = await d.db.insert(agents).values({ workspaceId: w.id, ownerId: r.me.id, name, initials: initialsOf(name.replace(/·.*/, "") || name), client: r.client, auth: "oauth", status: "pending",
        permCreate: p.create, permMove: p.move, permEdit: p.edit, permPost: p.post, permArchive: p.archive, permLists: p.lists, instructions: v.instructions ?? "", boardScope: v.board_id ? [v.board_id] : null, connectedAt: now, createdAt: now, updatedAt: now }).returning();
      agent = a!;
      await audit(c, "agent.connected", { workspaceId: w.id, target: agent.id });
    }
    await mailAgentConnected(d, agent.id, { tokenRevoked });
    await emit(d.db, { type: "agents", ws: agent.workspaceId, agent: agent.id }); // the Connect wizard waits for this
    const code = rand(24);
    await d.db.delete(oauthGrants).where(eq(oauthGrants.id, r.g.id));
    await d.db.insert(oauthGrants).values({ id: sha256(code), kind: "code", clientId: r.g.clientId, data: { agentId: agent.id, workspaceId: agent.workspaceId, redirect: r.x.redirect, challenge: r.x.challenge }, expiresAt: new Date(now.getTime() + CODE_MS), createdAt: now });
    back.searchParams.set("code", code);
    return c.json({ redirect: back.toString(), agent: { id: agent.id, name: agent.name }, workspace: { id: w.id, name: w.name }, boards: v.board_id ? 1 : w.boards.length });
  });
