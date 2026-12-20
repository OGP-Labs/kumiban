// SPDX-License-Identifier: FSL-1.1-MIT
// Share board (SPEC §7 Share board: visibility, add a person or invite a guest by email, who sees it and why, remove
// explicit members) and Board menu › Archived items (restore lists and cards, delete cards with undo).
import { boardHref } from "../integration/paths.ts";
import { useCallback, useEffect, useState } from "react";
import { undoCopy } from "./lib/undo-copy.ts";
import { archivedMeta } from "./lib/card-copy.ts";
import { useNavigate } from "react-router";
import type { BoardData, Card, List, ShareData } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Avatar } from "./components/avatars.tsx";
import { undoToast, useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { EMAIL, Select } from "./components/inputs.tsx";
import type { UndoRef } from "./components/toasts.tsx";
import { useBoards } from "./boards.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { LoadError, Pending } from "./loading.tsx";
import { addBoardMember, loadArchivedItems, loadBoardMembers, removeBoardMember, updateList } from "../integration/boards.ts";
import { sendInvitation, resendInvitation, revokeInvitation } from "../integration/members.ts";
import { destroyCard, restoreDeletedCard, updateCard } from "../integration/cards.ts";

const NEW = "__new"; // the "Invite a new guest by email…" choice
export function ShareDialog({ data, open, onClose, onVisibility }: { data: BoardData; open: boolean; onClose: () => void; onVisibility: (v: "workspace" | "private") => Promise<void> }) {
  const b = data.board;
  const { ws, reload } = useBoards();
  const toast = useToast();
  const [s, setS] = useState<ShareData | null>(null);
  const [pick, setPick] = useState("");
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(""); // "<Name> is the last member of this private board" (409 last_member)
  const nav = useNavigate();
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => loadBoardMembers<ShareData>(b.id).then((v) => { setS(v); setFailed(false); }, () => setFailed(true)), [b.id]);
  useEffect(() => { if (open) { setErr(""); setLast(""); void load(); } }, [open, load, b.visibility]);
  // Remove someone, or Leave yourself; a private board keeps its last member
  const removeOrLeave = async (p: { id: string; name: string }, self: boolean) => {
    setBusy(true); setLast("");
    try {
      const r = await removeBoardMember<{ undo?: UndoRef }>(b.id, p.id);
      // Undo (7 s) puts them back on the board (src/server/removals.ts)
      if (self && b.visibility === "private") { onClose(); undoToast(toast, `You left ${b.name}`, r.undo, () => reload().then(() => nav(boardHref(b))), `You're back on ${b.name}`); nav(`${wsBase()}`); return; }
      await load(); undoToast(toast, self ? `You left ${b.name}` : undoCopy.boardMember(p.name.split(/\s+/)[0] ?? p.name, b.name), r.undo, load, self ? `You're back on ${b.name}` : `${p.name} is back on the board.`);
    } catch (e) {
      if (e instanceof ApiErr && e.code === "last_member") setLast(e.message);
      else toast(e instanceof ApiErr ? e.message : "Couldn't save that. Try again.");
    } finally { setBusy(false); }
  };
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try { await fn(); await load(); if (ok) toast(ok); } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't save that. Try again."); } finally { setBusy(false); }
  };
  const invite = async () => {
    const em = email.trim().toLowerCase();
    if (!EMAIL.test(em)) { setErr("Enter a valid email address."); return; }
    setErr(""); setBusy(true);
    try {
      const r = await sendInvitation<{ emailSent?: boolean }>(ws.id, { email: em, role: "guest", boardId: b.id });
      setEmail(""); await load();
      toast(r.emailSent === false ? `Invited ${em} to ${b.name}, but the email couldn't be sent. Use Resend to try again.` : `Invited ${em} to ${b.name}.`);
    } catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't send the invite."); } finally { setBusy(false); }
  };
  const share = s?.canShare ?? false;
  // prototype shareModal: the add row starts on the first person not on the board, else the guest invite
  const chosen = pick || s?.candidates[0]?.id || NEW;
  // prototype shareModal(): one "add" row — pick a person, or "Invite a new guest by email…" and type the address
  const add = () => {
    if (chosen !== NEW) { void run(() => addBoardMember(b.id, chosen).then(() => setPick("")), "Added to the board."); return; }
    void invite();
  };
  const agents = data.agents ?? [];
  const roleOf = (r: string) => r[0]!.toUpperCase() + r.slice(1);
  return (
    <Dialog open={open} onClose={onClose} title={`Share ${b.name}`} className="sheet narrow shdlg">
      <div className="shb">
        <div className="f"><span aria-hidden="true">Who can see this board</span>
          <Select label="Who can see this board" disabled={!share} value={b.visibility} onChange={(v) => void onVisibility(v)} options={[{ value: "workspace", label: `Workspace — everyone in ${ws.name} except guests` }, { value: "private", label: "Private — only the people below" }]} />
        </div>
        {share && s && (<>
          <form className="addrow" onSubmit={(e) => { e.preventDefault(); add(); }} noValidate>
            <div className="grow"><Select label="Add a person" value={chosen} onChange={setPick}
              options={[...s.candidates.map((p) => ({ value: p.id, label: `${p.name}${p.role === "guest" ? " (guest)" : ""}` })), { value: NEW, label: "Invite a new guest by email…" }]} /></div>
            <input className="in grow" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="guest@client.com" aria-label="New guest email" aria-invalid={!!err} aria-describedby={err ? "sh-err" : undefined} style={{ flex: "1 1 180px" }} />
            <button type="submit" className="btn pri" aria-busy={busy || undefined} disabled={busy}>Add</button>
          </form>
          {err && <p className="ferr" id="sh-err" role="alert" style={{ margin: 0 }}>{err}</p>}
        </>)}
        {last && <div className="box stack lastmem" role="alert"><b className="t2">{last}</b><span className="t2 muted">A private board needs at least one member, or nobody could open it. Add someone else first, or switch it to Workspace so everyone in {ws.name} can see it.</span></div>}
        {!s && failed && <LoadError kind="rows" onRetry={() => void load()} />}
        {s && <div className="box shppl"><ul className="arlist" aria-label="Who can see it" style={{ listStyle: "none", margin: 0, padding: 0 }}>{s.people.map((p) => (
            <li key={p.id} className="shrow"><Avatar u={p} size={26} />
              <span className="grow" style={{ minWidth: 0 }}><b>{p.name}</b>{p.id === s.me && <> <span className="chip">You</span></>}<span className="t1" style={{ display: "block" }}>{roleOf(p.role)}{p.reason === "workspace" ? " · through the workspace" : ""}</span></span>
              {p.reason === "member" && p.id === s.me && <button type="button" className="btn sm ghost danger" disabled={busy} onClick={() => void removeOrLeave(p, true)} aria-label={`Leave ${b.name}`}>Leave</button>}
              {share && p.reason === "member" && p.id !== s.me && <button type="button" className="btn sm ghost danger" disabled={busy} onClick={() => void removeOrLeave(p, false)} aria-label={`Remove ${p.name} from this board`}>Remove</button>}
            </li>
          ))}
          {s.invitations.map((i) => (
            <li key={i.id} className="shrow"><span className="av avmail" aria-hidden="true"><Icon n="mail" size={13} /></span><span className="grow" style={{ minWidth: 0 }}><b>{i.email}</b> <span className="chip" title="Hasn't joined yet. Not billed until they do.">Invited</span><span className="t1" style={{ display: "block" }}>Guest</span></span>
              {i.canManage && <><button type="button" className="btn sm ghost" disabled={busy} onClick={() => void run(() => resendInvitation(ws.id, i.id), `Invite sent again to ${i.email}.`)} aria-label={`Resend the invite to ${i.email}`}>Resend</button>
                <button type="button" className="btn sm ghost danger" disabled={busy} onClick={() => void run(async () => { const r = await revokeInvitation<{ undo?: UndoRef }>(ws.id, i.id); undoToast(toast, undoCopy.invite(i.email), r.undo, load, `The invite to ${i.email} works again.`); })} aria-label={`Revoke the invite to ${i.email}`}>Revoke</button></>}
            </li>
          ))}
          </ul></div>}
        <div><div className="sec">Agents that can see it · {agents.length}</div>
          <div className="row wrap" style={{ gap: "var(--s-xs)" }}>{agents.length ? agents.map((a) => <span key={a.id} className="chipbtn" style={{ cursor: "default" }}><Avatar u={{ initials: a.initials, avatarColor: "", picture: a.picture }} size={22} agent />{a.name}</span>) : <span className="t2 muted">None</span>}</div>
          <p className="sample" style={{ margin: "var(--s-xs) 0 0" }}>An agent sees a board only if its owner can.</p></div>
      </div>
    </Dialog>
  );
}

// the archived route adds who archived each card (§11m.11)
type Archived = Card & { archivedBy: { type: "user" | "agent"; id: string } | null };

export function ArchivedItems({ data, open, onClose, onRestoreList, onRestoreCard }: { data: BoardData; open: boolean; onClose: () => void; onRestoreList: (l: List) => void; onRestoreCard: (k: Card) => void }) {
  const toast = useToast();
  const [tab, setTab] = useState<"cards" | "lists">("cards");
  const [a, setA] = useState<{ lists: List[]; cards: Archived[] } | null>(null);
  const [failed, setFailed] = useState(false);
  // a failed load says so with Retry (LoadError), never "No archived cards"
  const load = useCallback(() => loadArchivedItems<{ lists: List[]; cards: Archived[] }>(data.board.id).then((r) => { setFailed(false); setA(r); }, () => setFailed(true)), [data.board.id]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  const restoreCard = async (k: Card) => {
    try { await updateCard(k.id, { archived: false }); onRestoreCard({ ...k, archivedAt: null }); await load(); toast(`Restored ${k.ref}.`); } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't restore the card."); }
  };
  const restoreList = async (l: List) => {
    try { await updateList(l.id, { archived: false }); onRestoreList({ ...l, archivedAt: null }); await load(); toast(`Restored the list ${l.name}.`); } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't restore the list."); }
  };
  const deleteCard = async (k: Card) => {
    try {
      await destroyCard(k.id); await load();
      toast(undoCopy.cardDeleted(k.ref), { label: "Undo", run: () => { void restoreDeletedCard(k.id).then(load, () => toast("Couldn't undo.")); } });
    } catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't delete the card."); }
  };
  // prototype archiveModal "Archived cards · <board>"; the app also archives lists, so their tab shows when there are any
  const hasLists = !!a && a.lists.length > 0;
  const byName = (b: Archived["archivedBy"]) => !b ? "" : b.type === "agent" ? data.agents?.find((x) => x.id === b.id)?.name ?? "" : data.people.find((x) => x.id === b.id)?.name ?? "";
  const listName = (id: string) => data.lists.find((l) => l.id === id)?.name ?? a?.lists.find((l) => l.id === id)?.name ?? "";
  return (
    <Dialog open={open} onClose={onClose} title={`${hasLists ? "Archived items" : "Archived cards"} · ${data.board.name}`} className="sheet narrow">
      <div className="dlgb">
        {hasLists && <div className="row" role="tablist" aria-label="Archived items">
          <button type="button" role="tab" aria-selected={tab === "cards"} className={`btn sm${tab === "cards" ? "" : " ghost"}`} onClick={() => setTab("cards")}>Cards{a ? ` (${a.cards.length})` : ""}</button>
          <button type="button" role="tab" aria-selected={tab === "lists"} className={`btn sm${tab === "lists" ? "" : " ghost"}`} onClick={() => setTab("lists")}>Lists{a ? ` (${a.lists.length})` : ""}</button>
        </div>}
        <div role={hasLists ? "tabpanel" : undefined}>
          {!a && (failed ? <LoadError kind="rows" onRetry={() => void load()} /> : <Pending />)}
          {a && (tab === "cards" || !hasLists) && (a.cards.length === 0 ? <div className="empty">No archived cards on this board.</div> : <ul className="arlist">{a.cards.map((k) => (
            <li key={k.id} className="mrow"><span className="ref">{k.ref}</span><span className="who arcmeta"><b>{k.title}</b><span className="t1 muted">{archivedMeta(listName(k.listId), k.archivedAt, byName(k.archivedBy))}</span></span>
              <button type="button" className="btn sm" onClick={() => void restoreCard(k)}>Restore</button>
              <button type="button" className="btn sm ghost danger" onClick={() => void deleteCard(k)} aria-label={`Delete ${k.ref}`}>Delete</button>
            </li>
          ))}</ul>)}
          {a && hasLists && tab === "lists" && (a.lists.length === 0 ? <div className="empty">No archived lists on this board.</div> : <ul className="arlist">{a.lists.map((l) => (
            <li key={l.id} className="mrow"><span className="who"><b>{l.name}</b></span>
              {data.can.edit && <button type="button" className="btn sm" onClick={() => void restoreList(l)}>Restore</button>}
            </li>
          ))}</ul>)}
        </div>
      </div>
    </Dialog>
  );
}
