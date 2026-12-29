// SPDX-License-Identifier: FSL-1.1-MIT
// A board proposal in the owner's chat with the agent (prototype layer p11): a decision-style card
// with Create board, Edit first (the new-board dialog, pre-filled) and Decline (an optional reason). The footer
// replaces the buttons once it is answered: created, edited then created, declined, expired, closed. Text is plain text.
import { IdLink } from "./components/id-link.tsx";
import { useState } from "react";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { BoardFields, draftOf, draftOut } from "./board-fields.tsx";
import type { BoardDraft } from "./board-fields.tsx";
import { repoProblem } from "./repo-field.tsx";
import { useBoards } from "./boards.tsx";
import { secretAt } from "./components/toasts.tsx";
import { MemoryForm } from "./memory-form.tsx";
import type { MemoryBody } from "./memory-form.tsx";
import { proposalResult, scopeName, scopeValue, typeLabel } from "./lib/memory-view.ts";
import type { MemoryProposalView } from "./lib/memory-view.ts";
import "./proposal.css";
import "./memory.css"; // the uppercase type tag (.memtype)
import { wsBase } from "../integration/ws-path.ts";
import { PROPOSAL_DAYS, boardLimitMessage } from "../../shared/boards.ts";
import { isStaff } from "../../shared/access.ts";
import { UpgradeButton } from "./billing.tsx";
import { answerProposal } from "../integration/proposals.ts";
import { clockTime, dateTime } from "../../shared/dates.ts";

export type { MemoryProposalView };
export interface ProposalView {
  kind?: "board"; id: string; workspaceId: string; status: "pending" | "created" | "declined" | "expired" | "closed"; name: string; prefix: string; lists: string[]; repo: string | null; reason: string | null;
  visibility: "workspace" | "private"; boardId: string | null; edited: boolean; note: string | null; limit: boolean; at: string; decidedAt: string | null; expiresAt: string;
}
const hm = (s: string) => clockTime(s); // src/shared/dates.ts, the one format
// prototype propsender (chat.js item 24): the agent's picture, its name and when it proposed, above the card
const Sender = ({ avatar, agent, at }: { avatar: ReactNode; agent: string; at: string }) => <div className="propsender">{avatar}<b>{agent}</b><span className="t1 muted"><time dateTime={at} title={dateTime(at)}>{hm(at)}</time></span></div>;
const daysLeft = (expires: string) => Math.max(1, Math.ceil((Date.parse(expires) - Date.now()) / 86400e3));

export function ProposalCard({ p, agent, avatar, workspace, onChanged }: { p: ProposalView; agent: string; avatar?: ReactNode; workspace: string; onChanged: () => void }) {
  const nav = useNavigate();
  const { ws } = useBoards();
  const [declining, setDeclining] = useState(false);
  const [why, setWhy] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = p.status === "pending";
  const run = async (path: string, body: unknown) => {
    setBusy(true); setErr(null);
    try { await answerProposal(p.id, path, body); setDeclining(false); setEditing(false); onChanged(); return true; }
    catch (e) {
      if (e instanceof ApiErr && e.code === "plan_limit") { setLimit(e.message); setEditing(false); onChanged(); }
      else { setErr(e instanceof ApiErr ? e.message : "Couldn't do that. Try again."); if (e instanceof ApiErr && e.status === 409) onChanged(); }
      return false;
    } finally { setBusy(false); }
  };
  const visible = p.visibility === "private" ? "Only you (private)" : `Everyone in ${workspace}`;
  const limitNote = limit ?? (p.limit ? boardLimitMessage(workspace) : null);
  let foot = null;
  if (pending) foot = (<>
    {limitNote && <div className="propnote" role="alert"><Icon n="info" size={15} /><span>{limitNote}</span><UpgradeButton ws={ws} /></div>}
    {err && <p className="ferr small" role="alert">{err}</p>}
    {declining
      ? <form className="stack propdecl" onSubmit={(e) => { e.preventDefault(); void run("decline", { note: why }); }}>
          <label className="f">Tell {agent} why (optional)<input className="in sm" name="why" maxLength={200} placeholder="e.g. Use the Payments v2 board" autoComplete="off" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          <div className="row propbtns"><button type="submit" className="btn sm danger" disabled={busy}>Decline</button><button type="button" className="btn sm ghost" onClick={() => setDeclining(false)}>Cancel</button></div>
        </form>
      : <div className="row wrap propbtns">
          <button type="button" className="btn sm pri" aria-busy={busy || undefined} disabled={busy} onClick={() => void run("create", {})}>Create board</button>
          <button type="button" className="btn sm" disabled={busy} onClick={() => setEditing(true)}>Edit first</button>
          <button type="button" className="btn sm ghost" disabled={busy} onClick={() => setDeclining(true)}>Decline</button>
        </div>}
    <span className="t1 muted">Only you can answer this. It expires in {daysLeft(p.expiresAt)} day{daysLeft(p.expiresAt) === 1 ? "" : "s"} and {agent} is told.</span>
  </>);
  else {
    // the header shows the answer's time once it is answered (prototype propCard)
    if (p.status === "created") foot = <div className="propres ok"><Icon n="check" size={15} /><span>You created {p.boardId ? <IdLink kind="board" id={p.boardId}>{p.name}</IdLink> : p.name}{p.edited ? " after editing it" : ""}. {agent} was added and told to add its cards there. Its first card showing up is your confirmation.</span></div>;
    else if (p.status === "declined") foot = <div className="propres"><Icon n="x" size={15} /><span>You declined it{p.note ? `: “${p.note}”.` : "."} {agent} was told.</span></div>;
    else if (p.status === "expired") foot = <div className="propres"><Icon n="info" size={15} /><span>No answer in {PROPOSAL_DAYS} days, so it expired. {agent} was told and can propose again.</span></div>;
    else foot = <div className="propres"><Icon n="info" size={15} /><span>Closed: you can’t create boards in {workspace} any more, so {agent} was told no.</span></div>;
  }
  const at = p.decidedAt ?? p.at;
  return (<>
    {avatar && <Sender avatar={avatar} agent={agent} at={p.at} />}
    <div className={`prop ${pending ? "pending" : p.status}`} role="group" aria-label={`Board proposal from ${agent}`}>
      <div className="prophd"><span className={`ptag${pending ? " on" : ""}`}><Icon n="decision" size={13} /> Board proposal</span><span className="t1 muted">{agent} · <time dateTime={at} title={dateTime(at)}>{hm(at)}</time></span></div>
      <div className="row propttl"><b className="propname">{p.name}</b><span className="mono t1 muted">{p.prefix}-1, {p.prefix}-2…</span></div>
      {p.reason && <p className="propwhy">“{p.reason}”</p>}
      <div className="tgrid">
        <span className="muted">Lists</span><div className="row wrap proplists">{p.lists.map((l, i) => <span key={i} className="chip c-n">{l}</span>)}</div>
        {p.repo && <><span className="muted">Repository</span><span className="mono">{p.repo}</span></>}
        <span className="muted">Visible to</span><span>{visible}</span>
      </div>
      {foot}
      {editing && <EditFirst p={p} agent={agent} busy={busy} err={err} onClose={() => { setEditing(false); setErr(null); }} onSave={(v) => void run("create", v)} />}
    </div>
  </>);
}

// Edit first: the new-board dialog, pre-filled (the board form is shared with New board, src/web/ui/board-fields.tsx)
function EditFirst({ p, agent, busy, err, onClose, onSave }: { p: ProposalView; agent: string; busy: boolean; err: string | null; onClose: () => void; onSave: (v: { name: string; prefix: string; lists: string[]; visibility: "workspace" | "private"; repo: string | null }) => void }) {
  const [d, setD] = useState<BoardDraft>(() => draftOf({ name: p.name, prefix: p.prefix, lists: p.lists, repo: p.repo ?? "" }));
  const [nameErr, setNameErr] = useState<string | null>(null);
  const save = () => {
    if (busy) return;
    if (!d.name.trim()) { setNameErr("Name the board."); return; }
    setNameErr(null);
    if (repoProblem(d.repo)) return;
    onSave(draftOut(d));
  };
  return (
    <Dialog open onClose={onClose} title="New board" className="sheet narrow propedit">
      <div className="stack dlgb">
        <p className="t2 muted propfrom">From {agent}’s proposal. Change what you like; creating it answers the proposal.</p>
        <BoardFields ws={p.workspaceId} d={d} set={setD} onCreate={save} nameErr={nameErr} repo repoHint={`${agent} works here when it runs in this repository. Leave empty to link none.`} />
        {err && <p className="ferr" role="alert">{err}</p>}
        <div className="row propfoot"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy} onClick={save} title="Create board (Ctrl+Enter)">Create board</button></div>
      </div>
    </Dialog>
  );
}

/* ---------- a memory proposal (v1.3.0, SPEC §6.2d) ---------- */
// In the agent owner's main chat, and at the top of the Memory tab for owners and admins: the sender with the
// "from <repo · branch>" line, the amber tag while it waits, title, Type / Why / For, then Add to memory, Edit first
// (the entry form) and Decline. Without editMemory for its scope the viewer reads "An owner or admin adds this" and
// may still decline their own agent's proposal. Everything here is plain text.
export function MemoryProposalCard({ p, onChanged, sender = true, avatar }: { p: MemoryProposalView; onChanged: () => void; sender?: boolean; avatar?: ReactNode }) {
  const { boards, ws } = useBoards();
  const staff = isStaff(ws.role);
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errAt, setErrAt] = useState<"title" | "why" | null>(null);
  const agent = p.agent?.name ?? "The agent";
  const pending = p.status === "pending";
  const run = async (path: "add-memory" | "decline", body: unknown) => {
    setBusy(true); setErr(null);
    try { await answerProposal(p.id, path, body); setDeclining(false); setEditing(false); onChanged(); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't do that. Try again."); setErrAt(secretAt(e)); if (e instanceof ApiErr && (e.status === 409 || e.status === 404)) onChanged(); }
    finally { setBusy(false); }
  };
  const where = scopeName(p);
  let foot = null;
  if (pending) foot = (<>
    {err && <p className="ferr small" role="alert">{err}</p>}
    {declining
      ? <form className="stack propdecl" onSubmit={(e) => { e.preventDefault(); void run("decline", { note }); }}>
          <label className="f">Tell {agent} why (optional)<input className="in sm" name="why" maxLength={200} placeholder="e.g. That's a code rule: put it in the repository" autoComplete="off" autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="row propbtns"><button type="submit" className="btn sm danger" disabled={busy}>Decline</button><button type="button" className="btn sm ghost" onClick={() => setDeclining(false)}>Cancel</button></div>
        </form>
      : (p.canAdd || p.canDecline) && <div className="row wrap propbtns">
          {p.canAdd && <button type="button" className="btn sm pri" aria-busy={busy || undefined} disabled={busy} onClick={() => void run("add-memory", {})}>Add to memory</button>}
          {p.canAdd && <button type="button" className="btn sm" disabled={busy} onClick={() => setEditing(true)}>Edit first</button>}
          {p.canDecline && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => setDeclining(true)}>Decline</button>}
        </div>}
    <span className="t1 muted">{p.canAdd ? `${where === "Whole workspace" ? "An owner or admin can answer" : "You, an owner or an admin can answer"}. Every agent on ${where} will see it.` : p.addNote ? `${p.addNote}. It’s waiting for them in Memory.` : "Waiting for an owner or an admin."}</span>
  </>);
  else {
    const when = p.decidedAt ? <> · <time className="proptime" dateTime={p.decidedAt} title={dateTime(p.decidedAt)}>{hm(p.decidedAt)}</time></> : null;
    foot = <div className={`propres${p.status === "added" ? " ok" : ""}`}><Icon n={p.status === "added" ? "check" : p.status === "declined" ? "x" : "info"} size={15} /><span>{proposalResult(p, agent)}{when}</span></div>;
  }
  const save = (b: MemoryBody) => void run("add-memory", b);
  return (<>
    {avatar && <Sender avatar={avatar} agent={agent} at={p.at} />}
    <div className={`prop memprop ${pending ? "pending" : p.status}`} role="group" aria-label={`Memory proposal from ${agent}`}>
      <div className="prophd">
        <span className={`ptag${pending ? " on" : ""}`}><Icon n="decision" size={13} /> Memory proposal</span>
        <span className="t1 muted">{sender && p.from ? <span className="memfrom">{p.from.line} · </span> : null}<time dateTime={p.at} title={dateTime(p.at)}>{hm(p.at)}</time></span>
      </div>
      {!sender && <div className="t1 muted memsender">{agent}{p.from ? ` · ${p.from.line}` : ""}</div>}
      <b className="propname">{p.title}</b>
      <div className="tgrid">
        <span className="muted">Type</span><span><span className="memtype">{typeLabel(p.type)}</span></span>
        {p.why && <><span className="muted">Why</span><span className="memtxt">{p.why}</span></>}
        <span className="muted">For</span><span>{where}</span>
      </div>
      {foot}
      {editing && <MemoryForm title="Edit, then add to memory" save="Add to memory" initial={{ title: p.title, type: p.type, why: p.why, scope: scopeValue(p) }}
        boards={(boards ?? []).filter((b) => !b.archivedAt)} workspaceOk={staff} busy={busy} err={err} errAt={errAt} onClose={() => { setEditing(false); setErr(null); setErrAt(null); }} onSave={save} />}
    </div>
  </>);
}

/* ---------- a waiting memory proposal as a compact row (prototype memoryView, item 12): the Memory tab ---------- */
// Type tag, title, why, "{scope} · proposed by {agent} · {ago}", then Add, Edit first and Decline as the viewer may.
export function MemoryProposalRow({ p, onChanged, ago }: { p: MemoryProposalView; onChanged: () => void; ago: (iso: string) => string }) {
  const { boards, ws } = useBoards();
  const staff = isStaff(ws.role);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [errAt, setErrAt] = useState<"title" | "why" | null>(null);
  const agent = p.agent?.name ?? "an agent";
  const run = async (path: "add-memory" | "decline", body: unknown) => {
    setBusy(true); setErr(null);
    try { await answerProposal(p.id, path, body); setEditing(false); onChanged(); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't do that. Try again."); setErrAt(secretAt(e)); if (e instanceof ApiErr && (e.status === 409 || e.status === 404)) onChanged(); }
    finally { setBusy(false); }
  };
  return (
    <li className="memrow mempendrow">
      <span className="memtype">{typeLabel(p.type)}</span>
      <div className="memmain">
        <b className="t2 memtxt">{p.title}</b>
        {p.why && <div className="memwhy memtxt">{p.why}</div>}
        <div className="memmeta">{scopeName(p)} · proposed by {agent}{p.from?.repo ? ` ${p.from.line}` : ""} · <time dateTime={p.at} title={dateTime(p.at)}>{ago(p.at)}</time></div>
        {err && <p className="ferr small" role="alert">{err}</p>}
      </div>
      <span className="row memacts">
        {p.canAdd && <button type="button" className="btn sm pri" aria-busy={busy || undefined} disabled={busy} onClick={() => void run("add-memory", {})}>Add</button>}
        {p.canAdd && <button type="button" className="btn sm" disabled={busy} onClick={() => setEditing(true)}>Edit first</button>}
        {p.canDecline && <button type="button" className="btn sm ghost" disabled={busy} onClick={() => void run("decline", {})}>Decline</button>}
      </span>
      {editing && <MemoryForm title="Edit, then add to memory" save="Add to memory" initial={{ title: p.title, type: p.type, why: p.why, scope: scopeValue(p) }}
        boards={(boards ?? []).filter((b) => !b.archivedAt)} workspaceOk={staff} busy={busy} err={err} errAt={errAt} onClose={() => { setEditing(false); setErr(null); setErrAt(null); }} onSave={(b: MemoryBody) => void run("add-memory", b)} />}
    </li>
  );
}
