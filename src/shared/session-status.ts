// SPDX-License-Identifier: FSL-1.1-MIT
// v1.3.0: the four session statuses, their words and one-line hints, and the pure helpers
// the web uses to show them (chat header and To row, conversation list, Agents page, card working line, board pill).
// 1.6.0: the status rules live here too; the server computes with them and the web recomputes on a tick.
import { ago } from "./ago.ts";

export type SessionStatus = "listening" | "working" | "idle" | "ended";

/* ---------- 1.6.0: the status rules, here so the server and the web compute them the same way ---------- */
// Sessions (SPEC "Sessions, repositories and boards"): Live = a call in the last 5 minutes (an open stream's pings keep
// last_seen_at fresh); Idle = quieter but still open; Ended = the client closed it (MCP DELETE), or 2 hours without a
// call. A session that held an MCP stream ends 10 minutes after its stream closed and its last call. Times may be
// Dates (server) or ISO strings (the web, from the API's raw times).
type T = Date | string | number | null | undefined;
const ms = (t: T): number | null => (t == null ? null : typeof t === "number" ? t : typeof t === "string" ? Date.parse(t) : t.getTime());
export const LIVE_MS = 5 * 60e3;
export const ENDED_MS = 2 * 3600e3;
export const STREAM_GONE_MS = 10 * 60e3;
export type SessionState = "live" | "idle" | "ended";
export interface SessionTimes { endedAt?: T; lastSeenAt: T; streamedAt?: T; listenedAt?: T; workedAt?: T; push?: string | null; streamSeenAt?: T }
export const endsAfter = (s: { streamedAt?: T }) => (s.streamedAt ? STREAM_GONE_MS : ENDED_MS);
export function sessionState(s: SessionTimes | null | undefined, now: T): SessionState {
  if (!s || s.endedAt) return "ended";
  const quiet = ms(now)! - (ms(s.lastSeenAt) ?? -Infinity);
  return quiet < LIVE_MS ? "live" : quiet < endsAfter(s) ? "idle" : "ended";
}
// v1.3.0: Listening = a read_messages call within the check interval plus a minute (1.3.3);
// Working = another tool call in the last 5 minutes; when both, the newer one wins. Idle = open and quiet.
// The open GET stream bumps last_seen_at only, so it keeps a session open (Idle) but never makes it Working.
export const LISTEN_DEFAULT_MIN = 5;
export const LISTEN_GRACE_MS = 60e3;
export const WORK_MS = 5 * 60e3;
export const listenWindow = (everyMinutes?: number | null) => (everyMinutes || LISTEN_DEFAULT_MIN) * 60e3 + LISTEN_GRACE_MS;
export const LISTEN_MS = listenWindow();
// 1.5.0: a stream pings every 25 s (stream_seen_at); one quiet for 90 s is gone even if its close was never recorded.
// 1.6.0: whether a stream is open is read from the database, so every server agrees
export const PUSH_STREAM_MS = 90e3;
export const streamOpen = (s: { streamSeenAt?: T }, now: T) => { const t = ms(s.streamSeenAt); return t !== null && ms(now)! - t < PUSH_STREAM_MS; };
// 1.19.1 (SPEC §6.3a): a session holds a message sent "To" it while it is open and, if it has used a stream (push), while
// that stream is open: a push session whose process went away stops holding at once, so a new session can take it
export const holdsTo = (s: SessionTimes | null | undefined, now: T) => sessionState(s, now) !== "ended" && (!s!.streamedAt || streamOpen(s!, now));
export const pushOpen = (s: { push?: string | null; streamSeenAt?: T }, now: T) => !!s.push && streamOpen(s, now);
// the one "checks" signal: an open session that called read_messages within its interval (+1 min); a session with push
// (the Kumiban bridge wakes it) checks while its MCP stream is open
export function sessionChecks(s: SessionTimes | null | undefined, now: T, everyMinutes?: number | null) {
  if (sessionState(s, now) === "ended") return false;
  if (pushOpen(s!, now)) return true;
  const l = ms(s!.listenedAt);
  return l !== null && ms(now)! - l < listenWindow(everyMinutes);
}
export function sessionStatus(s: SessionTimes | null | undefined, now: T, everyMinutes?: number | null): SessionStatus {
  if (sessionState(s, now) === "ended") return "ended";
  const t = ms(now)!, l = ms(s!.listenedAt) ?? -Infinity, w = ms(s!.workedAt) ?? -Infinity;
  const listening = sessionChecks(s, now, everyMinutes), working = t - w < WORK_MS;
  if (listening && working) return w > l ? "working" : "listening";
  return listening ? "listening" : working ? "working" : "idle";
}
// the raw times an API row carries (`clock`), so the web can work the status out again as time passes
export interface SessionClock extends SessionTimes { every?: number | null }
// a row from the API with its status worked out again at `now` (server time, corrected for the client's clock); rows
// without a clock keep what the server said
// woken: the Kumiban plugin wakes this session (push, its stream open)
export function restatus<S extends { clock?: SessionClock | null; status?: SessionStatus | null; hint?: string; checks?: boolean; live?: boolean; state?: SessionState | null; woken?: boolean }>(s: S, now: number): S {
  const c = s.clock;
  if (!c) return s;
  const st = sessionStatus(c, now, c.every), state = sessionState(c, now);
  return { ...s, status: st, hint: statusHint(st, c.every), checks: sessionChecks(c, now, c.every), live: state === "live", state, woken: state !== "ended" && pushOpen(c, now) };
}
export const STATUS_WORD: Record<SessionStatus, string> = { listening: "Listening", working: "Working", idle: "Idle", ended: "Ended" };
// what each status means for a reply
export const STATUS_HINT: Record<SessionStatus, string> = {
  listening: "Replies at its next check",
  working: "Replies on its next turn",
  idle: "It reads this when it next checks",
  ended: "Closed. Continue in the main chat or hand it over",
};
// a Listening session replies within its agent's check interval; unknown: "at its next check"
export const statusHint = (st: SessionStatus, everyMinutes?: number | null) => (st === "listening" && everyMinutes ? `Replies within ${everyMinutes} minutes` : STATUS_HINT[st]);
// busiest first: the order sessions are listed in, and which status a group shows
export const STATUS_ORDER: SessionStatus[] = ["working", "listening", "idle", "ended"];

// a session row from the API: `status` since v1.3.0; 1.2's `state`/`live` as the fallback (Live maps to Working)
// hello: false while the session hasn't called hello (no board, no repository); payloads without it count as said
// checks (1.3.3): it called read_messages within its agent's interval plus a minute, Working included
export interface StatusIn { status?: SessionStatus | null; state?: "live" | "idle" | "ended" | null; live?: boolean; hello?: boolean; checks?: boolean }
export function statusOf(s: StatusIn): SessionStatus {
  if (s.status) return s.status;
  const st = s.state ?? (s.live ? "live" : "ended");
  return st === "live" ? "working" : st;
}
export const isOpen = (s: StatusIn) => statusOf(s) !== "ended";
// listening or working: someone is there now ("2 live")
export const isActive = (s: StatusIn) => { const st = statusOf(s); return st === "working" || st === "listening"; };
export const sortByStatus = <T extends StatusIn>(ss: T[]) => [...ss].sort((x, y) => STATUS_ORDER.indexOf(statusOf(x)) - STATUS_ORDER.indexOf(statusOf(y)));
// the busiest status of a group (the main chat header, the board pill's dot); null when none is open
export const topStatus = (ss: StatusIn[]): SessionStatus | null => { const s = sortByStatus(ss.filter(isOpen))[0]; return s ? statusOf(s) : null; };

// 1.6.0: an agent's state comes from its sessions, never from process memory or agents.last_seen_at.
// top: the busiest open session's status. online: an open session is working or listening, or was called in the last
// 5 minutes (live), or its MCP stream is open (stream, from stream_seen_at in the database, so every replica agrees).
// presence: Live (online, not capped), Idle (some session open), Offline.
export type AgentPresence = "live" | "idle" | "offline";
export interface AgentSessIn extends StatusIn { stream?: boolean }
export const agentTop = (ss: AgentSessIn[]) => topStatus(ss);
export const agentOnline = (ss: AgentSessIn[]) => ss.filter(isOpen).some((s) => isActive(s) || s.live === true || s.stream === true);
export const agentPresence = (ss: AgentSessIn[], capped: boolean): AgentPresence => (agentOnline(ss) && !capped ? "live" : ss.some(isOpen) ? "idle" : "offline");

// an agent row from the API with every session status (its sessions, the cards it holds) worked out again at `now`
type Clocked = { clock?: SessionClock | null; status?: SessionStatus | null };
export function restatusAgent<A extends { sessions: object[]; holding?: object[]; working?: object | null }>(a: A, now: number): A {
  const r = (x: object) => restatus(x as Clocked, now);
  return { ...a, sessions: a.sessions.map(r), ...(a.holding ? { holding: a.holding.map(r) } : {}), ...(a.working ? { working: r(a.working) } : {}) } as A;
}

// "Idle · last seen 3 h ago · It reads this when it next checks"; `hint: false` drops the hint
export function statusText(st: SessionStatus, o: { lastSeenAt?: string | null; now?: number | string; hint?: boolean; every?: number | null } = {}) {
  const seen = (st === "idle" || st === "ended") && o.lastSeenAt ? ` · last seen ${ago(o.lastSeenAt, o.now)}` : "";
  return `${STATUS_WORD[st]}${seen}${o.hint === false ? "" : ` · ${statusHint(st, o.every)}`}`;
}

// 1.21.6 (SPEC §11l "Sessions the Kumiban plugin wakes"): a chat's line for one session, the same for the To row and a
// session chat. A Listening session the plugin wakes (`woken`, the Agents page's "woken by push") reads
// "Listening · Woken when something arrives" (`push`: the web adds the bolt and PUSH_LINE); others statusText.
export const PUSH_LINE = "Woken when something arrives";
export function chatStatus(s: StatusIn & { woken?: boolean; lastSeenAt?: string | null }, now?: number | string): { text: string; push: boolean } {
  const st = statusOf(s);
  return s.woken && st === "listening" ? { text: statusText(st, { hint: false }), push: true } : { text: statusText(st, { lastSeenAt: s.lastSeenAt, now }), push: false };
}

// a session that hasn't said hello shows as Starting and isn't counted
export const saidHello = (s: StatusIn) => s.hello !== false;
export const STARTING_LINE = "No repository yet · Shows once it connects";

// "3 sessions · 2 live · 1 listening" on the Agents page (live = listening or working); sessions without hello aren't counted
export function sessCount(all: StatusIn[]) {
  const ss = all.filter(saidHello), n = ss.length, l = ss.filter(isActive).length, k = ss.filter((s) => statusOf(s) === "listening").length;
  return `${n} session${n === 1 ? "" : "s"}${l ? ` · ${l} live` : ""}${k ? ` · ${k} listening` : ""}`;
}
// sessions that never said hello fold into one line: "2 starting"
export const startingLine = (all: StatusIn[]) => { const n = all.filter((s) => !saidHello(s) && isOpen(s)).length; return n ? `${n} starting` : null; };

// an Idle session whose MCP connection is open (its stream keeps it live) but that isn't checking its inbox
export const CONNECTED_WORD = "Connected", CONNECTED_HINT = "not checking messages";
export const connectedIdle = (s: StatusIn & { live?: boolean }) => statusOf(s) === "idle" && s.live === true && s.checks !== true;

// "Not listening" and why, from its owner's "Listen for messages" (off, ask, or automatic but not started yet);
// null while a session listens or none is open
export type ListenMode = "automatic" | "ask" | "off";
export const NOT_LISTENING_WHY: Record<ListenMode, string> = { off: "Off", ask: "Asks its user first", automatic: "Not started" };
export function notListening(all: StatusIn[], mode: ListenMode | null | undefined) {
  const open = all.filter((s) => saidHello(s) && isOpen(s));
  if (!open.length || open.some((s) => statusOf(s) === "listening")) return null;
  return `Not listening · ${NOT_LISTENING_WHY[mode ?? "automatic"]}`;
}

// the main chat header: "Main chat · 2 open sessions" (the dot and word of the busiest follow); null with none open
export function mainChatLine(ss: (StatusIn & KinIn)[]) {
  return ss.some(isOpen) ? `Main chat · ${sessCountText(ss)}` : null;
}
// 1.21.1 (SPEC §6.2 hello parent_session, §11l): a subagent is a session whose parent session is in the same list
// (Agents page rows carry `id`, To picker rows `sessionId`). The caller passes the open sessions, so a subagent whose
// parent ended reads as a session of its own. Returns child → parent; a loop (two sessions naming each other) keeps
// one of them on top.
export interface KinIn { id?: string; sessionId?: string; parentId?: string | null }
export function parentsOf<T extends KinIn>(ss: T[]): Map<T, T> {
  const by = new Map(ss.map((s) => [s.id ?? s.sessionId, s] as const)), out = new Map<T, T>();
  for (const s of ss) { const p = s.parentId ? by.get(s.parentId) : undefined; if (p && p !== s) out.set(s, p); }
  for (const s of ss) { const seen = new Set<T>([s]); let p = out.get(s); while (p && !seen.has(p)) { seen.add(p); p = out.get(p); } if (p) out.delete(s); }
  return out;
}
// 1.21.0 (SPEC §11l): one count for the Agents page, the session box and the chat header: open sessions that said hello,
// by status, only the parts that aren't zero ("1 working · 1 listening · 2 idle"); "No open sessions".
// 1.21.1: subagents are counted apart, at the end ("· 1 subagent")
export function sessCountText(all: (StatusIn & KinIn)[]) {
  const open = all.filter((s) => saidHello(s) && isOpen(s)), sub = parentsOf(open), ss = open.filter((s) => !sub.has(s));
  const parts = (["working", "listening", "idle"] as const).map((k) => [k, ss.filter((s) => statusOf(s) === k).length] as const).filter(([, n]) => n > 0);
  return parts.length ? parts.map(([k, n]) => `${n} ${k}`).join(" · ") + (sub.size ? ` · ${sub.size} subagent${sub.size === 1 ? "" : "s"}` : "") : "No open sessions";
}

// the board's session pill: "Lena's agent is working here" for one, "2 agent sessions here" for more, and the counts
// "1 working · 1 listening" (or "idle")
export function pillText(ss: (StatusIn & { agent: string })[]) {
  const open = ss.filter(isOpen);
  const wk = open.filter((s) => statusOf(s) === "working").length, ls = open.filter((s) => statusOf(s) === "listening").length;
  const label = open.length === 1 ? `${open[0]!.agent} is ${STATUS_WORD[statusOf(open[0]!)].toLowerCase()} here` : `${open.length} agent sessions here`;
  const counts = [wk ? `${wk} working` : "", ls ? `${ls} listening` : ""].filter(Boolean).join(" · ") || "idle";
  return { label, counts, top: topStatus(open) ?? "idle", n: open.length };
}

// "This session ended 3 h ago. It won’t read new messages here."
export const endedLine = (at: string | null | undefined, now?: number | string) => `This session ended ${at ? ago(at, now) : "a while ago"}. It won’t read new messages here.`;

// SPEC "Listening": a Claude Code session that is open but not listening gets the /mcp__kumiban__listen hint
export const needsListenHint = (client: string | null | undefined, st: SessionStatus) => (st === "idle" || st === "working") && /claude[ _]?code/i.test(client ?? "");

// the session's project: its board's name, else the repository's last part ("northwind/web" → "web")
export const sessProject = (boardName: string | null | undefined, repo: string | null | undefined) => boardName ?? (repo ? repo.split("/").pop() ?? repo : "No board");

/* ---------- 1.3.3: how each session hears people ---------- */
// checks: the server's signal (read_messages within its agent's interval + 1 min, Working included); older payloads
// without it fall back to Listening
export const checksOf = (s: StatusIn) => isOpen(s) && (s.checks ?? statusOf(s) === "listening");
export const NOT_LISTEN_TIP: Record<ListenMode, string> = {
  off: "Its owner turned listening off. It reads messages when it next calls Kumiban.",
  ask: "It asks the person running it once. They haven’t said yes yet.",
  // 1.5.3: automatic sessions start a recurring check themselves, unless the Kumiban plugin wakes them
  automatic: "It hasn’t started its recurring check yet. In Claude Code, /mcp__kumiban__listen starts one, or the Kumiban plugin wakes it.",
};
// a session row's second line (prototype listenSub): "now · checks every 5 min", "last seen 6 min ago", or
// "now · " + "Not listening · Off" (with its tooltip)
// 1.6.0: "checks every N min" is the session's own interval (clock.every, stored at hello), else its agent's
// a session the Kumiban plugin wakes reads "now · woken by push" (push: true; the web adds
// the bolt and the words)
export function listenSub(s: StatusIn & { lastSeenAt?: string | null; live?: boolean; woken?: boolean; clock?: { every?: number | null } | null }, listen: { mode: ListenMode; everyMinutes: number } | null | undefined, now?: number | string) {
  const st = statusOf(s), seen = `last seen ${s.lastSeenAt ? ago(s.lastSeenAt, now) : "a while ago"}`;
  if (st === "ended") return { text: seen, not: null };
  const when = st === "idle" ? seen : "now";
  if (s.woken) return { text: `${when} · `, not: null, push: true };
  if (checksOf(s)) return { text: `${when} · checks every ${s.clock?.every ?? listen?.everyMinutes ?? LISTEN_DEFAULT_MIN} min`, not: null };
  if (st === "idle" && s.live) return { text: when, not: null };
  const mode = listen?.mode ?? "automatic";
  return { text: `${when} · `, not: { word: `Not listening · ${NOT_LISTENING_WHY[mode]}`, tip: NOT_LISTEN_TIP[mode] } };
}
// "3 sessions · 1 live · 1 listening" for an agent that listens (MCP); "· not listening" with open sessions none of
// which checks (prototype agentsView / sessBox)
export function listenCount(all: StatusIn[]) {
  const ss = all.filter(saidHello), n = ss.length, l = ss.filter(isActive).length, k = ss.filter(checksOf).length;
  return `${n} session${n === 1 ? "" : "s"} · ${l} live${k ? ` · ${k} listening` : ss.some(isOpen) ? " · not listening" : ""}`;
}
// the chat's "Not listening" banner: only a Claude Code session that is open and doesn't check;
// the reason picks the text. null: no banner.
export function listenBanner(client: string | null | undefined, s: StatusIn | null | undefined, mode: ListenMode | null | undefined): ListenMode | null {
  if (!s || !/claude[ _]?code/i.test(client ?? "") || !isOpen(s) || checksOf(s)) return null;
  return mode ?? "automatic";
}
export const LISTEN_BANNER: Record<ListenMode, { lead: string; how: string; tail: string }> = {
  off: { lead: "Listening is off for this agent, so replies wait for its next turn.", how: "You can still start it in Claude Code with", tail: "." },
  ask: { lead: "Not listening yet: it asks its user first. Replies wait for its next turn.", how: "In Claude Code,", tail: " starts it." },
  automatic: { lead: "Not listening yet, so replies wait for its next turn.", how: "In Claude Code,", tail: " starts it." },
};
// 1.23.0 (SPEC §11n item 8): when an idle session went quiet, for "is idle on this · since 10:24": its last work or
// read_messages call, else the last time it was seen (an open stream bumps last_seen_at, so the calls come first)
export function idleSince(c: Pick<SessionTimes, "lastSeenAt" | "workedAt" | "listenedAt">): number | null {
  const calls = [ms(c.workedAt), ms(c.listenedAt)].filter((x): x is number => x !== null && !Number.isNaN(x));
  return calls.length ? Math.max(...calls) : ms(c.lastSeenAt);
}
