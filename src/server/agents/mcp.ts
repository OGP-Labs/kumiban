// SPDX-License-Identifier: FSL-1.1-MIT
// The MCP server (SPEC §6.2): Streamable HTTP at /mcp and /mcp/<workspace-slug>, JSON-RPC 2.0 over POST, a GET
// event stream that keeps the agent online, DELETE to end a session. A small hand-written handler: the protocol
// surface Kumiban needs is initialize, ping, tools/list and tools/call (plus resources and, 1.2.1, the "listen" prompt), and it keeps the database and auth in our hands.
// SPEC §6.3a, §6.3 "Real-time delivery" (v1.3.0): a kumiban://inbox resource. Every event addressed to the agent
// (src/server/agent-inbox.ts) reaches its open GET streams, on any replica, as notifications/resources/updated on the
// inbox plus notifications/message with the ids; 1.5.0: at most one such wake per 30 s window (src/server/agents/push.ts),
// its id: the latest seq it carries, and a reconnect's Last-Event-ID gets what it missed as one wake. A ": ping" comment every 25 s keeps proxies from closing the stream. Content only ever comes from
// read_messages; an agent whose client ignores notifications loses nothing.
import crypto from "node:crypto";
import { Hono } from "hono";
import { and, asc, count, desc, eq, gt, isNull, like, sql } from "drizzle-orm";
import { agentEvents, agentSessions, dmMessages } from "../db/schema.ts";
import type { LiveEvent } from "../live.ts";
import { lastSeq, streamHears } from "../agent-mentions.ts";
import { ENDED_MS, hasHello, sessionlessKey, stampsOf } from "../sessions.ts";
import { CHECKED_KINDS, WakeCoalescer, inboxKinds, pushStats } from "./push.ts";
import type { Wake } from "./push.ts";
import { streamSSE } from "hono/streaming";
import type { Context } from "hono";
import type { Deps } from "../http.ts";
import { ip } from "../http.ts";
import { idemLookup, idemStore } from "./idempotency.ts";
import type { Ag } from "./core.ts";
import { AgentError, PLAYBOOK, PLAYBOOK_URI, TOOLS, agentForToken, endSession, promptsFor, streamMark, touchSession, instructionsFor, normRepo, openSession, parseInput, sha256, toolByName, toolAnnotations, touch, playbookText } from "./core.ts";
import { log, safeError } from "../observe.ts";
import { meterTool } from "../db/meter.ts";
import { clearCap } from "./limit.ts";
import { sessionInbox, shownEvents, toolInbox } from "./decisions.ts";
import { endedSessionSql } from "../agent-inbox.ts";

// 1.3.3 (SPEC §6.2 "Every tool result"): a session's tool results (not read_messages, which is the inbox itself)
// carry `inbox` when something new waits for it. 1.5.0: `listen_required` is no longer sent (no session is told to
// start a recurring check). Plain objects only; a failure here never fails the tool.
// 1.21.4: a session that hasn't said hello (a reconnect the client didn't follow with hello) is told so on every
// tool result, since it gets no chat messages until it does
export const HELLO_FIRST = "This session hasn't called hello, so it gets no chat messages. Call hello first; if this conversation called it before, pass that session id as resume_session.";
async function withInbox(ag: Ag, tool: string, out: unknown) {
  if (!ag.session || !out || typeof out !== "object" || Array.isArray(out)) return out;
  const extra: Record<string, unknown> = {};
  if (tool !== "hello" && tool !== "start_session" && !hasHello(ag.session)) extra.hello_first = HELLO_FIRST;
  // 1.24.0: not on report_usage either: the plugin sends it from a hook and never shows the reply, so the read is waste
  if (tool !== "read_messages" && tool !== "report_usage") try {
    const inbox = await toolInbox(ag);
    if (inbox) extra.inbox = inbox;
  } catch (e) { ag.d.reporter?.report(e, { where: "mcp.inbox", tool }); }
  return Object.keys(extra).length ? { ...(out as Record<string, unknown>), ...extra } : out;
}

export const STREAM_PING_MS = 25e3;
const STREAMS_PER_AGENT = 20, MAX_BODY = 15 * 1024 * 1024;
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
// agent id -> open GET streams. An open stream counts as online (SPEC "Live"); one process, like the rate limiter.
export const streams = new Map<string, number>();

export const bearer = (c: Context) => /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
const cors = (c: Context) => {
  c.header("access-control-allow-origin", "*");
  c.header("access-control-allow-headers", "authorization, content-type, mcp-protocol-version, mcp-session-id, idempotency-key");
  c.header("access-control-expose-headers", "mcp-session-id, www-authenticate");
  c.header("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
};

interface Rpc { jsonrpc?: string; id?: string | number | null; method?: string; params?: { name?: string; arguments?: unknown; protocolVersion?: string; clientInfo?: { name?: string }; uri?: string } }

export const INBOX_URI = "kumiban://inbox";
const INBOX = { uri: INBOX_URI, name: "inbox", title: "Inbox", description: "What waits for this session: chat messages people sent you, answers to your decisions and mentions. Call read_messages to read them.", mimeType: "application/json" };
// what reading the resource returns: a count, never the messages (read_messages marks them read and adds context)
// 1.6.3: the same subset a tool result's `inbox` carries (sessionInbox), for this session only; reading it takes nothing
async function inboxContents(ag: Ag) {
  const unread = (await sessionInbox(ag, { take: false })).count;
  return { contents: [{ uri: INBOX_URI, mimeType: "application/json", text: JSON.stringify({ unread, hint: unread ? "Call read_messages to read them." : "Nothing new." }) }] };
}

// SPEC §6.0: the older /mcp/<slug> address still works but is undocumented; each use logs one structured warning per
// agent per day so whoever runs the server can see who still uses it
const deprecatedSeen = new Map<string, string>();
export function warnDeprecatedAddress(agent: { id: string; workspaceId: string }, slug: string, now: Date, log: (line: string) => void = console.warn) {
  const day = now.toISOString().slice(0, 10);
  if (deprecatedSeen.get(agent.id) === day) return false;
  if (deprecatedSeen.size > 10000) deprecatedSeen.clear();
  deprecatedSeen.set(agent.id, day);
  log(JSON.stringify({ level: "warn", msg: "deprecated MCP address", path: `/mcp/${slug}`, use: "/mcp", agent_id: agent.id, workspace_id: agent.workspaceId, at: now.toISOString() }));
  return true;
}

export function mcpRoutes(d: Deps) {
  const app = new Hono();
  const handler = async (c: Context) => {
    cors(c);
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    // "Down for maintenance" covers agents too: 503 with Retry-After, so clients back off and retry
    if (d.env.maintenance) { c.header("retry-after", "600"); return c.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Kumiban is down for maintenance. Try again shortly." } }, 503); }
    if (!(await d.limiter.take(`agent-ip:${ip(c)}`, d.env.rate.agentPerIp, 60e3))) { c.header("retry-after", "60"); return c.json({ error: "rate_limited", error_description: `Too many requests: wait 60 seconds and try again (limit ${d.env.rate.agentPerIp} per minute).` }, 429); }
    const slug = (c.req.param("slug") ?? "").toLowerCase();
    const found = await agentForToken(d, bearer(c));
    if (!found) {
      c.header("www-authenticate", `Bearer resource_metadata="${d.env.appUrl}/.well-known/oauth-protected-resource/mcp${slug ? "/" + slug : ""}"`);
      return c.json({ error: "invalid_token", error_description: "Sign in to Kumiban: the token is missing, expired or revoked." }, 401);
    }
    const a = found.agent;
    if (slug) warnDeprecatedAddress(a, slug, d.now());
    c.set("agent" as never, { id: a.id, workspaceId: a.workspaceId } as never);
    if (!(await d.limiter.take(`agent:${a.id}`, d.env.rate.agent, 60e3))) { c.header("retry-after", "60"); return c.json({ error: "rate_limited", error_description: `Too many requests: wait 60 seconds and try again (limit ${d.env.rate.agent} per minute).` }, 429); }
    const sidIn = /^[\x21-\x7e]{1,100}$/.test(c.req.header("mcp-session-id") ?? "") ? c.req.header("mcp-session-id")! : null;

    if (c.req.method === "GET") {
      if (!/text\/event-stream/.test(c.req.header("accept") ?? "")) return c.json({ error: "GET needs Accept: text/event-stream" }, 405);
      if ((streams.get(a.id) ?? 0) >= STREAMS_PER_AGENT) return c.json({ error: "Too many open streams for this agent" }, 429);
      await touch(found);
      // v1.3.0: the stream's session, so events for another session of this agent don't reach it
      const streamSession = sidIn ? (await d.db.select({ id: agentSessions.id }).from(agentSessions).where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), eq(agentSessions.mcpSessionId, sidIn))).limit(1))[0]?.id ?? null : null;
      // a session with a stream ends 10 minutes after the stream closes and its last call (src/server/sessions.ts)
      if (streamSession) await streamMark(d, a, sidIn!, true);
      const after = lastSeq(c.req.header("last-event-id"));
      c.header("x-accel-buffering", "no");
      return streamSSE(c, async (st) => {
        streams.set(a.id, (streams.get(a.id) ?? 0) + 1);
        pushStats.streams++;
        // the client closed it: the 10 minutes start now, not at the next ping
        if (streamSession) st.onAbort(() => { void streamMark(d, a, sidIn!, false).catch(() => {}); });
        const token = bearer(c);
        const sent = new Set<number>();
        // every byte this stream writes, for the push counters
        const write = (ev: { id?: string; data: string }) => {
          pushStats.streamBytes += Buffer.byteLength(`${ev.id ? `id: ${ev.id}\n` : ""}event: message\ndata: ${ev.data}\n\n`);
          return st.writeSSE({ ...(ev.id ? { id: ev.id } : {}), event: "message", data: ev.data });
        };
        // 1.5.0 (SPEC §6.3 "Real-time delivery"): one wake per 30 s window (src/server/agents/push.ts). id: is the latest
        // seq it carries (Last-Event-ID on reconnect); the inbox resource changed, and one notifications/message says
        // what, ids only. The content is read with read_messages.
        const wake = new WakeCoalescer({
          now: () => d.now().getTime(),
          send: (w: Wake) => {
            if (st.aborted || st.closed) return;
            pushStats.wakes++;
            void write({ ...(w.seq !== null ? { id: String(w.seq) } : {}), data: JSON.stringify({ jsonrpc: "2.0", method: "notifications/resources/updated", params: { uri: INBOX_URI } }) })
              .then(() => write({ data: JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", logger: "kumiban", data: w } }) })).catch(() => {});
          },
        });
        // an inbox event (src/server/agent-inbox.ts), once per stream, never one the reconnect said it has
        const push = (x: { seq: number; event: string; decision?: string | null; card?: string | null }) => {
          if (sent.has(x.seq) || (after !== null && x.seq <= after) || st.aborted || st.closed) return;
          if (sent.size > 5000) sent.clear();
          sent.add(x.seq);
          wake.add({ seq: x.seq, event: x.event, decision: x.decision, card: x.card });
        };
        // what waits for this stream's session now (sessionInbox's kinds); nothing while paused
        const checked = async (): Promise<string[]> => {
          if (!streamSession || found.agent.paused) return [];
          const [row] = await d.db.select().from(agentSessions).where(and(eq(agentSessions.id, streamSession), eq(agentSessions.workspaceId, a.workspaceId)));
          return row ? inboxKinds(await sessionInbox({ ...found, session: row }, { take: false })) : [];
        };
        // 1.24.2: of these events (the kinds sessionInbox doesn't decide), the ones this session's read_messages shows
        const shown = async (seqs: number[]) => {
          if (!streamSession || found.agent.paused || !seqs.length) return [];
          const [row] = await d.db.select().from(agentSessions).where(and(eq(agentSessions.id, streamSession), eq(agentSessions.workspaceId, a.workspaceId)));
          return row ? shownEvents({ ...found, session: row }, seqs) : [];
        };
        // a new stream is woken once for what already waits, named by what it is
        const wakeWaiting = async () => { const ks = await checked(); for (const k of ks) wake.add({ seq: null, event: k }); return ks.length > 0; };
        // the agent's chat or one of its board proposals changed
        const onEvent = (_id: string, e: LiveEvent) => {
          if (e.agent !== a.id || e.ws !== a.workspaceId || st.aborted || st.closed) return;
          if (e.type === "inbox") {
            if (typeof e.seq !== "number" || !e.event || !streamHears(e.session, streamSession)) return;
            // 1.24.2: a proposal's outcome wakes as decision.resolved (the "decision" event below), not twice
            if (e.event === "proposal.resolved") return;
            if (!streamSession) { push({ seq: e.seq, event: e.event, decision: e.decision, card: e.card }); return; }
            // 1.24.2 (SPEC §6.3): every other kind too wakes only for what this session's read_messages shows
            if (!CHECKED_KINDS.has(e.event)) {
              const seq = e.seq;
              if (sent.has(seq)) return;
              void shown([seq]).then((xs) => { for (const x of xs) push({ seq: x.seq, event: x.kind, decision: x.decision, card: x.card }); }).catch(() => {});
              return;
            }
            // 1.21.3: only when this session's inbox really has something, named by what it has
            const seq = e.seq;
            if (sent.has(seq)) return;
            void (async () => {
              const kinds = await checked();
              kinds.forEach((k, i) => (i ? wake.add({ seq: null, event: k }) : push({ seq, event: k, decision: k === e.event ? e.decision : null, card: k === e.event ? e.card : null })));
            })().catch(() => {});
            return;
          }
          // decision.resolved: one of its board proposals got an outcome; read it with get_decision
          if (e.type === "decision" && e.decision) wake.add({ event: "decision.resolved", decision: e.decision });
          // "dm" (a chat row changed) wakes nothing by itself: a person's message is a "chat" inbox event above
        };
        d.hub?.subs.add(onEvent);
        // 1.19.1: a new stream (no Last-Event-ID) is woken once when something already waits for its session (the same
        // subset as hello's unread_messages), so a restarted process hears a message sent before it connected. Checked
        // again on the first pings, while a closed stream of an earlier session may still count as open (PUSH_STREAM_MS).
        let woke = false, rechecks = after === null ? 4 : 0;
        // a reconnect with Last-Event-ID (one of our seqs): what this stream missed meanwhile, from any replica, up to 100;
        // more than that, or an id we don't know, and the client simply re-reads its inbox (read_messages)
        // inside the try: a failed replay still gives the stream slot back and drops the listener
        try {
          if (after !== null) {
            // 1.10.1: also events aimed at this agent's sessions that have ended since, as read_messages reads them
            const missed = await d.db.select({ seq: agentEvents.seq, type: agentEvents.type, sessionId: agentEvents.sessionId, decisionId: agentEvents.decisionId, cardId: agentEvents.cardId, ended: sql<boolean>`${endedSessionSql(d.now())}` })
              .from(agentEvents).where(and(eq(agentEvents.agentId, a.id), eq(agentEvents.workspaceId, a.workspaceId), gt(agentEvents.seq, after))).orderBy(asc(agentEvents.seq)).limit(100);
            // 1.22.2: like live events (1.21.3), the kinds a session's inbox decides (chat, answers, comments, mentions)
            // wake it only when its own inbox has them now. Before, an event aimed at an ended session woke every
            // reconnecting stream of the agent, a session on another board or one that never said hello included.
            // 1.24.2: the other kinds wake it only for what its read_messages shows (shownEvents): a stream's last id moves
            // only with the events it was woken for, so a replay can carry days-old events of sessions that have ended since
            let checkedSeq: number | null = null;
            const others: number[] = [];
            for (const r of missed) {
              if (!(r.ended || streamHears(r.sessionId, streamSession))) continue;
              if (streamSession && CHECKED_KINDS.has(r.type)) { checkedSeq = Math.max(checkedSeq ?? 0, r.seq); continue; }
              if (streamSession) { others.push(r.seq); continue; }
              push({ seq: r.seq, event: r.type === "proposal.resolved" ? "decision.resolved" : r.type, decision: r.decisionId, card: r.cardId });
            }
            for (const x of await shown(others)) push({ seq: x.seq, event: x.kind, decision: x.decision, card: x.card });
            if (checkedSeq !== null) (await checked()).forEach((k, i) => (i ? wake.add({ seq: null, event: k }) : push({ seq: checkedSeq!, event: k })));
            wake.flushNow();
          } else if (await wakeWaiting()) woke = true;
          // 1.10.2: the wait between pings ends when the client closes the stream, so a closed stream stops at once and
          // never reads the database again (it used to sleep out the 25 s, then look up the token once more)
          const gone = new Promise<void>((done) => st.onAbort(done));
          while (!st.aborted && !st.closed) {
            let t: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([new Promise<void>((done) => { t = setTimeout(done, STREAM_PING_MS); }), gone]);
            clearTimeout(t);
            if (st.aborted || st.closed) break;
            const still = await agentForToken(d, token);
            if (!still || still.agent.id !== a.id) break; // revoked or removed: close it
            await st.write(": ping\n\n");
            pushStats.streamBytes += 8;
            await touch(still);
            if (sidIn) await touchSession(d, a, sidIn);
            if (!woke && rechecks-- > 0 && await wakeWaiting()) woke = true;
          }
        } catch (e) {
          // one structured line instead of the streaming helper's default dump; the stream ends either way
          log("error", "mcp stream failed", { agentId: a.id, error: safeError(e) });
        } finally {
          d.hub?.subs.delete(onEvent); streams.set(a.id, Math.max(0, (streams.get(a.id) ?? 1) - 1));
          wake.close(); pushStats.streams = Math.max(0, pushStats.streams - 1);
          if (streamSession) await streamMark(d, a, sidIn!, false).catch(() => {});
        }
      });
    }
    if (c.req.method === "DELETE") {
      if (sidIn) await endSession(d, a, sidIn);
      return c.body(null, 204);
    }
    if (c.req.method !== "POST") { c.header("allow", "GET, POST, DELETE"); return c.json({ error: "GET, POST or DELETE" }, 405); }

    if (Number(c.req.header("content-length") ?? 0) > MAX_BODY) return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large: upload big files by url" } }, 413);
    let msg: Rpc | Rpc[];
    try { const raw = await c.req.text(); if (raw.length > MAX_BODY) throw new Error("big"); msg = JSON.parse(raw); } catch { return c.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400); }
    await touch(found);
    const all = (Array.isArray(msg) ? msg : [msg]).filter((m): m is Rpc => !!m && typeof m === "object").slice(0, 20);
    const first = all[0] ?? {};
    // the session: issued on initialize (Mcp-Session-Id); clients that send none get one per agent and repository
    let sid = sidIn;
    if (first.method === "initialize") { sid = "s_" + crypto.randomBytes(16).toString("base64url"); c.header("mcp-session-id", sid); }
    const repo = normRepo((first.params?.arguments as { repo?: unknown } | undefined)?.repo);
    // no Mcp-Session-Id: hello and the calls around it share one row (sessionlessKey), this agent's only
    const key = sid ?? sessionlessKey(a.id, repo, await d.db.select({ key: agentSessions.mcpSessionId, repo: agentSessions.repo, lastSeenAt: agentSessions.lastSeenAt }).from(agentSessions)
      .where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), isNull(agentSessions.endedAt), gt(agentSessions.lastSeenAt, new Date(d.now().getTime() - ENDED_MS)), like(agentSessions.mcpSessionId, `${a.id}:%`)))
      .orderBy(desc(agentSessions.lastSeenAt)).limit(20));
    // v1.3.0 statuses: read_messages stamps listened_at, any other tool call worked_at, in the same upsert
    const session = await openSession(d, a, key, first.method === "initialize" ? String(first.params?.clientInfo?.name ?? "").slice(0, 80) || null : null, stampsOf(all.map((m) => ({ method: m.method, name: m.params?.name }))));
    const ag: Ag = { ...found, session, cache: {} };

    // Idempotency-Key on a POST of tool calls: a retry with the same key and the same calls gets the first answers back
    // (ids follow the retry); the same key with different calls is refused
    const idemKey = c.req.header("idempotency-key");
    const idemOk = !!idemKey && idemKey.length <= 200 && all.length > 0 && all.every((m) => m.method === "tools/call");
    const fp = idemOk ? sha256(`MCP ${JSON.stringify(all.map((m) => [m.params?.name ?? null, m.params?.arguments ?? null]))}`) : "";
    const ids = all.map((m) => m.id).filter((x) => x !== undefined && x !== null);
    if (idemOk) {
      const hit = await idemLookup(d, a, `mcp:${idemKey}`, fp);
      if (hit.kind === "conflict") return c.json({ jsonrpc: "2.0", id: first.id ?? null, error: { code: -32602, message: "This Idempotency-Key was used for different tool calls." } }, 409);
      if (hit.kind === "replay") {
        const prev = (hit.response as unknown[]).map((r, i) => ({ ...(r as object), id: ids[i] ?? null }));
        c.header("idempotent-replayed", "true");
        return c.json(Array.isArray(msg) ? prev : prev[0]);
      }
    }
    let crashed = false;
    const handle = async (m: Rpc) => {
      if (m.id === undefined || m.id === null) return null; // a notification
      const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
      switch (m.method) {
        case "initialize": {
          const v = m.params?.protocolVersion && VERSIONS.includes(m.params.protocolVersion) ? m.params.protocolVersion : VERSIONS[0];
          return ok({ protocolVersion: v, capabilities: { tools: {}, prompts: { listChanged: false }, resources: { subscribe: true, listChanged: false } }, serverInfo: { name: "kumiban", version: "1.3.0" }, instructions: (await instructionsFor(ag)).slice(0, 8000) });
        }
        case "ping": return ok({});
        case "resources/list": return ok({ resources: [INBOX, PLAYBOOK] });
        case "resources/templates/list": return ok({ resourceTemplates: [] });
        case "resources/read": case "resources/subscribe": case "resources/unsubscribe": {
          // v1.3.0: the default playbook, the same Markdown for everyone; it never changes while the server runs
          const md = m.params?.uri === PLAYBOOK_URI ? playbookText() : null;
          if (md !== null) return ok(m.method === "resources/read" ? { contents: [{ uri: PLAYBOOK_URI, mimeType: "text/markdown", text: md }] } : {});
          if (m.params?.uri !== INBOX_URI) return { jsonrpc: "2.0", id: m.id, error: { code: -32002, message: `Resource not found: ${String(m.params?.uri)}` } };
          // updates go to every open GET stream of this agent, so subscribing needs no state
          return ok(m.method === "resources/read" ? await inboxContents(ag) : {});
        }
        // prompts (1.2.1): "listen" starts a recurring inbox check; Claude Code shows it as /mcp__kumiban__listen.
        // 1.3.0: listen is the only prompt (Kumiban ships no team methodology); it takes no arguments and checks every N
        // minutes, N from the agent's "Listen for messages" setting
        case "prompts/list": return ok({ prompts: promptsFor(a).map((p) => ({ name: p.name, title: p.title, description: p.description, arguments: [] })) });
        case "prompts/get": {
          const p = promptsFor(a).find((x) => x.name === m.params?.name);
          if (!p) return { jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `Unknown prompt: ${String(m.params?.name)}` } };
          return ok({ description: p.description, messages: [{ role: "user", content: { type: "text", text: p.text } }] });
        }
        case "tools/list": return ok({ tools: TOOLS.map((t) => { const annotations = toolAnnotations(t.name); return { name: t.name, title: annotations.title, description: t.description, inputSchema: t.inputSchema, annotations }; }) });
        case "tools/call": {
          const t = toolByName(String(m.params?.name ?? ""));
          if (!t) return { jsonrpc: "2.0", id: m.id, error: { code: -32602, message: `Unknown tool: ${String(m.params?.name)}` } };
          try {
            // any call but report_limit means it runs again: the spending-limit mark clears. 1.24.0: report_usage
            // neither (the plugin sends it from a hook, also after a capped turn ends)
            meterTool(t.name);
            if (t.name !== "report_limit" && t.name !== "report_usage") await clearCap(d, ag.agent);
            const args = m.params?.name === "resolve_decision" ? { ...(m.params.arguments as object ?? {}), status: "resolved" } : m.params?.arguments;
            const out = await withInbox(ag, t.name, await t.run(ag, parseInput(t.name, args)));
            return ok({ content: [{ type: "text", text: JSON.stringify(out, null, 1) }], structuredContent: out });
          } catch (e) {
            if (!(e instanceof AgentError)) { crashed = true; d.reporter?.report(e, { where: "mcp", tool: t.name }); }
            if (!(e instanceof AgentError)) console.error(JSON.stringify({ level: "error", where: "mcp", tool: t.name, error: safeError(e, { stack: true }) }));
            return ok({ content: [{ type: "text", text: e instanceof AgentError ? e.message : "Something went wrong in Kumiban. Try again." }], isError: true });
          }
        }
        default: return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `Method not found: ${String(m.method)}` } };
      }
    };
    const out = [];
    for (const m of all) { const r = await handle(m); if (r) out.push(r); } // in order: a batch may create then update
    if (!out.length) return c.body(null, 202);
    if (idemOk && !crashed) await idemStore(d, a, `mcp:${idemKey}`, fp, 200, out.map(({ id: _id, ...r }) => r));
    return c.json(Array.isArray(msg) ? out : out[0]);
  };
  app.all("/mcp", handler);
  app.all("/mcp/:slug{[A-Za-z0-9_-]{1,60}}", handler);
  return app;
}
