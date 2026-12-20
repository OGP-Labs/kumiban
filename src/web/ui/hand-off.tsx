// SPDX-License-Identifier: FSL-1.1-MIT
// 1.2.0: Hand to another agent: a person moves an unpicked decision or chat to another agent that can see the
// board. The server checks who may take it (agentSees); this dialog only lists what it is told. The SPEC draws
// avatar and status rows, agents that can't see the board shown disabled, the "Only agents…" line, and the
// amber unpicked alert with Keep waiting remembered in this browser.
import { Pending } from "./loading.tsx";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import "./hand-off.css";
import { ApiErr } from "../integration/errors.ts";
import { Avatar } from "./components/avatars.tsx";
import { useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { isActive, sessProject, sortByStatus, statusText } from "../../shared/session-status.ts";
import type { SessionStatus } from "../../shared/session-status.ts";
import { handOffDecision, handOffSession, loadChatHandTargets, loadDecisionHandTargets, loadSessionHandTargets } from "../integration/chat.ts";

// `sub`: the status line under the name (session targets); else from canSee and live
export interface Target { id: string; name: string; initials: string; picture: string | null; canSee: boolean; live: boolean; sub?: string }
export interface Targets { agents: Target[]; board: { name: string } | null }
// kind "session" (v1.3.0): Hand to another session of the same agent; its open sessions are the rows
export function HandOffDialog({ from, load, send, onClose, onDone, kind = "agent" }: { from: string; load: () => Promise<Targets>; send: (id: string) => Promise<unknown>; onClose: () => void; onDone: (name: string) => void; kind?: "agent" | "session" | "decsess" }) {
  const [t, setT] = useState<Targets | null>(null);
  const [pick, setPick] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  // nothing is picked at first: Hand over waits for a choice (prototype handModal)
  useEffect(() => { load().then(setT, () => setT({ agents: [], board: null })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    const a = t?.agents.find((x) => x.id === pick && x.canSee);
    if (!a) return;
    setBusy(true); setErr("");
    try { await send(a.id); toast(`Handed to ${a.name}`); onDone(a.name); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't hand it over."); } finally { setBusy(false); }
  };
  const board = t?.board?.name;
  const picked = t?.agents.find((x) => x.id === pick && x.canSee);
  return (
    <Dialog open onClose={onClose} title={kind === "agent" ? "Hand to another agent" : "Hand to another session"} className="sheet narrow">
      <div className="dlgb stack">
        {kind === "decsess" ? <p className="t2 muted" style={{ margin: 0 }}>The session you pick gets the question as if it had asked it; the first session is told.</p>
          : kind === "session"
          ? <p className="t2 muted" style={{ margin: 0 }}>The session’s cards and open questions move to the session you pick. Its thread stays here, read-only.{board ? <> Only agents that can see <b>{board}</b> can take it.</> : null}</p>
          : <p className="t2 muted" style={{ margin: 0 }}>{from} hasn’t picked this up. The agent you pick gets it as if it had been asked, and {from} is told it was handed over.{board ? <> Only agents that can see <b>{board}</b> can take it.</> : null}</p>}
        {t === null ? <Pending kind="rows" /> : t.agents.length === 0 ? <p className="t2">{`No other ${kind === "agent" ? "agent" : "open session"} can see ${board ?? "this board"}.`}</p> : (
          <div role="radiogroup" aria-label="Hand to" className="stack handlist">
            {t.agents.map((a) => (
              <label key={a.id} className={`handrow${a.canSee ? "" : " off"}`}>
                <input type="radio" name="handto" value={a.id} checked={pick === a.id} disabled={!a.canSee} onChange={() => setPick(a.id)} />
                <Avatar u={{ initials: a.initials, avatarColor: "", name: a.name, picture: a.picture }} size={30} agent />
                <span className="grow handwho"><b className="t2 ell">{a.name}</b><span className="t1 muted">{a.sub ?? (!a.canSee ? `Can’t see ${board ?? "the board"}` : a.live ? "Has an open session" : "Will see it next time it runs")}</span></span>
              </label>
            ))}
          </div>
        )}
        {err && <p className="ferr" role="alert">{err}</p>}
        <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>Keep waiting</button><button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy || !pick} onClick={() => void go()}>{picked ? `Hand to ${picked.name}` : "Hand to…"}</button></div>
      </div>
    </Dialog>
  );
}
export const decisionTargets = (id: string) => loadDecisionHandTargets<Targets>(id);
export const chatTargets = (ws: string, agentId: string) => loadChatHandTargets<Targets>(ws, agentId);
export const handDecision = (id: string, agentId: string) => handOffDecision(id, { agentId });
// 1.22.0: one question to another open session of the asking agent
export const handDecisionSession = (id: string, sessionId: string) => handOffDecision(id, { sessionId });
// v1.3.0 Hand to another session: the agent's other open sessions (the server leaves out ended ones and the session itself)
interface SessTarget { id: string; status: SessionStatus; hint: string; boardId: string | null; repo: string | null; branch: string | null; lastSeenAt: string; cards: { ref: string }[] }
export const sessionTargets = async (ws: string, agentId: string, sid: string, a: { name: string; initials: string; picture?: string | null }, board: string | null, boardName: (id: string | null) => string | null): Promise<Targets> => {
  const r = await loadSessionHandTargets<{ sessions: SessTarget[] }>(ws, agentId, sid);
  return {
    board: board ? { name: board } : null,
    agents: sortByStatus(r.sessions).map((s) => ({
      id: s.id, name: `${a.name} · ${sessProject(boardName(s.boardId), s.repo)}`, initials: a.initials, picture: a.picture ?? null, canSee: true, live: isActive(s),
      sub: [statusText(s.status, { lastSeenAt: s.lastSeenAt, hint: false }), s.cards.length ? `Working on ${s.cards.map((k) => k.ref).join(" · ")}` : s.branch].filter(Boolean).join(" · "),
    })),
  };
};
export const handSession = (ws: string, agentId: string, sid: string, to: string) => handOffSession(ws, agentId, sid, { sessionId: to });

// "Keep waiting" is remembered in this browser, per decision or per chat message (no server state; storage may be off)
const waitKey = (k: string) => `kb.keepWaiting.${k}`;
export function keptWaiting(k: string) { try { return localStorage.getItem(waitKey(k)) === "1"; } catch { return false; } }
export function keepWaiting(k: string) { try { localStorage.setItem(waitKey(k), "1"); } catch { /* storage off: this visit only */ } }
export function useKeepWaiting(k: string): [boolean, () => void] {
  const [on, setOn] = useState(() => keptWaiting(k));
  useEffect(() => setOn(keptWaiting(k)), [k]);
  return [on, () => { keepWaiting(k); setOn(true); }];
}

// the amber-edged alert: under the message in chat, above the title on a decision
// v1.3.0: onHandSession offers Hand to another session (the owning session ended, or a session chat), first
// sessSecond (1.22.0): the asking session is still open, so Hand to another session sits after Hand to another agent
export function UnpickedBox({ agent, body, onHand, onHandSession, onWait, dec, sessSecond }: { agent: string; body: ReactNode; onHand?: () => void; onHandSession?: () => void; onWait: () => void; dec?: boolean; sessSecond?: boolean }) {
  return (
    <div className={`unpk${dec ? " dec" : ""}`} role="alert">
      <b className="small">No session of {agent} has picked this up</b>
      <span className="small muted">{body}</span>
      <div className="row wrap unpkact">{onHandSession && !sessSecond && <button type="button" className="btn sm pri" onClick={onHandSession}>Hand to another session</button>}{onHand && <button type="button" className={`btn sm${onHandSession && !sessSecond ? "" : " pri"}`} onClick={onHand}>Hand to another agent</button>}{onHandSession && sessSecond && <button type="button" className="btn sm" onClick={onHandSession}>Hand to another session</button>}<button type="button" className="btn sm ghost" onClick={onWait}>Keep waiting</button></div>
    </div>
  );
}
