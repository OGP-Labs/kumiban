// SPDX-License-Identifier: FSL-1.1-MIT
// Agents (SPEC §6.0–6.2, "Connecting agents by address", "Sessions…", "Agent working status"): the directory,
// the Connect wizard (address + sign-in, or a token), Manage (permissions, instructions, boards, pause, rotate or
// disconnect, remove, sessions), and a card's Agents field. Agent text is always rendered as plain text.
import { cardHref } from "../integration/paths.ts";
import { IdLink } from "./components/id-link.tsx";
import { LoadError, Skeleton, useDelayedLoading } from "./loading.tsx";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { undoCopy } from "./lib/undo-copy.ts";
import { TOOL_GROUPS, TOOL_N, pluginCode, pluginRepo } from "./lib/agent-tools.ts";
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router";
import type { WorkspaceRef } from "../integration/types.ts";
import { ApiErr, errMsg } from "../integration/errors.ts";
import { useLoad } from "../integration/use-load.ts";
import { useNow } from "../integration/clock.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { undoToast, useToast } from "./components/toasts.tsx";
import { ConfirmDialog, Dialog } from "./components/dialogs.tsx";
import { Select } from "./components/inputs.tsx";
import type { UndoRef } from "./components/toasts.tsx";
import { useBoards, BoardDot } from "./boards.tsx";
import { useTitle } from "./system.tsx";
import { useSession } from "../integration/session.ts";
import "./agents.css";
import { useChat } from "./chat.tsx";
import { useLive } from "../integration/live.ts";
import { agentHref } from "../integration/paths.ts";
import { useAgentRef } from "../integration/short-routes.tsx";
import { ago as agoAt } from "./lib/activity-text.ts";
import { agentBoards, splitSessions, subagentOf } from "./lib/session-rows.ts";
import { CONNECTED_HINT, CONNECTED_WORD, PUSH_LINE, STARTING_LINE, STATUS_WORD, agentTop, connectedIdle, restatus, restatusAgent, idleSince, isOpen, sessCountText, sessProject, listenSub, saidHello, sessCount, statusOf } from "../../shared/session-status.ts";
import type { ListenMode } from "../../shared/session-status.ts";
import type { SessionClock, SessionStatus } from "../../shared/session-status.ts";
import { PushIcon, StDot, StLine } from "./chat.tsx";
import { AgentTabs, MemoryPage } from "./memory.tsx";
import { CostPage } from "./usage.tsx";
import { HowAgents } from "./how-agents.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { isStaff } from "../../shared/access.ts";
import { addCardAgent, createAgent, deleteAgent, deleteAgentCallback, deleteAgentPicture, disconnectAgent, loadAgent, loadAgentCallback, loadAgents, loadCardAgents, loadMcpAddress, releaseCardHold, releaseSessionHolds, removeCardAgent, rotateAgentCallback, rotateAgentToken, saveAgentCallback, saveAgentListen, testAgentCallback, updateAgent } from "../integration/agents.ts";
import { undoRemoval } from "../integration/undo.ts";
import { loadMembers } from "../integration/members.ts";
import { putAgentPicture } from "../integration/agents.ts";
import { dateTime, dayName, longDate, sinceTime } from "../../shared/dates.ts";
import { sessionTitle } from "../../shared/session-title.ts";
export { sessCount };

export interface Perms { create: boolean; move: boolean; edit: boolean; post: boolean; archive: boolean; lists?: boolean }
interface Session { id: string; parentId?: string | null; hello?: boolean; checks?: boolean; woken?: boolean; clock?: SessionClock | null; repo: string | null; branch: string | null; task: string | null; cwd: string | null; boardId: string | null; startedAt: string; lastSeenAt: string; live: boolean; state?: "live" | "idle" | "ended"; status?: SessionStatus; hint?: string; cards?: { cardId: string; ref: string; title: string }[]; working?: { cardId: string; ref: string; title: string }[] }
export interface AgentRow {
  id: string; name: string; initials: string; picture: string | null; client: string; clientLabel: string; slug?: string; auth: "token" | "oauth"; status: "pending" | "connected"; paused: boolean; online: boolean; presence?: "live" | "idle" | "offline"; top?: SessionStatus | null;
  owner: { id: string; name: string; initials: string; avatarColor: string } | null; mine: boolean; canManage: boolean; perms: Perms; boardScope: string[]; boardScopeAll: boolean; instructions: string | null; tokenLast4: string | null;
  lastSeenAt: string | null; connectedAt: string | null; createdAt: string; working: { cardId: string; ref: string; title: string; boardId: string; note: string | null; status?: SessionStatus; clock?: SessionClock | null } | null; sessions: Session[];
  capped: Capped | null;
  signinEndedAt?: string | null; // its sign-in was revoked and it hasn't signed in again
  listen?: { mode: ListenMode; everyMinutes: number }; // its owner's "Listen for messages"
  checks?: boolean; // 1.3.3: some open session checks its messages
  waiting?: boolean; // 1.4.0: it has an open question this person can see ("Waiting on a person")
}
// agents that use MCP listen; Custom (REST API) agents don't
export const usesListen = (a: Pick<AgentRow, "client">) => a.client !== "rest";
// "3 sessions · 1 live · 1 listening" (MCP agents), else the 1.3.0 count
const countOf = (a: AgentRow) => sessCountText(a.sessions); // 1.21.0: the same words as the chat header
// the spending limit its owner set where it runs stopped it; until is when it expects to carry on
export interface Capped { until: string | null; note: string | null }
// "18:08": the local time of resets_at
export const capTime = (c: Capped | null) => { if (!c?.until) return null; const d = new Date(c.until); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const CapChip = ({ c }: { c: Capped }) => { const w = capTime(c); return <span className="capchip"><i aria-hidden="true" />Spending limit{w ? ` · back ${w}` : ""}</span>; };
// v1.3.0 (prototype signEndChip): a c-bad chip "Sign-in ended · <time>" with the warning
// icon, and for its owner a separate Reconnect link that opens the connect guide for its client
// 1.20.0 (prototype SIGN_AGAIN, design update 2026-12-17): for its owner, "How to sign in again" with the client's steps;
// Claude Code with the plugin (a session woken by push) opens the Allow tab itself at its next call
const SIGN_AGAIN: Record<string, string> = {
  claude_code: "In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b>, choose <b>Authenticate</b>.",
  claude_code_plugin: "Use Claude Code as usual. Its next Kumiban call opens the <b>Allow</b> tab in your browser; click <b>Allow</b>.",
  cursor: "In Cursor Settings › MCP, click <b>Connect</b> next to kumiban.", codex: "Run <code>codex mcp login kumiban</code>.",
  gemini: "In Gemini CLI, type <code>/mcp auth kumiban</code>.", vscode: "In VS Code, click <b>Start</b> on the kumiban server, then <b>Allow</b>.",
  claude: "In Claude, open Settings › Connectors and click <b>Connect</b> on Kumiban.", chatgpt: "In ChatGPT, open Settings › Apps & Connectors and connect Kumiban again.",
};
const signAgainHow = (a: AgentRow) => SIGN_AGAIN[a.client === "claude_code" && a.sessions.some((s) => s.woken) ? "claude_code_plugin" : a.client]
  ?? `Open ${a.clientLabel} and sign in to Kumiban again from its MCP or connector settings.`;
const SignHow = ({ a }: { a: AgentRow }) => (a.mine ? <details className="signhow"><summary>How to sign in again</summary><p>{rich(signAgainHow(a))} Its cards, decisions and chat stay as they are.</p></details> : null);
const EndedChip = ({ a, how = true }: { a: AgentRow; how?: boolean }) => !a.signinEndedAt ? null : (<>
  <div className="row signend"><span className="chip c-bad" title={`${a.clientLabel} has to sign in again before it can call Kumiban. Its cards and decisions stay put.`}><Icon n="warn" size={13} />Sign-in ended · {agoAt(a.signinEndedAt)}</span>
    {a.mine && <Link className="lnk2" to={`${wsBase()}/agents?connect=${encodeURIComponent(a.client)}`}>Reconnect</Link>}</div>
  {how && <SignHow a={a} />}</>);
export const PERMS: [keyof Perms, string][] = [["create", "Create cards"], ["move", "Move cards"], ["edit", "Edit cards and checklists"], ["post", "Comment and send messages"], ["archive", "Archive cards"], ["lists", "Edit lists and labels"]];
// the one time wording: "just now", "14 min ago", "3 h ago", then a date
const ago = (iso: string | null) => (iso ? agoAt(iso) : "never");

/* ---------- the clients the wizard knows (docs/connect-your-agent.md; prototype urlGuide, guide, GUIDE_GROUPS) ---------- */
// Step text holds <code> and <b> from these constants only (never user text); rich() turns them into elements.
interface UrlGuide { steps: [string, string]; file: string; code: (u: string) => string }
interface TokGuide { steps: string[]; file: string; code: (u: string, t: string, rest: string) => string; file2?: string; code2?: (u: string) => string; codeAt?: number; test: string | null; tip?: string }
interface Client { k: string; label: string; ini: string; desc: string; url: UrlGuide | null; tok: TokGuide; signIn?: boolean }
const json = (o: unknown) => JSON.stringify(o, null, 2);
const T0 = "<your token>";
export const CLIENTS: Client[] = [
  { k: "claude_code", label: "Claude Code", ini: "CC", desc: "Anthropic’s coding agent",
    url: { steps: ["Run this once, in any folder. It works in every project:", "In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>."], file: "Terminal", code: (u) => `claude mcp add --scope user --transport http kumiban ${u}` },
    tok: { steps: ["Run this once, in any folder. It works in every project:", "Start Claude Code and type <code>/mcp</code>. <b>kumiban</b> should show as connected."], file: "Terminal", code: (u, t) => `claude mcp add --scope user --transport http kumiban ${u} \\\n  --header "Authorization: Bearer ${t}"`, test: "What are my Kumiban cards?", tip: "Add a line to your CLAUDE.md: “When a choice is a person’s call, ask in Kumiban with ask_person instead of guessing.”" } },
  { k: "cursor", label: "Cursor", ini: "CU", desc: "AI code editor",
    url: { steps: ["Add Kumiban to <code>~/.cursor/mcp.json</code>:", "Open Cursor Settings → MCP and click <b>Connect</b> next to kumiban."], file: "~/.cursor/mcp.json", code: (u) => `{\n  "mcpServers": {\n    "kumiban": { "url": "${u}" }\n  }\n}` },
    tok: { steps: ["Add Kumiban to <code>~/.cursor/mcp.json</code> (all projects) or <code>.cursor/mcp.json</code> (one project):", "Open Cursor Settings → MCP. <b>kumiban</b> should show a green dot."], file: "~/.cursor/mcp.json", code: (u, t) => json({ mcpServers: { kumiban: { url: u, headers: { Authorization: `Bearer ${t}` } } } }), test: "List my Kumiban cards", tip: "Add a project rule: “When a choice is a person’s call, ask in Kumiban with ask_person.”" } },
  { k: "codex", label: "Codex", ini: "CX", desc: "OpenAI · CLI, IDE and desktop app",
    url: { steps: ["Add Kumiban to <code>~/.codex/config.toml</code>:", "Run <code>codex mcp login kumiban</code>."], file: "~/.codex/config.toml", code: (u) => `[mcp_servers.kumiban]\nurl = "${u}"` },
    tok: { steps: ["Save the token in your shell profile (for example <code>~/.zshrc</code>):", "Add Kumiban to <code>~/.codex/config.toml</code>. The Codex CLI, the IDE extension and the ChatGPT desktop app share this file:", "Start Codex and type <code>/mcp</code> to check it’s connected."], file: "~/.zshrc", code: (_u, t) => `export KUMIBAN_TOKEN="${t}"`, file2: "~/.codex/config.toml", code2: (u) => `[mcp_servers.kumiban]\nurl = "${u}"\nbearer_token_env_var = "KUMIBAN_TOKEN"`, test: "Which Kumiban cards am I on?", tip: "Add to AGENTS.md: “When a choice is a person’s call, ask in Kumiban with ask_person.”" } },
  { k: "vscode", label: "VS Code (Copilot)", ini: "VS", desc: "GitHub Copilot agent mode",
    url: { steps: ["Create <code>.vscode/mcp.json</code> in your project:", "Click <b>Start</b> above the server, then <b>Allow</b> when VS Code asks to sign in."], file: ".vscode/mcp.json", code: (u) => `{\n  "servers": {\n    "kumiban": { "type": "http", "url": "${u}" }\n  }\n}` },
    tok: { steps: ["Create <code>.vscode/mcp.json</code> in your project. VS Code asks for the token the first time, so it never sits in the file:", "Click <b>Start</b> above the server in the file, then paste your token when asked.", "Open Copilot Chat in <b>Agent</b> mode. The Kumiban tools are listed under Tools."], file: ".vscode/mcp.json", code: (u) => `{\n  "inputs": [\n    { "type": "promptString", "id": "kumiban-token",\n      "description": "Kumiban agent token", "password": true }\n  ],\n  "servers": {\n    "kumiban": {\n      "type": "http",\n      "url": "${u}",\n      "headers": { "Authorization": "Bearer \${input:kumiban-token}" }\n    }\n  }\n}`, test: "What are my Kumiban cards?" } },
  { k: "windsurf", label: "Windsurf", ini: "WS", desc: "Codeium’s AI editor",
    url: { steps: ["Add Kumiban to <code>~/.codeium/windsurf/mcp_config.json</code>:", "Open Windsurf Settings → MCP, refresh, and sign in when asked."], file: "mcp_config.json", code: (u) => `{\n  "mcpServers": {\n    "kumiban": { "serverUrl": "${u}" }\n  }\n}` },
    tok: { steps: ["Add Kumiban to <code>~/.codeium/windsurf/mcp_config.json</code>:", "Open Windsurf Settings → MCP and refresh. <b>kumiban</b> should show as connected."], file: "mcp_config.json", code: (u, t) => json({ mcpServers: { kumiban: { serverUrl: u, headers: { Authorization: `Bearer ${t}` } } } }), test: "List my Kumiban cards" } },
  { k: "gemini", label: "Gemini CLI", ini: "GE", desc: "Google’s terminal agent",
    url: { steps: ["Add Kumiban to <code>~/.gemini/settings.json</code>:", "Start Gemini CLI and run <code>/mcp auth kumiban</code>."], file: "~/.gemini/settings.json", code: (u) => `{\n  "mcpServers": {\n    "kumiban": { "httpUrl": "${u}" }\n  }\n}` },
    tok: { steps: ["Add Kumiban to <code>~/.gemini/settings.json</code>:", "Start Gemini CLI and type <code>/mcp</code> to check it’s connected."], file: "~/.gemini/settings.json", code: (u, t) => `{\n  "mcpServers": {\n    "kumiban": {\n      "httpUrl": "${u}",\n      "headers": { "Authorization": "Bearer ${t}" }\n    }\n  }\n}`, test: "Show my Kumiban cards" } },
  { k: "claude", label: "Claude (web & desktop)", ini: "CL", desc: "claude.ai and the Claude apps", signIn: true,
    url: { steps: ["In Claude, open <b>Settings → Connectors → Add custom connector</b>.", "Name it <b>Kumiban</b>, paste the address and click <b>Connect</b>."], file: "Address", code: (u) => u },
    tok: { steps: [], file: "Server URL", code: (u) => u, test: "What’s waiting on me in Kumiban?" } },
  { k: "chatgpt", label: "ChatGPT", ini: "GP", desc: "chatgpt.com", signIn: true,
    url: { steps: ["In ChatGPT, open <b>Settings → Apps & Connectors → Create</b> (developer mode on).", "Paste the address, choose <b>OAuth</b> and click <b>Create</b>."], file: "Address", code: (u) => u },
    tok: { steps: [], file: "Server URL", code: (u) => u, test: "What’s waiting on me in Kumiban?" } },
  { k: "mcp_other", label: "Other MCP client", ini: "MC", desc: "Anything that speaks MCP",
    url: { steps: ["Add a remote MCP server (Streamable HTTP) with this address:", "If your client supports MCP sign-in, it opens your browser. If not, use a token instead (below)."], file: "Address", code: (u) => u },
    tok: { steps: ["Add a remote MCP server (Streamable HTTP) with this URL and header. If your client supports OAuth, you can sign in with Kumiban instead of using the header."], file: "Remote MCP server", code: (u, t) => `URL:     ${u}\nHeader:  Authorization: Bearer ${t}`, test: "List my Kumiban cards" } },
  { k: "rest", label: "Custom (REST API)", ini: "{}", desc: "Scripts, CI jobs, n8n, your own agent", url: null,
    tok: { steps: ["Call the REST API with the token. Ask a person, then get the answer by polling or with a webhook:"], file: "REST API", code: (_u, t, rest) => `# Who am I (checks the token)\ncurl -H "Authorization: Bearer ${t}" \\\n  ${rest}/me\n\n# Cards this agent is on\ncurl -H "Authorization: Bearer ${t}" \\\n  ${rest}/me/cards\n\n# Ask a person (returns a decision id)\ncurl -X POST -H "Authorization: Bearer ${t}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"card_id":"PAY-142","question":"…","options":[{"label":"A"},{"label":"B"}]}' \\\n  ${rest}/decisions\n\n# Get the answer: GET /decisions/{id}, or set a callback URL\n# in this agent's settings to be told when something needs it.`, test: null, tip: "Works for scripts, CI jobs, n8n or Zapier, and agents you build yourself." } },
];
const clientOf = (k: string) => CLIENTS.find((c) => c.k === k) ?? CLIENTS.find((c) => c.k === "mcp_other")!;
// the sign-in tiles (prototype URL_CLIENTS) and the token tiles in their groups (GUIDE_GROUPS)
const URL_CLIENTS = CLIENTS.filter((c) => c.url);
const TOKEN_GROUPS: [string, string, string[]][] = [["Coding agents", "Run in your terminal or editor and work on code", ["claude_code", "codex", "cursor", "vscode", "gemini"]], ["Chat assistants", "Work with you while you chat", ["claude", "chatgpt"]], ["Anything else", "Other tools and your own code", ["mcp_other", "rest"]]];
// the setup snippet for one agent (prototype snippet): its token guide, or for a signed-in agent its address guide
export function setupSnippet(k: string, auth: "token" | "oauth", u: string, t: string, rest: string) {
  const c = clientOf(k);
  if (auth === "oauth" && c.url) return { file: c.url.file, code: c.url.code(u) };
  return { file: c.tok.file, code: c.tok.code(u, t, rest) + (c.tok.code2 ? `\n\n${c.tok.code2(u)}` : "") };
}
const rich = (s: string) => s.split(/(<code>.*?<\/code>|<b>.*?<\/b>)/).map((p, i) => p.startsWith("<code>") ? <code key={i}>{p.slice(6, -7)}</code> : p.startsWith("<b>") ? <b key={i}>{p.slice(3, -4)}</b> : p);
// prototype auth.js INSTR_PH
const INSTR_PH = "e.g. Ask a person before schema changes, new infrastructure or anything customer-facing.\nLink the pull request in a comment when you finish a card.\nWrite comments in English.";

function Copy({ text, label = "Copy", ghost, icon }: { text: string; label?: string; ghost?: boolean; icon?: boolean }) {
  const toast = useToast();
  return <button type="button" className={`btn sm${ghost ? " ghost" : ""}${icon ? " cp" : ""}`} onClick={() => void navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Couldn't copy. Select the text instead."))}>{icon && <Icon n="copy" size={14} />}{label}</button>;
}
function Snippet({ text, label }: { text: string; label: string }) {
  return <div className="snip"><pre aria-label={label} tabIndex={0}>{text}</pre><Copy text={text} /></div>;
}
function AgentAv({ a, size = 32 }: { a: { initials: string; name: string; picture?: string | null }; size?: number }) {
  return <span className="agav" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">{a.picture ? <img className="agpic" src={a.picture} alt="" /> : a.initials}</span>;
}
// the Agents page and Manage: prototype .ag (here .av.agent) at s30 and s56
function AgAv({ a, size }: { a: { initials: string; picture?: string | null }; size: 30 | 56 }) {
  return <span className={`av agent s${size}`} aria-hidden="true">{a.picture ? <img className="agpic" src={a.picture} alt="" /> : a.initials}</span>;
}
// prototype stateLabel: Not connected, Paused, Waiting on a person, Working, Idle. 1.6.0: Working or Listening
// is the busiest of its sessions' statuses (agentTop), the same rule as the session rows below it
export function Status({ a }: { a: Pick<AgentRow, "paused" | "status" | "sessions"> & { waiting?: boolean } }) {
  const top = agentTop(a.sessions);
  const [cls, txt] = a.paused ? ["paused", "Paused"] : a.status === "pending" ? ["pending", "Not connected"] : a.waiting ? ["waiting", "Waiting on a person"] : top === "working" || top === "listening" ? ["on", STATUS_WORD[top]] : ["off", "Idle"];
  return <span className={`agst ${cls}`}><i aria-hidden="true" />{txt}</span>;
}

/* ---------- one session row: the Agents page and Manage › Sessions share it ---------- */
// Live and idle sessions first; ended ones fold into one "N ended" row that opens to show them (closed at first).
// a session that hasn't said hello shows as Starting, "No repository yet · Shows once it says
// hello", isn't counted, and drops off after about an hour (the server's shownSession).
// staff: workspace owners and admins, who get Release on an open session that holds cards
// 1.21.1 (prototype sessRow, SPEC §11l): a subagent row (`parent` is its open parent session) is indented under it with a
// dashed rule and "↳ Subagent of <branch>"; the tooltip names the parent's branch and task
function SessionRow({ a, s, parent, staff, onChanged }: { a: AgentRow; s: Session; parent?: Session; staff?: boolean; onChanged?: () => void }) {
  const { boards } = useBoards();
  const chat = useChat(), toast = useToast();
  const [busy, setBusy] = useState(false);
  const b = (boards ?? []).find((x) => x.id === s.boardId);
  // v1.3.0: the status dot and word, and what it means for a reply (plus last seen when quiet)
  const st = statusOf(s), cards = s.cards ?? s.working ?? [];
  // connected (its stream is open) but not checking its inbox: "Connected · not checking messages"
  const conn = connectedIdle(s);
  // prototype listenSub: the second line says how it hears people
  const release = async () => {
    setBusy(true);
    try {
      const refs = (await releaseSessionHolds<{ released: { ref: string }[] }>(a.id, s.id)).released.map((r) => r.ref);
      toast(refs.length > 1 ? `${refs.join(", ")} released. Another session can pick them up.` : refs.length ? `${refs[0]} released. Another session can pick it up.` : "Released. Another session can pick the cards up.");
      onChanged?.();
    } catch (e) { toast(errMsg(e, "Couldn't release the cards.")); }
    setBusy(false);
  };
  const sub = usesListen(a) ? listenSub(s, a.listen) : { text: st === "idle" || st === "ended" ? `last seen ${ago(s.lastSeenAt)}` : "now", not: null };
  const pb = parent ? (boards ?? []).find((x) => x.id === parent.boardId)?.name : null;
  // 1.22.0 (SPEC §11m.13): a session the plugin wakes reads "Listening · ⚡ Woken when something arrives"
  const pushed = !conn && "push" in sub && !!sub.push && st === "listening";
  return (<li className={parent ? "ssub" : undefined}>
    <span className="agsst">{parent && <span className="subtag" title={`Started by ${[parent.branch, parent.task].filter(Boolean).join(" · ") || sessProject(pb, parent.repo)}`}>↳ Subagent of {subagentOf(parent, pb)}</span>}{conn ? <span className="stline"><StDot st="idle" /><b>{CONNECTED_WORD}</b><span className="sthint">· {CONNECTED_HINT}</span></span> : pushed ? <span className="stline"><StDot st={st} /><b>{STATUS_WORD[st]}</b><span className="sthint">· <PushMark /></span></span> : <StLine st={st} />}<span className="t1 muted">{pushed ? sub.text.replace(/ · $/, "") : sub.text}{sub.not && <span className="nolisten" title={sub.not.tip}>{sub.not.word}</span>}</span></span>
    {/* 1.19.1: the prototype's .srow cells (status · board and repository · card · actions), one grid for every row */}
    <span className="agssm hide-m">{b ? <IdLink kind="board" id={b.id} className="ctxlink">{b.name}</IdLink> : <span className="t1 muted">No board linked</span>}
      {/* the repository from hello, branch on hover; "No repository" only while it hasn't said hello */}
      {s.repo ? <span className="code ell" title={s.branch ? `Branch ${s.branch}` : undefined}>{s.repo}</span> : <span className="t1 muted">No repository</span>}</span>
    {/* 1.23.0 (SPEC §11n item 2): the card cell is the title cell (prototype .sttl): the session's title (task, else card),
        then "Working on PAY-12 · PAY-13" or "No card"; a session with neither keeps the card line alone */}
    {(() => { const working = cards.length ? <span className="t1">Working on {cards.map((k, i) => <Fragment key={k.cardId}>{i > 0 && " · "}<Link to={cardHref(k.ref)} title={k.title}>{k.ref}</Link></Fragment>)}</span> : <span className="t1 muted">No card</span>;
      const ti = sessionTitle({ task: s.task, cards });
      return ti ? <span className="agssc sttl"><b className="t2 ell" title={ti}>{ti}</b><span className="ell">{working}</span></span> : <span className="agssc">{working}</span>; })()}
    {/* opens this session's own chat (read-only history once it has ended); Release before it (prototype releaseSess) */}
    <span className="row srowacts">
      {staff && cards.length > 0 && isOpen(s) && <button type="button" className="btn sm ghost" disabled={busy} title={`Free ${cards.length > 1 ? "these cards" : "this card"} so another session or agent can work on ${cards.length > 1 ? "them" : "it"}`} onClick={() => void release()}>Release</button>}
      <button type="button" className="btn sm" aria-label={`Message this session of ${a.name}`} onClick={() => chat.show(a.id, undefined, s.id)}><Icon n="chat" size={15} />Message</button>
    </span>
  </li>);
}
// prototype listenSub: a session the Kumiban plugin wakes
export const PUSH_TIP = "The Kumiban plugin for Claude Code wakes this session when something arrives";
const PushMark = () => <span className="pushl" title={PUSH_TIP}><PushIcon />{PUSH_LINE}</span>;

function SessionList({ a, flat, staff, onChanged }: { a: AgentRow; flat?: boolean; staff?: boolean; onChanged?: () => void }) {
  const [showEnded, setShowEnded] = useState(false);
  const [showStart, setShowStart] = useState(false);
  // sessions that haven't said hello fold into "N starting", above "N ended"
  const { open, ended, parent } = splitSessions(a.sessions.filter(saidHello));
  const starting = a.sessions.filter((s) => !saidHello(s) && isOpen(s));
  return (<>{!flat && <p className="agshelp t1 muted">A session is one running copy of {a.name}: a window, a restart or a subagent. It has no permissions of its own; the agent’s apply.</p>}
  <ul className={`agss${flat ? " flat" : ""}`} aria-label={`Sessions of ${a.name}`}>
    {open.map((s) => <SessionRow key={s.id} a={a} s={s} parent={parent.get(s)} staff={staff} onChanged={onChanged} />)}
    {starting.length > 0 && <li className="agssend"><button type="button" className="agsn" aria-expanded={showStart} onClick={() => setShowStart((v) => !v)}><StDot st="idle" />{starting.length} starting<Icon n="chev" size={13} /></button><span className="t1 muted">{showStart ? "Hide" : "Show"} sessions that haven’t connected yet</span></li>}
    {showStart && starting.map((s) => <StartingRow key={s.id} s={s} />)}
    {ended.length > 0 && <li className="agssend"><button type="button" className="agsn" aria-expanded={showEnded} onClick={() => setShowEnded((v) => !v)}><StDot st="ended" />{ended.length} ended<Icon n="chev" size={13} /></button><span className="t1 muted">{showEnded ? "Hide" : "Show"} sessions that closed</span></li>}
    {showEnded && ended.map((s) => <SessionRow key={s.id} a={a} s={s} />)}
  </ul>{flat && <span className="sample">A session is one running copy of {a.name} (a window, a restart or a subagent). It has no permissions of its own. A session that runs subagents can work on several cards at once.</span>}</>);
}
// a session that hasn't said hello: Starting, "No repository yet · Shows once it says hello"
const StartingRow = ({ s }: { s: Session }) => (<li><span className="agsst"><span className="stline"><StDot st="idle" /><b>Starting</b></span><span className="t1 muted">{statusOf(s) === "idle" ? `last seen ${ago(s.lastSeenAt)}` : "now"}</span></span><span className="agssm"><span className="t1 muted">{STARTING_LINE}</span></span></li>);

/* ---------- routes under /app/agents ---------- */
export function AgentsPage({ ws }: { ws: WorkspaceRef }) {
  return (
    <Routes>
      <Route index element={<Directory ws={ws} />} />
      <Route path="memory" element={<MemoryPage ws={ws} />} />
      {ws.role !== "guest" && <Route path="cost" element={<CostPage ws={ws} />} />}
      <Route path=":id" element={<Manage ws={ws} />} />
    </Routes>
  );
}

function useAgents(ws: WorkspaceRef) {
  const { data: raw, reload, failed } = useLoad(() => loadAgents<{ agents: AgentRow[]; canConnect: boolean; address: string; now?: string }>(ws.id), [ws.id]);
  // 1.6.0: every status worked out again on a tick from the raw times, so it never goes stale
  const now = useNow(raw?.now);
  const data = useMemo(() => raw && { ...raw, agents: raw.agents.map((a) => restatusAgent(a, now)) }, [raw, now]);
  return { data, load: reload, failed }; // a failed first load: the error with Try again
}

function Directory({ ws }: { ws: WorkspaceRef }) {
  useTitle("Agents");
  const { data, load, failed } = useAgents(ws);
  const phase = useDelayedLoading(!data && !failed);
  const { boards } = useBoards();
  const chat = useChat();
  useLive((e) => e.type === "agents" || e.type === "boards", () => { void load(); });
  const [q, setQ] = useSearchParams();
  const [find, setFind] = useState("");
  const [who, setWho] = useState<"all" | "mine">("all");
  const [how, setHow] = useState(false); // v1.3.0: "How agents work here"
  // 1.2.1: an agent row opens to one row per session (one agent signed in once can run several sessions)
  const [openRows, setOpenRows] = useState<Set<string>>(() => new Set());
  const flip = (id: string) => setOpenRows((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const connect = q.get("connect");
  const open = () => { q.set("connect", "1"); setQ(q); };
  const close = () => { q.delete("connect"); setQ(q, { replace: true }); void load(); };
  const shown = (data?.agents ?? []).filter((a) => (who === "all" || a.mine) && (a.name + " " + (a.owner?.name ?? "")).toLowerCase().includes(find.trim().toLowerCase()));
  // SPEC "Agents": a table with agent + client, owner and the boards it works on (its sessions' boards and the card it's on now)
  const worksOn = (a: AgentRow) => agentBoards([a.working?.boardId, ...a.sessions.map((x) => x.boardId)], boards ?? []);
  // prototype agentsView(): eyebrow, title and line; the address box (layer p10); search + All/Mine; the table in a box
  return (<>
    <div className="row wrap aghead">
      <div><div className="eyebrow">{ws.name}</div><h1>Agents</h1><p className="t2 muted">Everyone's agents in this workspace. Message any of them to ask what they're doing.{ws.role !== "guest" && <> <button type="button" className="lnk2" aria-haspopup="dialog" onClick={() => setHow(true)}>How agents work here</button></>}</p>
        {ws.role !== "guest" && <AgentTabs on="agents" />}</div>
      {ws.role !== "guest" && <HowAgents open={how} onClose={() => setHow(false)} wsName={ws.name} />}
      {data?.canConnect && <button type="button" className="btn" onClick={open}><Icon n="plus" size={15} />Connect your agent</button>}
    </div>
    {data?.canConnect && <AddressBox ws={ws} address={data.address} onConnect={open} />}
    {data && (
      <div className="row wrap">
        <input className="in agfind" placeholder="Find an agent or owner" aria-label="Find an agent" value={find} onChange={(e) => setFind(e.target.value)} />
        <div className="seg" role="group" aria-label="Show">
          {(["all", "mine"] as const).map((k) => <button key={k} type="button" className={who === k ? "on" : ""} aria-pressed={who === k} onClick={() => setWho(k)}>{k === "all" ? `All · ${data.agents.length}` : "Mine"}</button>)}
        </div>
      </div>
    )}
    {phase !== "done" ? <Skeleton kind="agents" phase={phase} /> : !data ? <LoadError kind="agents" onRetry={() => void load()} /> : (
      <div className="box agbox">
        {shown.length > 0 && <table className="agtbl" aria-label="Agents"><thead><tr><th>Agent</th><th>Owner</th><th>Boards</th><th><span className="sr">Actions</span></th></tr></thead><tbody>
          {shown.map((a) => { const bs = worksOn(a); return (
            <Fragment key={a.id}><tr>
              <td><div className="row"><AgAv a={a} size={30} /><div className="agmain"><b>{a.name}</b><span className="t1 muted">{a.clientLabel}</span><EndedChip a={a} />
                {a.sessions.length > 0 && <button type="button" className="agsn" aria-expanded={openRows.has(a.id)} aria-controls={`agss-${a.id}`} onClick={() => flip(a.id)}>{countOf(a)}<Icon n="chev" size={13} /></button>}
                {/* prototype agentsView order: client, sign-in ended, the session count, then the cap chip */}{a.capped && <CapChip c={a.capped} />}</div></div></td>
              <td><div className="row agown">{a.owner ? <><Avatar u={{ initials: a.owner.initials, avatarColor: a.owner.avatarColor, name: a.owner.name, picture: null }} size={22} />{a.owner.name}</> : "—"}</div></td>
              <td><div className="row wrap agbs">{bs.slice(0, 3).map((b) => <IdLink key={b.id} kind="board" id={b.id} className="chip c-n">{b.name}</IdLink>)}{bs.length > 3 && <span className="t1 muted">+{bs.length - 3}</span>}</div></td>
              <td className="agacts"><div className="row"><button type="button" className="btn sm" onClick={() => chat.show(a.id)}><Icon n="chat" size={15} />Message</button>{/* prototype agentsView: Manage only for people who can manage; a hidden placeholder keeps the column for everyone else */}
                {a.canManage ? <Link className="btn sm" to={agentHref(a)}>Manage</Link> : <span className="btn sm agph" aria-hidden="true">Manage</span>}</div></td>
            </tr>
            {openRows.has(a.id) && <tr className="agssrow" id={`agss-${a.id}`}><td colSpan={4}><SessionList a={a} staff={isStaff(ws.role)} onChanged={() => void load()} /></td></tr>}
            </Fragment>); })}
        </tbody></table>}
        {data.agents.length === 0 ? (
          <div className="estate"><span className="eico"><Icon n="agent" size={20} /></span><b>No agents yet</b>
            <p>Connect Claude Code, Cursor or any MCP client. It works on cards next to your team and asks when it needs a decision.</p>
            {data.canConnect && <button type="button" className="btn pri" onClick={open}><Icon n="plus" size={15} />Connect an agent</button>}
          </div>
        ) : shown.length === 0 && (find.trim()
          ? <div className="estate"><span className="eico"><Icon n="search" size={20} /></span><b>No agent matches “{find.trim()}”</b><p>Search looks at agent names and their owners.</p><button type="button" className="btn sm" onClick={() => setFind("")}>Clear search</button></div>
          : <div className="estate"><span className="eico"><Icon n="agent" size={20} /></span><b>You haven’t connected an agent yet</b><p>Connect Claude Code, Cursor or any MCP client. It works on cards next to your team and asks you when it needs a decision.</p>
            {data.canConnect && <button type="button" className="btn pri" onClick={open}><Icon n="plus" size={15} />Connect an agent</button>}</div>)}
      </div>
    )}
    {connect && <ConnectWizard ws={ws} initial={connect === "1" ? null : connect} onClose={close} />}
  </>);
}

/* ---------- Connect Claude Code: with the plugin, direct entry, another workspace (SPEC §11o item 6) ---------- */
// One choice above the steps, on the Agents page address box and in the connect wizard. Only one of the plugin or the
// direct entry goes on a machine; the steps never tell people to undo a step they just did.
type CcWay = "plugin" | "direct" | "ws2";
const CC_WAYS: [CcWay, string][] = [["plugin", "With the plugin"], ["direct", "Direct entry"], ["ws2", "Another workspace"]];
export const wsShort = (ws: { slug?: string; name: string }) => (ws.slug || ws.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 16) || "team";
function CcStep({ n, children, code, label = "Terminal" }: { n: number; children: ReactNode; code?: string; label?: string }) {
  return <li><span className="gn">{n}</span><div className="grow stack" style={{ gap: 8 }}><span className="t2">{children}</span>
    {code && <div className="stack" style={{ gap: 6 }}><span className="t1 muted mono">{label}</span><div className="code"><pre className="diff mono" tabIndex={0} aria-label={`${label}: step ${n}`}>{code}</pre><Copy text={code} icon /></div></div>}</div></li>;
}
function CcGuide({ ws, address }: { ws: WorkspaceRef; address: string }) {
  const { me } = useSession();
  const [way, setWay] = useState<CcWay>("plugin");
  const short = wsShort(ws), name = <b>{ws.name}</b>;
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (i: number) => { const k = CC_WAYS[(i + CC_WAYS.length) % CC_WAYS.length]!; setWay(k[0]); tabs.current[CC_WAYS.indexOf(k)]?.focus(); };
  return (
    <div className="ccguide stack" style={{ gap: "var(--s-md)" }}>
      <div className="seg ccway" role="tablist" aria-label="How to connect">{CC_WAYS.map(([k, l], i) => <button key={k} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" aria-selected={way === k} tabIndex={way === k ? 0 : -1} className={way === k ? "on" : ""} onClick={() => setWay(k)}
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); go(i + 1); } else if (e.key === "ArrowLeft") { e.preventDefault(); go(i - 1); } }}>{l}{k === "plugin" && <span className="t1 muted"> · recommended</span>}</button>)}</div>
      {way === "plugin" && <><ol className="gsteps">
        <CcStep n={1} code={pluginCode(me?.config.sourceUrl ?? "")} label="Claude Code">Install the Kumiban plugin. It wakes a session the moment something arrives, and every session on this machine shares one sign-in.</CcStep>
        <CcStep n={2}>Turn on auto-update: type <code>/plugin</code>, open <b>Marketplaces</b>, pick <b>kumiban</b> and choose <b>Enable auto-update</b>. A session that’s already running keeps the old plugin until you restart it.</CcStep>
        <CcStep n={3}>Restart Claude Code. The first session that needs Kumiban opens the sign-in page; pick {name} there.</CcStep></ol>
        <p className="t1 muted ccnote">Added the direct entry before? The plugin replaces it. Remove it so the tools aren’t there twice: <code className="mono">claude mcp remove --scope user kumiban</code></p></>}
      {way === "direct" && <><ol className="gsteps">
        <CcStep n={1} code={`claude mcp add --scope user --transport http kumiban ${address}`}>Run this once, in any folder. It works in every folder on this machine:</CcStep>
        <CcStep n={2}>In Claude Code, type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b>. Pick {name} on the sign-in page.</CcStep></ol>
        <p className="t1 muted ccnote">Nothing wakes a session this way; it checks for messages every few minutes. The plugin wakes it at once.</p></>}
      {way === "ws2" && <ol className="gsteps">
        <CcStep n={1} code={`claude mcp add --scope project --transport http kumiban-${short} ${address}`}>Each sign-in belongs to one workspace. Give {name} its own folder, and add an entry with a name of its own there:</CcStep>
        <CcStep n={2} code={`{\n  "enabledPlugins": { "kumiban@kumiban": false }\n}`} label=".claude/settings.json">Keep the plugin out of that folder, in <code>.claude/settings.json</code> (or <code>settings.local.json</code> to keep it to yourself):</CcStep>
        <CcStep n={3}>Start Claude Code in that folder and approve the server. Type <code>/mcp</code>, pick <b>kumiban-{short}</b>, choose <b>Authenticate</b> and pick {name}.</CcStep></ol>}
    </div>
  );
}

/* ---------- Kumiban's address, straight away above the list (SPEC "Connecting agents") ---------- */
// The address comes from the server (APP_URL), never from the page's own location. Prototype layer p10 .addrbox.
// 1.21.9: it arrives with the agent list (GET /agents), so the box paints with the table and never pushes it down.
function AddressBox({ ws, address, onConnect }: { ws: WorkspaceRef; address: string; onConnect: () => void }) {
  return (
    <section className="box stack addrbox" aria-labelledby="addr-h">
      <div className="row wrap"><b id="addr-h" className="grow t2">Kumiban’s address</b><span className="t1 muted">The same for every workspace</span></div>
      <div className="snip"><code>{address}</code><Copy text={address} ghost /></div>
      <b className="t1">Claude Code</b>
      <CcGuide ws={ws} address={address} />
      <span className="t1 muted">Other agents (Cursor, Codex, ChatGPT…): <button type="button" className="lnk2" onClick={onConnect}>Connect an agent</button></span>
    </section>
  );
}


/* ---------- Connect wizard ---------- */
// Sign-in (prototype connUrlView): 1 · Choose › 2 · Connect. Token (prototype setAgents steps 0-2): 1 · Pick › 2 · Set up
// (name, owner, boards, permissions, instructions) › 3 · Connect (the token once, the client's steps, the live box).
// `rotated` opens straight on 3 · Connect for an agent whose token was just rotated (Manage › Show the setup guide).
type Step = "pick" | "url" | "tpick" | "tset" | "tconn";
interface Member { id: string; name: string; role: string }
function ConnectWizard({ ws, initial, rotated, onClose }: { ws: WorkspaceRef; initial: string | null; rotated?: { agent: AgentRow; token: string }; onClose: () => void }) {
  const { boards } = useBoards();
  const toast = useToast();
  const { me } = useSession();
  const staff = isStaff(ws.role);
  const known = initial && URL_CLIENTS.some((c) => c.k === initial) ? initial : null;
  const [client, setClient] = useState(rotated?.agent.client ?? known ?? "claude_code");
  const [board, setBoard] = useState("");
  const [step, setStep] = useState<Step>(rotated ? "tconn" : known ? "url" : "pick");
  const [made, setMade] = useState<{ agent: AgentRow; token: string } | null>(rotated ?? null);
  const [connected, setConnected] = useState<AgentRow | null>(null);
  const [busy, setBusy] = useState(false);
  const firstName = me?.user.name.trim().split(/\s+/)[0] ?? "";
  const [f, setF] = useState({ name: "", owner: me?.user.id ?? "", scope: [] as string[], perms: { create: true, move: true, edit: true, post: true, archive: false, lists: true } as Perms, instructions: "" });
  const since = useRef(Date.now());
  const c = clientOf(client);
  const { data: addr, failed: addrFailed, reload: addrReload } = useLoad(() => loadMcpAddress<{ address: string; workspaceAddress: string; rest: string }>(ws.id), [ws.id]);
  const { data: people } = useLoad(() => (staff ? loadMembers<{ members: Member[] }>(ws.id) : Promise.resolve({ members: [] as Member[] })), [ws.id, staff]);
  const owners = staff ? (people?.members ?? []).filter((m) => m.role !== "guest") : me ? [{ id: me.user.id, name: me.user.name, role: ws.role }] : [];
  // live: the server sends an `agents` event when this person's agent of this client signs in (Allow) or the token
  // agent makes its first call; the wizard then reads the agents once
  const look = useRef(() => {});
  look.current = () => {
    if ((step !== "url" && step !== "tconn") || connected) return;
    loadAgents<{ agents: AgentRow[] }>(ws.id).then((r) => {
      const fresh = (a: AgentRow) => !!a.lastSeenAt && Date.parse(a.lastSeenAt) >= since.current - 5000;
      const hit = r.agents.find((a) => made ? a.id === made.agent.id && (rotated ? fresh(a) : a.status === "connected")
        : a.mine && a.client === client && a.auth === "oauth" && !!a.connectedAt && Date.parse(a.connectedAt) >= since.current - 5000);
      if (hit) setConnected(hit);
    }, (e) => toast(errMsg(e, "Couldn't check whether the agent connected.")));
  };
  useLive((e) => e.type === "agents", () => look.current(), 250);
  const address = addr?.address ?? "";
  const toToken = () => { setConnected(null); setMade(null); setStep("tpick"); };
  const pickToken = (k: string) => {
    // Claude and ChatGPT only connect by signing in: their tile opens the sign-in steps
    if (clientOf(k).signIn) { setClient(k); since.current = Date.now(); setStep("url"); return; }
    setClient(k); setF((x) => ({ ...x, name: "" })); setStep("tset");
  };
  const create = async () => {
    setBusy(true);
    try {
      const r = await createAgent<{ agent: AgentRow; token: string }>(ws.id, { name: f.name.trim(), client, ownerId: f.owner || undefined, boardScope: f.scope.length ? f.scope : null, perms: f.perms, instructions: f.instructions.trim() });
      setMade(r); setConnected(null); since.current = Date.now(); setStep("tconn");
    } catch (e) { toast(errMsg(e, "Couldn't create the agent.")); } finally { setBusy(false); }
  };
  const steps = (labels: string[], n: number) => <span className="steps">{labels.map((l, i) => <Fragment key={l}>{i > 0 && <span aria-hidden="true">›</span>}<span className={i === n ? "on" : ""}>{i + 1} · {l}</span></Fragment>)}</span>;
  const tokenFlow = step === "tpick" || step === "tset" || step === "tconn";
  // 1.22.0: no Back once the token is shown (it is shown once); "‹ Agents" only
  const back = step === "url" ? "pick" : step === "tset" ? "tpick" : step === "tpick" ? "pick" : null;
  const codeBox = (file: string, code: string, label: string) => (
    <div className="stack wzcode"><span className="t1 muted mono">{file}</span><div className="code"><pre className="diff mono" aria-label={label} tabIndex={0}>{code}</pre><Copy text={code} icon /></div></div>
  );
  // (prototype pushStep): the last step of the Claude Code steps, sign-in and token alike
  const pushStep = c.k === "claude_code" && (
    <li className="gpush"><span className="gn" aria-hidden="true"><PushIcon /></span><div className="grow stack wzstep"><span className="t2"><b>Optional · Real-time updates (plugin).</b> Without it, Claude Code checks for messages every few minutes. Install the Kumiban plugin and Kumiban wakes it the moment something arrives. It’s one more install step.</span>
      {codeBox("Claude Code", pluginCode(me?.config.sourceUrl ?? ""), "Kumiban plugin setup")}
      <span className="t1 muted">Then remove the direct entry, so Kumiban is there once and signs in once: <code className="mono">claude mcp remove --scope user kumiban</code>. The first start opens Kumiban’s Allow page.</span></div></li>);
  const tile = (x: Client, on: boolean, onClick: () => void, tag?: boolean) => <button key={x.k} type="button" role="radio" aria-checked={on} className={`gtile${on ? " on" : ""}`} onClick={onClick}><span className="gico" aria-hidden="true">{x.ini}</span><span className="grow"><b>{x.label}</b><span>{x.desc}</span></span>{tag && <span className="gtag">Sign in</span>}</button>;
  const agentName = made?.agent.name ?? c.label;
  return (
    <Dialog open onClose={onClose} className="sheet wizard" label="Connect an agent">
      <div className="dlgb">
        <div className="row wztop">
          {back && <button type="button" className="btn sm ghost" onClick={() => setStep(back)}>‹ Back</button>}
          <span className="grow" />{tokenFlow ? steps(["Pick", "Set up", "Connect"], step === "tpick" ? 0 : step === "tset" ? 1 : 2) : steps(["Choose", "Connect"], step === "pick" ? 0 : 1)}<button type="button" className="btn ghost icon sm" aria-label="Close" onClick={onClose}><Icon n="x" size={15} /></button>
        </div>
        {step === "pick" && (<>
          <h2>Connect an agent</h2>
          <p className="t2 muted wzp">Your agent keeps running where it runs today. You add Kumiban's address to it, it opens your browser, and you approve it. No token to copy.</p>
          <div className="stack wzpick"><b className="t2" id="wz-which">1. Which agent?</b>
            <div className="gtiles" role="radiogroup" aria-labelledby="wz-which">{URL_CLIENTS.map((x) => tile(x, client === x.k, () => setClient(x.k)))}</div>
          </div>
          <div className="f wzboard"><b className="t2" aria-hidden="true">2. Which board will it work on?</b>
            <Select label="Which board will it work on?" value={board} onChange={setBoard} options={[{ value: "", label: "Every board I can see" }, ...(boards ?? []).map((b) => ({ value: b.id, label: b.name }))]} />
            <span className="t1 muted">You can change this and its permissions any time. An agent never sees more than you.</span></div>
          <div className="row"><button type="button" className="lnk2" onClick={toToken}>Custom agent or no browser? Use a token instead</button><span className="grow" /><button type="button" className="btn pri" onClick={() => { if (!clientOf(client).url) setClient("claude_code"); since.current = Date.now(); setConnected(null); setStep("url"); }}>Continue</button></div>
        </>)}
        {step === "url" && c.url && (<>
          <h2>Connect {c.label}</h2>
          {addrFailed ? <LoadError kind="rows" onRetry={() => void addrReload()} /> : <div className="box stack wzaddr"><span className="t1 muted">Kumiban's address · the same for every workspace</span><div className="row"><code className="mono addr grow">{address || "…"}</code><Copy text={address} icon /></div></div>}
          {c.k === "claude_code" ? <><CcGuide ws={ws} address={address} /><p className="t2 muted ccafter">Each way ends the same: your agent opens a browser to sign in. Approve it there{board ? `; pick ${(boards ?? []).find((b) => b.id === board)?.name ?? "the board"} on that page` : ""} and this page updates by itself.</p></> : <ol className="gsteps">
            {c.url.steps.map((t, i) => <li key={i}><span className="gn">{i + 1}</span><div className="grow stack wzstep"><span className="t2">{rich(t)}</span>{i === 0 && c.url!.file !== "Address" && codeBox(c.url!.file, c.url!.code(address), `${c.label} setup`)}</div></li>)}
            <li><span className="gn">3</span><div className="grow"><span className="t2"><b>Your agent opens a browser to sign in.</b> Approve it there{board ? `; pick ${(boards ?? []).find((b) => b.id === board)?.name ?? "the board"} on that page` : ""} and this page updates by itself.</span></div></li>
          </ol>}
          <LiveBox connected={connected} waiting="Waiting for the agent to sign in…" okText={(a) => <><b>Connected</b> · {a.name}</>} onMessage={onClose} onDone={onClose} />
          <p className="t1 muted wzp">Nothing happens? Check the address, restart the agent, or <button type="button" className="lnk2" onClick={toToken}>use a token instead</button>.</p>
        </>)}
        {step === "tpick" && (<>
          <h2>Connect with a token</h2>
          <p className="t2 muted wzp">For custom agents, CI jobs and clients that can't open a browser. <button type="button" className="lnk2" onClick={() => setStep("pick")}>Use sign-in instead</button></p>
          <p className="t2 muted wzp">Your agent keeps running where it runs today. Kumiban gives it a place to see its cards, report progress and ask people when a call is theirs. Pick what it runs in:</p>
          {TOKEN_GROUPS.map(([g, d, ks]) => <div key={g} className="stack wzpick"><div><b className="t2">{g}</b> <span className="t1 muted">· {d}</span></div>
            <div className="gtiles" role="radiogroup" aria-label={g}>{ks.map((k) => clientOf(k)).map((x) => tile(x, false, () => pickToken(x.k), x.signIn))}</div></div>)}
          <p className="t1 muted wzp">Not sure? If it can use MCP tools, pick <b>Other MCP client</b>. If it’s your own code, pick <b>Custom (REST API)</b>.</p>
        </>)}
        {step === "tset" && (<>
          <h2>Set up {c.label}</h2>
          <p className="t2 muted wzp">Your agent keeps running where it runs today: your laptop, CI or a server. Kumiban doesn't run it. It gives the agent a place to read its work, report progress and ask people, over MCP or a REST API.</p>
          <form className="mgform" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            <label className="f">Name<input className="in" required maxLength={60} value={f.name} placeholder={`e.g. ${firstName}’s ${c.label.replace(/ \(.*\)/, "")}`} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
            <div className="f"><span>Runs in</span><div className="row wzruns"><b className="t2">{c.label}</b><button type="button" className="lnk" onClick={() => setStep("tpick")}>Change</button></div></div>
            <div className="f"><span aria-hidden="true">Owner</span><Select label="Owner" value={f.owner} disabled={!staff} onChange={(v) => setF({ ...f, owner: v })} options={owners.map((m) => ({ value: m.id, label: m.name }))} /></div>
            <ScopeField boards={boards ?? []} scope={f.scope} onChange={(scope) => setF({ ...f, scope })} note="It only ever sees boards its owner can see. Pick one board to keep it there." />
            <PermsBox perms={f.perms} onChange={(p) => setF({ ...f, perms: p })} />
            <label className="f mgwide"><span>Instructions <span className="sample">(optional)</span></span><textarea className="in" rows={4} maxLength={4000} value={f.instructions} placeholder={INSTR_PH} onChange={(e) => setF({ ...f, instructions: e.target.value })} /><span className="sample">The agent gets these every time it connects and with every card it reads. Its own access (git, cloud) stays where it is today.</span></label>
            <div className="row mgwide wzfoot"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn pri" aria-busy={busy || undefined} disabled={busy}>Create and get token</button></div>
          </form>
        </>)}
        {step === "tconn" && made && (<>
          <h2>Connect {made.agent.name} <span className="t2 muted wzcl">· {c.label}</span></h2>
          <div className="box stack wztok"><b className="t2">Your token is in the setup below. It’s shown once.</b><div className="row"><code className="mono grow">{made.token}</code><Copy text={made.token} icon /></div><span className="t1 muted">Lost it? Rotate the token in this agent’s settings. The old one stops working.</span></div>
          <ol className="gsteps">
            {c.tok.steps.map((t, i) => <li key={i}><span className="gn">{i + 1}</span><div className="grow stack wzstep"><span className="t2">{rich(t)}</span>
              {i === (c.tok.codeAt ?? 0) ? codeBox(c.tok.file, c.tok.code(address, made.token, addr?.rest ?? ""), `${c.label} setup`) : i === 1 && c.tok.code2 ? codeBox(c.tok.file2 ?? "", c.tok.code2(address), `${c.label} setup, part 2`) : null}</div></li>)}
            <li><span className="gn">{c.tok.steps.length + 1}</span><div className="grow stack wzstep wzcheck"><span className="t2"><b>Check it works.</b> {c.tok.test ? <>Ask your agent: <i>“{c.tok.test}”</i></> : <>Call <code className="mono">GET /api/v1/me</code> with the token.</>} This page updates as soon as the first call arrives.</span>{c.tok.tip && <span className="t1 muted">Tip: {c.tok.tip}</span>}</div></li>
            {pushStep}
          </ol>
          <LiveBox connected={connected} waiting={`Waiting for ${agentName} to connect…`} okText={() => <b>Connected · first call received</b>} onMessage={onClose} onDone={onClose} next />
          <details className="box wztools"><summary className="b t2">What the agent can do: {TOOL_N} tools</summary>
            <div className="stack toolgs">{TOOL_GROUPS.map(([g, l]) => <div key={g} className="stack toolg"><b className="t1 sub">{g}</b>{l.map(([n, d]) => <div key={n} className="row t2"><code className="mono">{n}</code><span className="sub">{d}</span></div>)}</div>)}
              <p className="t2 muted wzp">When the agent calls <code className="mono">ask_person</code>, the question shows up in Decisions and on the card, and the agent pauses until someone answers.</p></div></details>
        </>)}
      </div>
    </Dialog>
  );
}

// what an agent can do, on Manage and in the Connect wizard
const canDo = (name: string) => `Add ${name} to a card under Agents. Those are its cards. It can also read, update and comment on any card on the boards it can see.`;
function LiveBox({ connected, waiting, okText, onMessage, onDone, next }: { connected: AgentRow | null; waiting: string; okText: (a: AgentRow) => ReactNode; onMessage: () => void; onDone: () => void; next?: boolean }) {
  const chat = useChat();
  // prototype .connlive: a spinner while waiting; green with a tick once connected
  return (<>
    <div className={`box row connlive${connected ? " ok" : ""}`} role="status" aria-live="polite">
      {connected ? (<>
        <span className="okc"><Icon n="check" size={14} /></span><span className="grow">{okText(connected)}</span>
        <button type="button" className="btn" onClick={() => { onMessage(); chat.show(connected.id); }}><Icon n="chat" size={15} />Message it</button><button type="button" className="btn pri" onClick={onDone}>Done</button>
      </>) : (<><span className="spin" aria-hidden="true" /><span className="grow t2">{waiting}</span></>)}
    </div>
    {connected && <p className="t2 muted wzp">{next ? `Next: ${canDo(connected.name).replace(/^Add/, "add")}` : canDo(connected.name)}</p>}
  </>);
}

/* ---------- Manage one agent ---------- */
interface Metrics { days: number; requests: number; errors: number; rateLimited: number; avgMs: number | null; daily?: { day: string; calls: number; errors: number }[] }
interface ManageData { agent: AgentRow; now?: string; metrics: Metrics | null; cards: { id: string; ref: string; title: string }[]; ownerBoards: { id: string; name: string; color: string }[]; sees: { id: string; name: string }[] }
const metricsText = (m: Metrics) => !m.requests ? "None" : [`${m.requests.toLocaleString()} ${m.requests === 1 ? "call" : "calls"}`, m.avgMs !== null ? `${m.avgMs} ms average` : "", m.errors ? `${m.errors} failed` : "", m.rateLimited ? `${m.rateLimited} rate-limited` : ""].filter(Boolean).join(" · ");

function Manage({ ws }: { ws: WorkspaceRef }) {
  const { id: raw = "" } = useParams();
  // /app/agents/<slug> (1.2.0); an old /app/agents/<uuid> address is corrected to the slug
  const ref = useAgentRef(ws.id, raw, (slug) => `${wsBase()}/agents/${slug}`);
  const id = ref.id ?? "";
  const toast = useToast();
  const nav = useNavigate();
  const staff = isStaff(ws.role);
  const [d, setD] = useState<ManageData | null>(null);
  const now = useNow(d?.now);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<{ name: string; owner: string; perms: Perms; instructions: string; scope: string[] } | null>(null);
  const [token, setToken] = useState<{ t: string; old: string | null; copied: boolean } | null>(null);
  const [guide, setGuide] = useState<{ agent: AgentRow; token: string } | null>(null);
  const [confirm, setConfirm] = useState<null | "remove" | "rotate" | "disconnect">(null);
  // the setup snippets use the server's address (APP_URL), never this page's own location
  const { data: addr } = useLoad(() => loadMcpAddress<{ address: string; rest: string }>(ws.id), [ws.id]);
  const { data: people } = useLoad(() => (staff ? loadMembers<{ members: { id: string; name: string; role: string }[] }>(ws.id) : Promise.resolve({ members: [] })), [ws.id, staff]);
  const load = useCallback(async () => {
    if (!id) return;
    try { const r = await loadAgent<ManageData>(id); setD(r); setForm({ name: r.agent.name, owner: r.agent.owner?.id ?? "", perms: r.agent.perms, instructions: r.agent.instructions ?? "", scope: r.agent.boardScope }); }
    catch (e) { if (e instanceof ApiErr && e.status === 404) setMissing(true); else setFailed(true); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useTitle(d?.agent.name ?? "Agent");
  const pic = usePicture(d?.agent ?? null, load);
  const phase = useDelayedLoading((!d || !form) && !failed && !missing && !ref.missing);
  if (missing || ref.missing) return <div className="estate"><h2>No such agent</h2><Link to={`${wsBase()}/agents`}>Back to Agents</Link></div>;
  if (phase !== "done") return <Skeleton kind="settings" phase={phase} />;
  if (!d || !form) return <LoadError kind="agents" onRetry={() => { setFailed(false); void load(); }} />;
  const a = restatusAgent(d.agent, now), can = a.canManage;
  const save = async () => {
    try {
      await updateAgent(a.id, { name: form.name, perms: form.perms, instructions: form.instructions, boardScope: form.scope.length ? form.scope : null, ...(staff && form.owner && form.owner !== a.owner?.id ? { ownerId: form.owner } : {}) });
      toast("Agent saved"); await load();
    } catch (e) { toast(errMsg(e, "Couldn't save.")); }
  };
  const act = async (what: "pause" | "rotate" | "disconnect" | "remove") => {
    try {
      if (what === "pause") { await updateAgent(a.id, { paused: !a.paused }); toast(`${a.name} ${a.paused ? "resumed" : "paused"}`); }
      if (what === "rotate") { const old = a.tokenLast4; setToken({ t: (await rotateAgentToken<{ token: string }>(a.id)).token, old, copied: false }); }
      if (what === "disconnect") { await disconnectAgent(a.id); toast(`${a.name} disconnected`); }
      if (what === "remove") {
        // Undo (7 s): it comes back paused; its old token stays revoked, so a new one is needed (src/server/removals.ts)
        const r = await deleteAgent<{ undo?: { id: string } }>(a.id);
        const undo = r.undo;
        toast(undoCopy.agentRemoved(a.name), undo ? { label: "Undo", run: () => void undoRemoval<{ agents: { mine: boolean }[] }>(undo.id).then((x) => {
          toast(x.agents[0]?.mine === false ? `${a.name} is back, paused. Its owner was asked to make a new token.` : `${a.name} is back, paused. Make a new token to reconnect it.`);
          nav(agentHref(a));
        }, () => toast("Couldn't undo.")) } : undefined);
        nav(`${wsBase()}/agents`); return;
      }
      await load();
    } catch (e) { toast(errMsg(e, "That didn't work.")); }
    setConfirm(null);
  };
  const ownerName = a.owner?.name ?? "its owner";
  const owners = staff ? (people?.members ?? []).filter((m) => m.role !== "guest" || m.id === a.owner?.id) : a.owner ? [a.owner] : [];
  // "Boards it can see": every board its owner can see, or only one (prototype); a scope of several boards from
  // before keeps its own row so saving doesn't change it
  const snip = setupSnippet(a.client, a.auth, addr?.address ?? "…", T0, addr?.rest ?? "");
  return (<>
    <div className="row"><Link to={`${wsBase()}/agents`} className="btn sm ghost">‹ Agents</Link></div>
    <div className="row mghead">{can ? pic.avatar : <AgAv a={a} size={56} />}<div className="grow"><h1>{a.name}</h1>
      <div className="t2 muted mgline"><Status a={a} /> <span>· {a.clientLabel}{a.status === "connected" && a.connectedAt ? ` · connected ${dateTime(a.connectedAt)}` : ""}{a.auth === "token" && a.tokenLast4 ? ` · token ••••${a.tokenLast4}` : ""} · owned by {a.owner?.name ?? "nobody"}</span></div>
      {/* 1.22.0 (prototype .mgchips): the row's chips under the status line; the owner's sign-in steps under them */}
      {(a.capped || a.signinEndedAt) && <div className="row mgchips">{a.capped && <CapChip c={a.capped} />}<EndedChip a={a} how={false} /></div>}
      {a.signinEndedAt && <SignHow a={a} />}
      {can && pic.acts}</div></div>
    {pic.extra}
    {/* 1.6.0: the hold's own session status: an idle session's card reads "Idle on", as the card face */}
    {a.working && (a.working.status === "working" || a.working.status === "listening" ? <p className="agwork t2"><i aria-hidden="true" />Working on <Link to={cardHref(a.working.ref)}>{a.working.ref}</Link> {a.working.title}{a.working.note ? ` · ${a.working.note}` : ""}</p>
      : <p className="t2 muted">Idle on <Link to={cardHref(a.working.ref)}>{a.working.ref}</Link> {a.working.title}</p>)}
    {can && <details className="box mgsetup"><summary className="b t2">Setup instructions</summary><div className="stack"><span className="t2 muted">{snip.file}</span><div className="code"><pre className="diff mono" aria-label="Setup" tabIndex={0}>{snip.code}</pre></div>
      {a.auth === "token" && <span className="sample">The token is only shown when it's created. Lost it? Rotate the token below and paste the new one.</span>}</div></details>}
    {/* prototype order: Sessions, Listen for messages (MCP agents), Callback URL, then the form */}
    <section className="box mgbox"><div className="row mgshead"><b className="t2 grow">Sessions</b>{a.sessions.length > 0 && <span className="t1 muted">{countOf(a)}</span>}</div>
      {a.sessions.length === 0 ? <span className="t2 muted">No sessions yet. A session starts each time {a.name} runs in a repository and calls Kumiban.</span> : (
        <SessionList a={a} flat staff={staff} onChanged={() => void load()} />
      )}
    </section>
    {usesListen(a) && <ListenBox a={a} onSaved={load} />}
    <CallbackBox a={a} />
    {!can && <div className="chip c-n mgro">Only the owner or an admin can change this agent.</div>}
    <form className="mgform" onSubmit={(e) => { e.preventDefault(); if (can) void save(); }}>
      <label className="f">Name<input className="in" required value={form.name} maxLength={60} disabled={!can} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
      <div className="f"><span aria-hidden="true">Owner</span><Select label="Owner" value={form.owner} disabled={!can || !staff} onChange={(v) => setForm({ ...form, owner: v })} options={owners.map((m) => ({ value: m.id, label: m.name }))} /></div>
      <ScopeField boards={d.ownerBoards} scope={form.scope} disabled={!can} onChange={(scope) => setForm({ ...form, scope })} />
      <PermsBox perms={form.perms} onChange={(p) => setForm({ ...form, perms: p })} disabled={!can} />
      <div className="t2 mgwide mgsees"><span className="sub">Sees {d.sees.length} board{d.sees.length === 1 ? "" : "s"}:</span> {d.sees.length ? d.sees.map((b, i) => <Fragment key={b.id}>{i > 0 && " "}<span className="chip c-n">{b.name}</span></Fragment>) : <span className="muted">none</span>} <span className="sample">· never more than {ownerName.split(/\s+/)[0]} can see</span></div>
      <label className="f mgwide"><span>Instructions <span className="sample">(optional)</span></span>
        <textarea className="in" rows={4} maxLength={4000} value={form.instructions} placeholder={INSTR_PH} disabled={!can} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
        <span className="sample">Sent when it connects and with every card it reads.</span></label>
      {can && <div className="row wrap mgwide">
        <button type="button" className="btn" onClick={() => void act("pause")}>{a.paused ? "Resume" : "Pause"}</button>
        {a.auth === "oauth" ? <><span className="chip c-n" title="This agent signed in through the browser. There is no token to rotate.">Connected by sign-in</span><button type="button" className="btn" onClick={() => setConfirm("disconnect")}>Disconnect</button></> : <button type="button" className="btn" onClick={() => setConfirm("rotate")}>Rotate token</button>}
        <button type="button" className="btn danger" onClick={() => setConfirm("remove")}><Icon n="trash" size={15} />Remove</button>
        <button className="btn pri end">Save</button>
      </div>}
    </form>
    {/* not in the prototype: the connection details, the calls chart and the agent's cards */}
    <section className="box mgbox"><h3>Connection</h3>
      <dl className="agdl">
        <dt>Status</dt><dd><Status a={a} /></dd>
        <dt>Client</dt><dd>{a.clientLabel}</dd>
        <dt>Connected since</dt><dd>{a.connectedAt ? longDate(a.connectedAt) : "Not yet"}</dd>
        <dt>Last call</dt><dd>{ago(a.lastSeenAt)}</dd>
        {d.metrics && <><dt>Requests, last {d.metrics.days} days</dt><dd>{metricsText(d.metrics)}</dd></>}
        {a.auth === "oauth" ? <><dt>Sign-in</dt><dd><span className="chip c-n" title="This agent signed in through the browser. There is no token to rotate.">Connected by sign-in</span></dd></>
          : <><dt>Token</dt><dd>{a.tokenLast4 ? <span className="code">kbn_…{a.tokenLast4}</span> : "—"}</dd></>}
      </dl>
    </section>
    {d.metrics?.daily && <CallsChart m={d.metrics} lastSeenAt={a.lastSeenAt} />}
    <section className="box mgbox"><h3>Cards ({d.cards.length})</h3>
      <p className="small muted" style={{ margin: 0 }}>{canDo(a.name)}</p>
      {d.cards.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Not on any card yet.</p> : <ul className="agcards">{d.cards.map((k) => <li key={k.id}><Link to={cardHref(k.ref)}><span className="code">{k.ref}</span> {k.title}</Link></li>)}</ul>}
    </section>
    <ConfirmDialog open={!!confirm} onCancel={() => setConfirm(null)} onOk={() => confirm && void act(confirm)}
      title={confirm === "remove" ? `Remove ${a.name}?` : confirm === "rotate" ? `Rotate ${a.name}’s token?` : `Disconnect ${a.name}?`}
      body={confirm === "remove" ? `Its token stops working, it's taken off ${d.cards.length} ${d.cards.length === 1 ? "card" : "cards"} and its open questions are withdrawn.` : confirm === "rotate" ? "The current token stops working right away. You’ll see the new one once, then paste it where the agent keeps its Kumiban token." : "It signs out right away and can’t call Kumiban until someone connects it again. Its cards and decisions stay."}
      okLabel={confirm === "remove" ? "Remove agent" : confirm === "rotate" ? "Rotate token" : "Disconnect"} />
    {/* SPEC "Rotate token": shown once; closing before copying is blocked with a toast */}
    <Dialog open={!!token} onClose={() => { if (token && !token.copied) { toast("Copy the token first, or choose “I’ve saved it”"); return; } setToken(null); }} label={`New token for ${a.name}`} className="tiny">
      {token && <div className="dlgb stack tokm">
        <div className="row tokhd"><AgentAv a={a} size={30} /><b className="t4 grow">New token for {a.name}</b></div>
        <div className="tokbox"><code className="code">{token.t}</code><button type="button" className={`btn sm${token.copied ? "" : " pri"}`} onClick={() => void navigator.clipboard.writeText(token.t).then(() => setToken({ ...token, copied: true }), () => toast("Couldn't copy. Select the text instead."))}>{token.copied ? "Copied ✓" : <><Icon n="copy" size={14} />Copy</>}</button></div>
        <div className="tokwarn" role="note"><b>Copy it now. You won’t see it again.</b> The old token{token.old ? ` (••••${token.old})` : ""} stopped working.</div>
        <ol className="toksteps t2">
          <li>Paste it where the agent keeps its Kumiban token, e.g. <code className="code">KUMIBAN_TOKEN</code> in its environment or config.</li>
          <li>Restart the agent. It shows as <b>Open session</b> after its first call.</li>
        </ol>
        <div className="row tokft">
          <button type="button" className="lnk2" onClick={() => { setGuide({ agent: a, token: token.t }); setToken(null); }}>Show the setup guide for {a.clientLabel}</button>
          <button type="button" className={`btn${token.copied ? " pri" : ""}`} onClick={() => { setToken(null); toast("Token rotated. The agent needs the new one to connect."); }}>{token.copied ? "Done" : "I’ve saved it"}</button>
        </div>
      </div>}
    </Dialog>
    {guide && <ConnectWizard ws={ws} initial={null} rotated={guide} onClose={() => { setGuide(null); void load(); }} />}
  </>);
}

// "Listen for messages" (prototype listenBox; 1.5.3 copy): automatically, a session starts a
// recurring check by itself unless the Kumiban plugin wakes it; ask, each asks its user once before starting one; off.
// Sent to the agent in hello. Everyone else sees it read-only, from the agent row's `listen`.
const LISTEN_OPTS: [ListenMode, string, string][] = [
  ["automatic", "Automatically", "Each session starts a recurring check by itself and tells its user how to stop. Sessions the Kumiban plugin wakes don’t need one."],
  ["ask", "Ask my user first", "Each session asks its user once before starting a recurring check."],
  ["off", "Off", "Sessions only read messages when they next call Kumiban."],
];
const LISTEN_TOAST: Record<ListenMode, string> = { automatic: "New sessions start checking by themselves, unless the Kumiban plugin wakes them", ask: "Each session asks its user once before starting a recurring check.", off: "Listening off. Sessions read messages when they next call Kumiban." };
function ListenBox({ a, onSaved }: { a: AgentRow; onSaved?: () => void }) {
  const toast = useToast();
  const own = a.mine;
  const [v, setV] = useState<{ mode: ListenMode; everyMinutes: number }>(a.listen ?? { mode: "automatic", everyMinutes: 5 });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (a.listen) setV(a.listen); }, [a.listen?.mode, a.listen?.everyMinutes]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (next: { mode: ListenMode; everyMinutes: number }, said: string) => {
    if (!own) return;
    const prev = v; setV(next); setBusy(true);
    try { setV((await saveAgentListen<{ listen: { mode: ListenMode; everyMinutes: number } }>(a.id, next)).listen); toast(said); onSaved?.(); } catch (e) { setV(prev); toast(errMsg(e, "That didn't work.")); }
    setBusy(false);
  };
  const first = (a.owner?.name ?? "its owner").split(/\s+/)[0];
  return (
    <section className="box mgbox lbox" aria-labelledby={`lb-${a.id}`}>
      <div className="row"><b className="t2 grow" id={`lb-${a.id}`}>Listen for messages</b>{!own && <span className="t1 muted">Only {first} can change this</span>}</div>
      <span className="t2 muted">How {a.name}’s sessions hear people between turns.</span>
      <div className="lmodes" role="radiogroup" aria-labelledby={`lb-${a.id}`}>
        {LISTEN_OPTS.map(([k, label, hint]) => <label key={k} className={`lopt${v.mode === k ? " on" : ""}`}><input type="radio" name={`lmode-${a.id}`} value={k} checked={v.mode === k} disabled={!own || busy} onChange={() => void save({ ...v, mode: k }, LISTEN_TOAST[k])} />
          <span><b className="t2">{label}</b>{k === "automatic" && <> <span className="sample">· default</span></>}<span className="t1 muted" style={{ display: "block" }}>{hint}</span></span></label>)}
      </div>
      <div className={`row lfreq${v.mode === "off" ? " dim" : ""}`}><span className="t2" aria-hidden="true">Check every</span>
        <Select label="Check every" value={String(v.everyMinutes)} disabled={!own || busy || v.mode === "off"} onChange={(n) => void save({ ...v, everyMinutes: Number(n) }, `New sessions check every ${n} minutes`)}
          options={[2, 5, 10, 30].map((n) => ({ value: String(n), label: `${n} minutes${n === 5 ? " (default)" : ""}` }))} /></div>
      <span className="sample">Applies to sessions that start from now. Subagents and one-off runs never check.</span>
    </section>
  );
}

// the shared alert confirm (prototype confirmBox)
function ConfirmBox({ open, title, body, ok, busy, onOk, onClose }: { open: boolean; title: string; body: string; ok: string; busy?: boolean; onOk: () => void; onClose: () => void }) {
  return <ConfirmDialog open={open} title={title} body={body} okLabel={ok} busy={busy} onOk={onOk} onCancel={onClose} />;
}

// v1.3.0, prototype callbackBox: the agent's callback URL, for agents that don't
// stay connected (CI jobs, scripts). Kumiban POSTs each event for the agent there, ids only and signed; the agent reads
// its inbox with its own token. Its owner sets it; other people see the URL and its state read-only (never the secret),
// and nothing when it isn't set.
interface CbLast { at: string; ok: boolean; status: number | null; error: string | null; reason: string | null }
interface Callback { id?: string; url: string; host: string; active: boolean; disabledReason: string | null; secretLast4?: string | null; last: CbLast | null }
type CbTest = { busy: true } | { busy: false; ok: true; status: number; ms: number } | { busy: false; ok: false; reason: string };
const CB_EMPTY = "Paste the address Kumiban should call.", CB_BAD = "Use an https:// address on a public host.";
function CallbackBox({ a }: { a: AgentRow }) {
  const toast = useToast();
  const own = a.mine;
  const { data: d, failed, reload: load } = useLoad(() => loadAgentCallback<{ callback: Callback | null; configured: boolean }>(a.id), [a.id]);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  const [secret, setSecret] = useState<{ v: string; rolled: boolean } | null>(null);
  const [test, setTest] = useState<CbTest | null>(null);
  const [ask, setAsk] = useState<null | "roll" | "remove">(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const cb = d?.callback ?? null;
  if (failed) return <LoadError kind="rows" onRetry={() => void load()} />;
  if (!d || (!cb && !own)) return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); await load(); } catch (e) { toast(errMsg(e, "That didn't work.")); } setBusy(false); };
  const save = async () => {
    const u = url.trim();
    if (!/^https:\/\/[^\s/]+\.[^\s]+/i.test(u)) { setErr(u ? CB_BAD : CB_EMPTY); field.current?.focus(); return; }
    setBusy(true);
    try {
      const r = await saveAgentCallback<{ secret?: string }>(a.id, { url: u });
      setErr(""); setUrl(""); setTest(null);
      if (r.secret) setSecret({ v: r.secret, rolled: false });
      toast(r.secret ? "Callback URL saved. Copy the secret now." : "Callback URL saved");
      await load();
    } catch (e) { if (e instanceof ApiErr && e.status === 400) { setErr(CB_BAD); field.current?.focus(); } else toast(errMsg(e, "Couldn't save the callback URL.")); }
    setBusy(false);
  };
  const sendTest = async () => {
    setTest({ busy: true });
    try {
      const r = (await testAgentCallback<{ test: { ok: true; status: number; ms: number } | { ok: false; reason: string } }>(a.id)).test;
      setTest(r.ok ? { busy: false, ok: true, status: r.status, ms: r.ms } : { busy: false, ok: false, reason: r.reason });
      await load();
    } catch (e) { setTest(null); toast(errMsg(e, "Couldn't send a test.")); }
  };
  const first = (a.owner?.name ?? "its owner").split(/\s+/)[0];
  const failing = !!cb?.active && !!cb.last && !cb.last.ok;
  const chip = cb ? (!cb.active ? ["c-n", "Off"] : failing ? ["c-bad", "Failing"] : ["c-ok", "On"]) : null;
  return (
    <section className="box mgbox cbbox" aria-labelledby={`cb-${a.id}`}>
      <div className="row"><b className="t2 grow" id={`cb-${a.id}`}>Callback URL</b>{chip && <span className={`chip ${chip[0]}`}>{chip[1]}</span>}{!own && <span className="t1 muted">Only {first} can change this</span>}</div>
      <span className="t2 muted">For agents that don’t stay connected, like CI jobs and scripts. When something needs {a.name}, Kumiban sends this address a signed note with ids only, and {a.name} reads its inbox with its token.</span>
      {own && !d.configured ? <span className="t1 muted">Callbacks aren’t set up on this server. Whoever runs it sets ENCRYPTION_KEY.</span> : !cb ? <>
        <form className="row cbadd" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input ref={field} className="in mono grow" placeholder="https://ci.example.com/kumiban" aria-label="Callback URL" value={url} maxLength={2000} aria-invalid={err ? true : undefined}
            onChange={(e) => { setUrl(e.target.value); if (err) setErr(""); }} />
          <button className="btn" disabled={busy}>Save</button>
        </form>
        {err ? <span className="ferr" role="alert">{err}</span> : <span className="sample">HTTPS only, public addresses only. No redirects.</span>}
      </> : <>
        <div className="row cburl"><code className="mono grow ell" title={cb.url}>{cb.url}</code></div>
        {own && secret && <div className="cbsecret" role="status"><b className="t2">Signing secret · shown once</b>
          <div className="row"><code className="mono grow">{secret.v}</code><Copy text={secret.v} icon /></div>
          <span className="t1">Check the <code>X-Kumiban-Signature</code> header with it.{secret.rolled ? " The old secret keeps signing for 24 hours." : ""}</span></div>}
        {!cb.active ? <span className="t1 muted">Off. Nothing is sent until you turn it on.</span>
          : failing ? <div className="cbfail" role="alert"><Icon n="warn" size={14} /><span>Last delivery failed {ago(cb.last!.at)} · {cb.last!.reason}. Kumiban retries for about 24 hours and turns the URL off after 3 days of failed deliveries.</span></div>
          : cb.last ? <span className="t1 muted">Last delivery {ago(cb.last.at)} · {cb.last.status} OK</span> : <span className="t1 muted">Nothing sent yet.</span>}
        {test && (test.busy ? <span className="t1 muted cbtest" role="status"><span className="spin" aria-hidden="true" /> Sending a test…</span>
          : test.ok ? <span className="t1 cbtest ok" role="status"><Icon n="check" size={13} /> Test delivered · {test.status} OK in {test.ms} ms</span>
          : <span className="t1 cbtest bad" role="alert"><Icon n="warn" size={13} /> Test failed · {test.reason}</span>)}
        {own && <div className="row wrap cbacts">
          {cb.active ? <><button type="button" className="btn sm" disabled={busy || test?.busy} onClick={() => void sendTest()}>Send test</button>
            <button type="button" className="btn sm" disabled={busy} onClick={() => void run(async () => { await saveAgentCallback(a.id, { url: cb.url, active: false }); setTest(null); toast("Callback URL off. Nothing is sent until you turn it on."); })}>Turn off</button></>
            : <button type="button" className="btn sm" disabled={busy} onClick={() => void run(async () => { await saveAgentCallback(a.id, { url: cb.url, active: true }); toast("Callback URL on"); })}>Turn on</button>}
          <button type="button" className="btn sm" disabled={busy} onClick={() => setAsk("roll")}>Roll secret</button>
          <span className="grow" />
          <button type="button" className="btn sm ghost danger" disabled={busy} onClick={() => setAsk("remove")}>Remove</button>
        </div>}
      </>}
      <ConfirmBox open={ask === "roll"} title="Roll the signing secret?" body="You get a new secret, shown once. The old one keeps signing for 24 hours so you can switch." ok="Roll secret" busy={busy}
        onClose={() => setAsk(null)} onOk={() => void run(async () => { setSecret({ v: (await rotateAgentCallback<{ secret: string }>(a.id)).secret, rolled: true }); setAsk(null); })} />
      <ConfirmBox open={ask === "remove"} title="Remove the callback URL?" body="Kumiban stops calling it. The agent can still read its inbox with its token." ok="Remove" busy={busy}
        onClose={() => setAsk(null)} onOk={() => void run(async () => { await deleteAgentCallback(a.id); setSecret(null); setTest(null); setAsk(null); toast("Callback URL removed"); })} />
    </section>
  );
}

// prototype scopeField: "Every board its owner can see" or "Only some boards…", which shows
// a checklist of the owner's boards (several allowed). Nothing ticked saves as every board, like the prototype.
function ScopeField({ boards, scope, onChange, disabled, note }: { boards: { id: string; name: string; color: string }[]; scope: string[]; onChange: (s: string[]) => void; disabled?: boolean; note?: string }) {
  const [pick, setPick] = useState(false);
  const some = pick || scope.length > 0;
  return (
    <div className="f"><span aria-hidden="true">Boards it can see</span>
      <Select label="Boards it can see" value={some ? "some" : "all"} disabled={disabled} onChange={(v) => { setPick(v === "some"); if (v === "all") onChange([]); }} options={[{ value: "all", label: "Every board its owner can see" }, { value: "some", label: "Only some boards…" }]} />
      {some && <fieldset className="scopebs" disabled={disabled}><legend className="sr">Boards it can see</legend>
        {boards.map((b) => <label key={b.id} className="row scb"><input type="checkbox" checked={scope.includes(b.id)} onChange={(e) => onChange(e.target.checked ? [...scope, b.id] : scope.filter((x) => x !== b.id))} /><BoardDot color={b.color} /><span className="grow ell">{b.name}</span></label>)}
      </fieldset>}
      {note && <span className="sample">{note}</span>}
    </div>
  );
}

export function PermsBox({ perms, onChange, disabled }: { perms: Perms; onChange: (p: Perms) => void; disabled?: boolean }) {
  return (
    <fieldset className="perms"><legend>Can do without asking</legend>
      {PERMS.map(([k, l]) => <label key={k}><input type="checkbox" checked={!!perms[k]} disabled={disabled} onChange={(e) => onChange({ ...perms, [k]: e.target.checked })} /> {l}</label>)}
      {/* */}
      <span className="sample" style={{ flexBasis: "100%" }}>“Edit lists and labels” lets it add, rename, move and archive lists, add and rename labels, and edit the board description. Always allowed: read cards on boards it can see, and ask a person. Never allowed: delete anything, or change who can see a board, people or settings.</span>
    </fieldset>
  );
}

/* ---------- a card's Agents field and "Working on" lines (card detail) ---------- */
interface PickRow { id: string; name: string; initials: string; picture: string | null; owner: string | null; online: boolean; presence?: "live" | "idle" | "offline"; canSee: boolean; on: boolean }
interface CardAgentsData {
  board?: { id: string; name: string }; canEdit?: boolean; picker?: PickRow[];
  agents: { id: string; name: string; initials: string; picture?: string | null; clientLabel: string; online: boolean; working?: unknown }[]; working: { id: string; name: string; initials: string; note: string | null; status?: SessionStatus; clock?: SessionClock | null }[]; addable: { id: string; name: string }[];
  // v1.3.0: the open session holding the card
  now?: string;
  holder?: { agentId: string; name: string; sessionId: string; status: SessionStatus; hint: string; clock?: SessionClock | null; boardId: string | null; repo: string | null; branch: string | null; also: string[] } | null;
  // workspace owners and admins, and the card's owner, may release the hold (v1.3.0)
  canRelease?: boolean;
  // the last Release in 24 h, while no session holds the card
  released?: { at: string; by: { id: string; name: string | null } | null; session: string | null } | null;
}
export function useCardAgents(cardId: string) {
  const { data, failed, reload } = useLoad(() => loadCardAgents<CardAgentsData>(cardId), [cardId]);
  // 1.6.0: a session taking, idling or letting go of a card emits "agents"; refetch so "Being worked on by" follows
  useLive((e) => e.type === "agents", () => { void reload(); }, 400);
  return { d: data, failed, load: reload };
}
export function CardWorking({ cardId, cardRef, d, reload }: { cardId: string; cardRef?: string; d: CardAgentsData | null; reload: () => Promise<void> }) {
  const chat = useChat(), toast = useToast();
  const { boards } = useBoards();
  const { me } = useSession();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  // 1.6.0: the holder's status worked out again on a tick from its raw times
  const now = useNow(d?.now);
  const h = d?.holder ? restatus(d.holder, now) : null, ref = cardRef ?? "this card";
  const where = h ? (boards ?? []).find((b) => b.id === h.boardId)?.name ?? (h.repo ? h.repo.split("/").pop() : null) : null;
  const label = h ? `${h.name}${where ? ` · ${where}` : ""}` : "";
  const release = async () => {
    if (!h || busy) return;
    setBusy(true);
    try { await releaseCardHold(cardId); setAsk(false); toast(`${ref} released. Another session can pick it up.`); await reload(); } catch (e) { toast(errMsg(e, "Couldn't release the card.")); } finally { setBusy(false); }
  };
  // 1.23.0 (SPEC §11n item 8): a card held by an idle session: on the quiet .relline background, the avatar without
  // the working ring, "<b>name</b> is idle on this · since 10:24" (dated by the since rule), Chat, and Release for the
  // card's owner, workspace owners and admins, at once with Undo (the server keeps the hold for the Undo window)
  if (h && h.status === "idle") {
    const a = d?.agents.find((x) => x.id === h.agentId) ?? d?.picker?.find((x) => x.id === h.agentId);
    const t = h.clock ? idleSince(h.clock) : null;
    const releaseIdle = async () => {
      if (busy) return;
      setBusy(true);
      try {
        const r = await releaseCardHold<{ undo?: UndoRef | null }>(cardId);
        undoToast(toast, `Released ${ref} from ${h.name}.`, r.undo, () => reload(), `${ref} is back with ${h.name}.`);
        await reload();
      } catch (e) { toast(errMsg(e, "Couldn't release the card.")); } finally { setBusy(false); }
    };
    return (
      <p className="wkline relline" title={h.hint}>
        <Avatar u={{ initials: a?.initials ?? h.name.slice(0, 2).toUpperCase(), avatarColor: "", name: h.name, picture: a?.picture ?? null }} size={22} agent />
        <span className="ell"><b>{h.name}</b> is idle on this{t !== null ? ` · since ${sinceTime(t, now)}` : ""}</span>
        <button type="button" className="ctxlink" onClick={() => chat.show(h.agentId)}>Chat</button>
        {d?.canRelease && <button type="button" className="ctxlink" disabled={busy} title="Free this card so another session or agent can work on it" onClick={() => void releaseIdle()}>Release</button>}
      </p>
    );
  }
  // "Being worked on by <agent · board> · ● Working · also PAY-9" with Message, which opens that session's chat, and
  // Release (card owner, workspace owners and admins), which confirms first
  if (h) {
    return (<>
      <p className="wkline" title={h.hint}>
        {/* prototype: the agent's avatar with the working ring (av(A(id),'s22 wk')) */}
        {(() => { const a = d?.agents.find((x) => x.id === h.agentId) ?? d?.picker?.find((x) => x.id === h.agentId); return <span className="wkav"><Avatar u={{ initials: a?.initials ?? h.name.slice(0, 2).toUpperCase(), avatarColor: "", name: h.name, picture: a?.picture ?? null }} size={22} agent /></span>; })()}
        <span className="ell">Being worked on by <b>{label}</b> · <StLine st={h.status} />{h.also.length > 0 && <span className="t1 muted"> · also {h.also.map((r, i) => <Fragment key={r}>{i > 0 && " · "}<Link className="mono" to={cardHref(r)}>{r}</Link></Fragment>)}</span>}</span>
        <button type="button" className="ctxlink" onClick={() => chat.show(h.agentId, undefined, h.sessionId)}>Message</button>
        {d?.canRelease && <button type="button" className="ctxlink" disabled={busy} title="Free this card so another session or agent can work on it" onClick={() => setAsk(true)}>Release</button>}
      </p>
      <ConfirmBox open={ask} title={`Release ${ref} from ${label}?`} body={`It stops working on ${ref}. Another session or agent can pick the card up. Its decisions stay on the card.`} ok="Release" busy={busy} onClose={() => setAsk(false)} onOk={() => void release()} />
    </>);
  }
  // released in the last 24 h and no session has taken it since: "Free to pick up · released from <session> by <name> <when>"
  const r = d?.released;
  if (r) return (
    <p className="wkline relline"><svg width={15} height={15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 11V7a4 4 0 018 0" /><rect x="5" y="11" width="14" height="10" rx="2" /></svg><span className="ell">Free to pick up · released from <b>{r.session ?? "an agent"}</b> by {r.by?.id && r.by.id === me?.user.id ? "you" : firstName(r.by?.name ?? null) ?? "someone"} {ago(r.at)}</span></p>
  );
  if (!d?.working.length) return null;
  // 1.6.0: each hold with its session's status (recomputed on the tick); idle reads "is idle on this"
  // prototype cardModal .wkline: the agent's s22 avatar (with the working ring while it works), "<b>name</b> is working on
  // this · note" and Chat as a .ctxlink; an idle hold keeps the line on the quiet .relline background
  return <>{d.working.map((w0) => {
    const w = restatus(w0, now), on = w.status === "working" || w.status === "listening";
    const a = d.agents.find((x) => x.id === w.id) ?? d.picker?.find((x) => x.id === w.id);
    const pic = <Avatar u={{ initials: a?.initials ?? w.name.slice(0, 2).toUpperCase(), avatarColor: "", name: w.name, picture: a?.picture ?? null }} size={22} agent />;
    return <p key={w.id} className={`wkline${on ? "" : " relline"}`}>{on ? <span className="wkav">{pic}</span> : pic}<span className="ell"><b>{w.name}</b> {on ? `is working on this${w.note ? ` · ${w.note}` : ""}` : `is idle on this${w.clock && idleSince(w.clock) !== null ? ` · since ${sinceTime(idleSince(w.clock)!, now)}` : ""}`}</span><button type="button" className="ctxlink" onClick={() => chat.show(w.id)}>Chat</button></p>;
  })}</>;
}
const firstName = (s: string | null) => (s ?? "").split(/\s+/)[0] || null;
// SPEC "Card › Owner and Agents": removable chips (click = message it, × = remove with Undo) and the
// "Add an agent" picker grouped by whether the agent can see the board. Guests see the chips only.
export function CardAgentsField({ cardId, cardRef, d, reload, canEdit }: { cardId: string; cardRef?: string; d: CardAgentsData | null; reload: () => Promise<void>; canEdit: boolean }) {
  const toast = useToast(), chat = useChat(), nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const edit = canEdit && d?.canEdit !== false;
  const add = async (id: string) => { try { await addCardAgent(cardId, id); await reload(); } catch (e) { toast(errMsg(e, "Couldn't add the agent.")); } };
  const remove = async (id: string, name: string) => {
    try {
      await removeCardAgent(cardId, id); await reload();
      toast(`${undoCopy.agentOffCard(name, cardRef ?? "the card")}. It can still see the board.`, { label: "Undo", run: () => void add(id) });
    } catch (e) { toast(errMsg(e, "Couldn't remove the agent.")); }
  };
  const board = d?.board?.name ?? "this board";
  const low = q.trim().toLowerCase();
  const rows = (d?.picker ?? []).filter((a) => !low || `${a.name} ${a.owner ?? ""}`.toLowerCase().includes(low));
  const can = rows.filter((a) => a.canSee), cant = rows.filter((a) => !a.canSee);
  const row = (a: PickRow) => (
    <button key={a.id} type="button" className={`mi agpick${a.on ? " on" : ""}`} aria-pressed={a.on} disabled={!a.canSee && !a.on}
      onClick={() => void (a.on ? remove(a.id, a.name) : add(a.id))}>
      <AgentAv a={a} size={22} />
      <span className="grow agpickt"><b>{a.name}</b><span className="small muted">{a.canSee ? `${firstName(a.owner) ?? "Shared"}’s · ${a.online ? "session open" : "not running now"}` : `Can’t see ${board} · ask ${firstName(a.owner) ?? "its owner"} to share it`}</span></span>
      {a.on && <Icon n="check" size={14} />}
    </button>
  );
  const agentsOn = d?.agents ?? [];
  const workingIds = new Set((d?.working ?? []).map((w) => w.id));
  // prototype cardAgentsField: someone who can't add agents sees no field when there are none
  if (d && !agentsOn.length && !edit) return null;
  return (
    <div className="field"><span>Agents</span>
      <span className="row wrap cagents" style={{ gap: 6 }}>
        {agentsOn.map((a) => (
          <span key={a.id} className="agchip2">
            <button type="button" className="agchipm" title={`Message ${a.name}`} onClick={() => chat.show(a.id)}><AgentAv a={a} size={22} /><span className="ell">{a.name}</span>{workingIds.has(a.id) && <i className="wdot" title="Working on this card" aria-label="working on this card" />}</button>
            {edit && <button type="button" className="agchipx" aria-label={`Remove ${a.name} from this card`} title="Remove from card" onClick={() => void remove(a.id, a.name)}><Icon n="x" size={12} /></button>}
          </span>
        ))}
        {edit && d && <span style={{ position: "relative" }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}>
          <button type="button" className="chipbtn addag" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><Icon n="plus" size={13} />{agentsOn.length ? "Add" : "Add an agent"}</button>
          {open && <div className="pop agpop" role="dialog" aria-label="Add an agent" style={{ left: 0, top: "calc(100% + 6px)", width: 300 }}>
            <input className="in sm" style={{ width: "100%" }} autoFocus aria-label="Find an agent" placeholder="Find an agent" value={q} onChange={(e) => setQ(e.target.value)} />
            {can.length > 0 && <><div className="lbl">Can see {board}</div>{can.map(row)}</>}
            {cant.length > 0 && <><div className="lbl">No access to this board</div>{cant.map(row)}</>}
            {!rows.length && <p className="small muted" style={{ margin: "8px 10px" }}>{(d.picker ?? []).length ? "No agent matches." : "No agents in this workspace yet."}</p>}
            <hr />
            <button type="button" className="mi" onClick={() => { setOpen(false); nav(`${wsBase()}/agents?connect=1`); }}><Icon n="plus" size={14} />Connect an agent</button>
            <p className="small muted" style={{ margin: "4px 10px 6px" }}>Adding an agent tells it this card is for it. It still works only on boards it can see.</p>
          </div>}
        </span>}
      </span>
    </div>
  );
}
export type { CardAgentsData };

// Agents › Manage: click the picture to upload one (PNG/JPG/WebP/GIF up to 5 MB; the server crops it to
// 128 px), or remove it to show the initials again (SPEC 7.2 "Agent pictures")
const PIC_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
function usePicture(a: AgentRow | null, onDone: () => Promise<unknown>) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [crop, setCrop] = useState<{ url: string; type: string } | null>(null);
  if (!a) return { avatar: null, acts: null, extra: null };
  const pick = (f: File) => {
    if (!PIC_TYPES.includes(f.type)) { toast("Use a PNG, JPG, WebP or GIF picture."); return; }
    if (f.size > 5 * 1024 * 1024) { toast("Pictures can be up to 5 MB."); return; }
    setCrop({ url: URL.createObjectURL(f), type: f.type });
  };
  const upload = async (blob: Blob) => {
    setBusy(true);
    try {
      const r = await putAgentPicture(a.id, blob);
      if (!r.ok) { const j = await r.json().catch(() => null) as { error?: { message?: string } } | null; toast(j?.error?.message ?? "Couldn't upload the picture."); }
      else { await onDone(); toast("Picture saved"); }
    } catch { toast("Couldn't upload the picture."); }
    setBusy(false);
  };
  const close = () => { if (crop) URL.revokeObjectURL(crop.url); setCrop(null); };
  const remove = async () => { setBusy(true); try { const r = await deleteAgentPicture<{ undo?: UndoRef | null }>(a.id); await onDone(); undoToast(toast, undoCopy.picture(), r.undo, onDone, "Picture is back"); } catch (e) { toast(errMsg(e, "Couldn't remove the picture.")); } setBusy(false); };
  return {
    avatar: <span className="agpicbox"><button type="button" className="agpicbtn agpick" title="Change picture" aria-label={a.picture ? `Change ${a.name}'s picture` : `Upload a picture for ${a.name}`} disabled={busy} onClick={() => input.current?.click()}><AgAv a={a} size={56} />
      <span className="agcam" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg></span></button></span>,
    acts: <div className="row agpicacts">
      <button type="button" className="btn sm" disabled={busy} onClick={() => input.current?.click()}>{a.picture ? "Change picture" : "Upload picture"}</button>
      {a.picture && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void remove()}>Remove picture</button>}
    </div>,
    extra: <><input ref={input} type="file" accept={PIC_TYPES.join(",")} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) pick(f); }} />
      {crop && <CropDialog name={a.name} url={crop.url} onCancel={close} onSave={(b) => { close(); void upload(b); }} />}</>,
  };
}

// SPEC "Agent picture": crop to a square in the browser (200 px view, previews at 36 and 22 px), saved at 128 × 128
export const CROP_OUT = 128;
export function cropRect(w: number, h: number, z: number, x: number, y: number) {
  const s = Math.min(w, h) / z;
  return { s, sx: (w - s) / 2 + (x * (w - s)) / 2, sy: (h - s) / 2 + (y * (h - s)) / 2 };
}
function CropDialog({ name, url, onCancel, onSave }: { name: string; url: string; onCancel: () => void; onSave: (b: Blob) => void }) {
  const toast = useToast();
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [z, setZ] = useState(1), [x, setX] = useState(0), [y, setY] = useState(0);
  useEffect(() => { const i = new Image(); i.onload = () => setImg(i); i.onerror = () => { toast("Couldn't read that picture."); onCancel(); }; i.src = url; }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = img ? cropRect(img.naturalWidth, img.naturalHeight, z, x, y) : null;
  const view = (px: number) => (img && r ? <img src={url} alt="" style={{ position: "absolute", width: (img.naturalWidth * px) / r.s, height: (img.naturalHeight * px) / r.s, left: (-r.sx * px) / r.s, top: (-r.sy * px) / r.s, maxWidth: "none" }} /> : null);
  const save = () => {
    if (!img || !r) return;
    const cv = document.createElement("canvas");
    cv.width = cv.height = CROP_OUT;
    cv.getContext("2d")?.drawImage(img, r.sx, r.sy, r.s, r.s, 0, 0, CROP_OUT, CROP_OUT);
    cv.toBlob((b) => (b ? onSave(b) : toast("Couldn't crop the picture.")), "image/png");
  };
  return (
    <Dialog open onClose={onCancel} label={`Picture for ${name}`} className="tiny">
      <div className="dlgb stack cropm">
        <h2 style={{ margin: 0 }}>Picture for {name}</h2>
        <div className="row cropwrap">
          <div className="cropbox" style={{ width: 200, height: 200 }}>{view(200)}</div>
          <div className="stack croppv"><span className="small muted">Preview</span><span className="agav cpv" style={{ width: 36, height: 36 }}>{view(36)}</span><span className="agav cpv" style={{ width: 22, height: 22 }}>{view(22)}</span></div>
        </div>
        <label className="f stack"><span className="small">Zoom</span><input type="range" min={1} max={3} step={0.05} value={z} onChange={(e) => setZ(+e.target.value)} /></label>
        <div className="row" style={{ gap: 12 }}>
          <label className="f stack grow"><span className="small">Left – right</span><input type="range" min={-1} max={1} step={0.05} value={x} onChange={(e) => setX(+e.target.value)} /></label>
          <label className="f stack grow"><span className="small">Up – down</span><input type="range" min={-1} max={1} step={0.05} value={y} onChange={(e) => setY(+e.target.value)} /></label>
        </div>
        <span className="small muted">Shown as a rounded square everywhere the agent appears. Saved at 128 × 128.</span>
        <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><button type="button" className="btn" onClick={onCancel}>Cancel</button><button type="button" className="btn pri" disabled={!img} onClick={save}>Save picture</button></div>
      </div>
    </Dialog>
  );
}

// SPEC "Calls, last 7 days": one bar per day with its value above, errors as a thin red cap; a table for screen readers
function CallsChart({ m, lastSeenAt }: { m: Metrics; lastSeenAt: string | null }) {
  const ds = m.daily ?? [], max = Math.max(1, ...ds.map((x) => x.calls));
  const calls = ds.reduce((n, x) => n + x.calls, 0), errs = ds.reduce((n, x) => n + x.errors, 0);
  const dayOf = (iso: string) => new Date(`${iso}T12:00:00Z`);
  const wd = (iso: string, long = false) => dayName(dayOf(iso), { long, timeZone: "UTC" }); // a calendar day: no zone shift
  return (
    <section className="box mgbox"><div className="row" style={{ gap: 8 }}><h3 className="grow">Calls, last 7 days</h3><span className="t1 muted">{calls.toLocaleString()} call{calls === 1 ? "" : "s"}{errs ? ` · ${errs} error${errs === 1 ? "" : "s"}` : ""}</span></div>
      <div className="calls" aria-hidden="true">{ds.map((x, i) => (
        <div key={x.day} className={`cb${i === ds.length - 1 ? " today" : ""}`} title={`${wd(x.day, true)}: ${x.calls} call${x.calls === 1 ? "" : "s"}${x.errors ? `, ${x.errors} error${x.errors === 1 ? "" : "s"}` : ""}`}>
          <span className="cbv">{x.calls}</span>
          <span className="cbt">{x.errors > 0 && <i className="cbe" style={{ height: `${Math.min(30, Math.max(3, Math.round((x.errors / max) * 600)))}%` }} />}<i className="cbb" style={{ height: `${Math.max(2, Math.round((x.calls / max) * 100))}%` }} /></span>
          <span className="cbx">{i === ds.length - 1 ? "Today" : wd(x.day)}</span>
        </div>
      ))}</div>
      <table className="sr"><caption>Calls per day, last 7 days</caption><thead><tr><th scope="col">Day</th><th scope="col">Calls</th><th scope="col">Errors</th></tr></thead>
        <tbody>{ds.map((x) => <tr key={x.day}><th scope="row">{wd(x.day, true)}</th><td>{x.calls}</td><td>{x.errors}</td></tr>)}</tbody></table>
      <p className="t1 muted" style={{ margin: 0 }}>Last call {ago(lastSeenAt)}. Errors are calls Kumiban refused (no access, read-only board, too many requests).</p>
    </section>
  );
}
