// SPDX-License-Identifier: FSL-1.1-MIT
// Shared helpers for the end-to-end specs: people with their own browser context (cookies shared by page and API
// calls), emails read from Mailpit, and a minimal MCP client for agents. All data is fictional (example.test).
import { expect } from "@playwright/test";
import type { APIRequestContext, Browser, BrowserContext, Page } from "@playwright/test";

export const BASE = `http://127.0.0.1:${Number(process.env.E2E_PORT || 8101)}`;
export const MAILPIT = (process.env.E2E_MAILPIT_URL || "http://127.0.0.1:8025").replace(/\/+$/, "");
// E2E_DATABASE_URL=memory without Mailpit: e2e/server.ts keeps the emails in memory and serves them at /__e2e/mail
export const MEMORY_MAIL = process.env.E2E_DATABASE_URL === "memory" && !process.env.E2E_MAILPIT_URL && !process.env.E2E_SMTP_URL;
// text comes with the in-memory mailbox; Mailpit gives an id whose message is fetched only for the match
type Mail = { subject: string; text?: string; id?: string };
async function mailbox(to: string): Promise<Mail[] | null> {
  if (MEMORY_MAIL) {
    const r = await fetch(`${BASE}/__e2e/mail?to=${encodeURIComponent(to)}`);
    return r.ok ? ((await r.json()) as { messages: Mail[] }).messages : null;
  }
  const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=50`);
  if (!r.ok) return null;
  const j = (await r.json()) as { messages: { ID: string; Subject: string }[] };
  return j.messages.map((m) => ({ subject: m.Subject, id: m.ID }));
}
export const PASSWORD = "a long passphrase for e2e";
export const OWNER = { name: "Ana Ruiz", email: "ana.e2e@example.test", workspace: "Northwind Labs" };

const rnd = () => 1 + Math.floor(Math.random() * 250);
let n = 0;
export const uniq = (p: string) => `${p}-${Date.now().toString(36)}${(n++).toString(36)}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Res { status: number; json: any }
export function api(r: APIRequestContext) {
  const call = async (method: string, path: string, data?: unknown): Promise<Res> => {
    const res = await r.fetch(`${BASE}${path}`, { method, headers: { origin: BASE }, ...(data !== undefined ? { data } : {}) });
    const text = await res.text();
    let json: any = text;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status(), json };
  };
  return {
    get: (p: string) => call("GET", p), post: (p: string, d: unknown = {}) => call("POST", p, d), patch: (p: string, d: unknown) => call("PATCH", p, d),
    put: (p: string, d: unknown = {}) => call("PUT", p, d), del: (p: string, d?: unknown) => call("DELETE", p, d),
  };
}
export type Api = ReturnType<typeof api>;

export interface Person { ctx: BrowserContext; api: Api; id: string; name: string; email: string; page: () => Promise<Page> }

// a browser context of its own: its own cookies and its own client address (rate limits are per address)
// (serviceWorkers "block": page.route doesn't see what the app's service worker fetches)
export async function context(browser: Browser, viewport?: { width: number; height: number }, o: { serviceWorkers?: "allow" | "block" } = {}) {
  return browser.newContext({ baseURL: BASE, extraHTTPHeaders: { "x-forwarded-for": `198.51.${rnd()}.${rnd()}` }, ...(viewport ? { viewport } : {}), ...o });
}
function person(ctx: BrowserContext, u: { id: string; name: string; email: string }): Person {
  let p: Page | null = null;
  return { ctx, api: api(ctx.request), ...u, page: async () => (p ??= await ctx.newPage()) };
}

// the emails received for an address (Mailpit, or the in-memory mailbox), newest first; waits until one matches
export async function mail(to: string, subject: RegExp = /./, timeoutMs = 20e3): Promise<{ subject: string; text: string }> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const hit = (await mailbox(to))?.find((m) => subject.test(m.subject));
    if (hit) {
      if (hit.text !== undefined) return { subject: hit.subject, text: hit.text };
      const m = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.id}`)).json()) as { Text: string };
      return { subject: hit.subject, text: m.Text };
    }
    if (Date.now() > until) throw new Error(`no email to ${to} matching ${subject}`);
    await sleep(300);
  }
}
export async function mailCount(to: string, subject: RegExp): Promise<number> {
  return ((await mailbox(to)) ?? []).filter((m) => subject.test(m.subject)).length;
}
export const linkIn = (text: string, re: RegExp) => { const m = re.exec(text); if (!m?.[1]) throw new Error(`no link ${re} in ${text.slice(0, 400)}`); return m[1]; };

export async function signIn(browser: Browser, email: string, password = PASSWORD) {
  const ctx = await context(browser);
  const r = await api(ctx.request).post("/api/auth/signin", { email, password });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return person(ctx, r.json.user);
}
export const owner = (browser: Browser) => signIn(browser, OWNER.email);

// a new, verified person with a workspace of their own (each spec works in its own workspace)
export async function team(browser: Browser, wsName = uniq("Northwind")) {
  const ctx = await context(browser);
  const a = api(ctx.request);
  const email = `${uniq("owner")}@example.test`;
  const s = await a.post("/api/auth/signup", { name: "Ana Ruiz", email, password: PASSWORD });
  expect(s.status, JSON.stringify(s.json)).toBe(201);
  const token = linkIn((await mail(email)).text, /\/verify\?token=([A-Za-z0-9_-]+)/);
  expect((await a.post("/api/auth/verify", { token })).status).toBe(200);
  const w = await a.post("/api/workspaces", { name: wsName, title: "Product manager" });
  expect(w.status, JSON.stringify(w.json)).toBe(201);
  return { owner: person(ctx, s.json.user), ws: w.json.workspace.id as string, wsName };
}

// invite someone by email and accept the link in a fresh browser context
export async function invite(browser: Browser, by: Person, ws: string, role: "admin" | "member" | "guest", o: { name?: string; boardId?: string } = {}) {
  const email = `${uniq(role)}@example.test`;
  const r = await by.api.post(`/api/workspaces/${ws}/invitations`, { email, role, ...(o.boardId ? { boardId: o.boardId } : {}) });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const token = linkIn((await mail(email)).text, /\/invite\/([A-Za-z0-9_-]+)/);
  const ctx = await context(browser);
  const name = o.name ?? `${role[0]!.toUpperCase()}${role.slice(1)} ${uniq("x").slice(-4)}`;
  const j = await api(ctx.request).post(`/api/invitations/${token}/accept`, { name, password: PASSWORD });
  expect(j.status, JSON.stringify(j.json)).toBe(200);
  return { ...person(ctx, { id: j.json.user.id, name, email }), token };
}

// Blank (To do, Doing, Done) unless a template is given: a board made without one is the default template (1.15.0: Simple flow)
export async function board(p: Person, ws: string, name: string, o: { visibility?: "workspace" | "private"; prefix?: string; template?: "blank" | "code_review" } = {}) {
  const r = await p.api.post(`/api/workspaces/${ws}/boards`, { name, template: "blank", ...o });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  const full = (await p.api.get(`/api/boards/${r.json.board.id}`)).json;
  return { id: r.json.board.id as string, prefix: r.json.board.prefix as string, lists: full.lists as { id: string; name: string }[] };
}
export async function card(p: Person, listId: string, title: string) {
  const r = await p.api.post(`/api/lists/${listId}/cards`, { title });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.card as { id: string; ref: string; number: number; listId: string; boardId: string };
}

// an agent connected with a token, and a minimal MCP client (JSON responses, session id kept)
export async function tokenAgent(p: Person, ws: string, name = "Claude Code · e2e") {
  const r = await p.api.post(`/api/workspaces/${ws}/agents`, { name, client: "claude_code" });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { id: r.json.agent.id as string, slug: r.json.agent.slug as string, token: r.json.token as string };
}
export function mcp(r: APIRequestContext, token: string) {
  let sid = "", id = 0;
  const rpc = async (method: string, params: unknown = {}) => {
    const res = await r.fetch(`${BASE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json", ...(sid ? { "mcp-session-id": sid } : {}) }, data: { jsonrpc: "2.0", id: ++id, method, params } });
    sid = res.headers()["mcp-session-id"] ?? sid;
    const text = await res.text();
    let json: any = text;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status(), json };
  };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const x = await rpc("tools/call", { name, arguments: args });
    expect(x.status, JSON.stringify(x.json)).toBe(200);
    const res = x.json.result;
    return { error: res.isError ? String(res.content[0].text) : null, out: res.isError ? null : JSON.parse(res.content[0].text) };
  };
  const init = () => rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "e2e" } });
  // the client closes its MCP session (HTTP DELETE): the session is Ended
  const end = async () => { if (sid) await r.fetch(`${BASE}/mcp`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid } }); sid = ""; };
  return { rpc, call, init, end };
}
