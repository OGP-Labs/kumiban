// SPDX-License-Identifier: FSL-1.1-MIT
// Sessions (SPEC "Sessions, repositories and boards", 1.2.0; v1.3.0 statuses below): Live = a call in the last 5 minutes (or an open MCP
// stream); Idle = quieter than that but still open: it keeps the chat messages it took and the decisions it handles;
// Ended = the client closed it (MCP DELETE), or 2 hours without a call. A session that held an MCP stream ends sooner:
// 10 minutes after its stream closed and its last call (an open stream's pings keep last_seen_at fresh, so it stays
// open). Only an ended session hands its work on, and only to a person's hand-off or a resume.
// 1.6.0: the statuses and their constants live in src/shared/session-status.ts, so the web recomputes them from
// the raw times on a tick and they never go stale; the server imports them from there.
export { ENDED_MS, LISTEN_DEFAULT_MIN, LISTEN_GRACE_MS, LISTEN_MS, LIVE_MS, PUSH_STREAM_MS, STREAM_GONE_MS, WORK_MS, endsAfter, listenWindow, pushOpen, sessionChecks, sessionState, sessionStatus, streamOpen } from "../shared/session-status.ts";
export type { SessionState, SessionStatus } from "../shared/session-status.ts";
import type { SessionClock } from "../shared/session-status.ts";
// the raw times an API session row carries (`clock`) with the response's `now`, so the web can recompute its status
type ClockIn = { endedAt: Date | null; lastSeenAt: Date; streamedAt: Date | null; listenedAt: Date | null; workedAt: Date | null; push: string | null; streamSeenAt: Date | null };
export const clockOf = (s: ClockIn, every: number | null): SessionClock => ({ endedAt: s.endedAt, lastSeenAt: s.lastSeenAt, streamedAt: s.streamedAt, listenedAt: s.listenedAt, workedAt: s.workedAt, push: s.push, streamSeenAt: s.streamSeenAt, every });

// 1.6.0: the one way the server reads a session's status. The interval is the session's own (stored at hello);
// sessions from before 1.6.0 have none and use their agent's current setting. Routes call this, never the rules directly.
import { sessionChecks as checksRule, sessionState as stateRule, sessionStatus as statusRule, statusHint as hintRule } from "../shared/session-status.ts";
export const everyOf = (s: { listenEvery?: number | null }, agentEvery?: number | null) => s.listenEvery ?? agentEvery ?? null;
export function sessionNow(s: ClockIn & { listenEvery?: number | null }, now: Date, agentEvery?: number | null) {
  const every = everyOf(s, agentEvery), status = statusRule(s, now, every), state = stateRule(s, now);
  return { status, state, live: state === "live", checks: checksRule(s, now, every), hint: hintRule(status, every), every, clock: clockOf(s, every) };
}
// the words and one-line hints live in src/shared/session-status.ts, shared with the web
export { STATUS_HINT, STATUS_WORD, statusHint } from "../shared/session-status.ts";
// what an MCP POST stamps on its session: read_messages listens, any other tool call works; initialize, ping, prompts,
// resources and the GET stream stamp neither
// 1.24.0: report_usage stamps neither and isn't counted: the plugin sends it from a hook when a turn ends
export function stampsOf(calls: { method?: string; name?: string }[]) {
  const tools = calls.filter((c) => c.method === "tools/call" && c.name !== "report_usage");
  return { listened: tools.some((c) => c.name === "read_messages"), worked: tools.some((c) => c.name !== "read_messages"), calls: tools.length };
}

// a session that never called hello drops off the Agents page, Manage and their "N sessions · M live" count once it was
// last seen about an hour ago. Filtered on the server (routes/agents.ts).
// 1.21.4: hello is the only call that sets the repository (it requires one), so a session said hello exactly when it
// has one. A board alone isn't hello: set_working or a card call infers one on a session that never said hello.
// Such a session gets no main-chat messages and isn't offered in the chat's To picker.
export const NO_HELLO_MS = 3600e3;
export const hasHello = (s: { repo: string | null; boardId?: string | null }) => !!s.repo;
export const shownSession = (s: { repo: string | null; lastSeenAt: Date }, now: Date) =>
  hasHello(s) || now.getTime() - s.lastSeenAt.getTime() < NO_HELLO_MS;

// which session row a call from a client that sends no Mcp-Session-Id joins. Before, read_messages and
// set_working (no repo) went to "<agent>:default" while hello (with a repo) made a second "<agent>:<repo>" row, so the
// Agents page listed the session that worked as "No repository". Now hello takes over the open session that hasn't
// said hello yet, and calls without a repo join the session seen last. `open`: this agent's open sessionless rows.
export function sessionlessKey(agentId: string, repo: string | null, open: { key: string; repo: string | null; lastSeenAt: Date }[]): string {
  const rows = [...open].filter((r) => r.key.startsWith(`${agentId}:`)).sort((x, y) => y.lastSeenAt.getTime() - x.lastSeenAt.getTime());
  if (!repo) return rows[0]?.key ?? `${agentId}:default`;
  return (rows.find((r) => r.repo === repo) ?? rows.find((r) => !r.repo))?.key ?? `${agentId}:${repo}`;
}
