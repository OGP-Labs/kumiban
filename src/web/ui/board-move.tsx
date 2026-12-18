// SPDX-License-Identifier: FSL-1.1-MIT
// Board menu › Move to another workspace… (prototype layer p10 moveWsModal). Shown only to people
// who can create boards here and in at least one other workspace; the server checks it again. After the move: the toast
// "Moved to <workspace>" with Undo (7 s, ⌘Z), and "Moved to <workspace> by <name>" in the board's activity.
import { Pending } from "./loading.tsx";
import { useEffect, useState } from "react";
import type { MoveInfo } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { WsSquare } from "./components/avatars.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { undoCopy } from "./lib/undo-copy.ts";
import { loadBoardMoveInfo, moveBoardToWorkspace } from "../integration/boards.ts";

const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function MoveWorkspaceDialog({ boardId, onClose, onMoved }: { boardId: string; onClose: () => void; onMoved: (to: { id: string; name: string }, undo: { id: string } | null) => void }) {
  const [info, setInfo] = useState<MoveInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadBoardMoveInfo<MoveInfo>(boardId).then((r) => { setInfo(r); setTo(r.targets[0]?.id ?? null); }, (e) => setErr(e instanceof ApiErr ? e.message : "Couldn't load the workspaces."));
  }, [boardId]);
  const t = info?.targets.find((x) => x.id === to) ?? null;
  const go = async () => {
    if (!t || busy) return;
    setBusy(true);
    try {
      const r = await moveBoardToWorkspace<{ undo: { id: string } | null }>(boardId, { workspaceId: t.id });
      onMoved({ id: t.id, name: t.name }, r.undo);
    } catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't move the board."); setBusy(false); }
  };
  const c = info?.counts;
  return (
    <Dialog open onClose={onClose} title="Move to another workspace" className="narrow mvwsdlg">
      <div className="dlgb mvws">
        {err && <p className="ferr" role="alert" style={{ margin: 0 }}>{err}</p>}
        {!info && !err && <Pending />}
        {info && info.targets.length === 0 && <p className="t2" style={{ margin: 0 }}>You need to be able to create boards in another workspace to move this board.</p>}
        {info && c && t && (<>
          <p className="t2" style={{ margin: 0 }}><b>{info.board.name}</b> moves with everything on it. Pick where it goes.</p>
          <div className="mvpick">
            <b className="t2" id="mv-to">Move to</b>
            <div className="row wrap mvopts" role="radiogroup" aria-labelledby="mv-to">
              {info.targets.map((x) => (
                <button key={x.id} type="button" role="radio" aria-checked={x.id === to} className={`btn sm${x.id === to ? " on" : ""}`} onClick={() => setTo(x.id)}>
                  <WsSquare w={x} />{x.name}
                </button>
              ))}
            </div>
          </div>
          <div className="mvcols">
            <div><b className="t2">Moves with the board</b><ul>
              <li><b>{c.lists}</b> {c.lists === 1 ? "list" : "lists"}</li>
              <li><b>{c.cards}</b> cards, with checklists, comments and history</li>
              <li><b>{c.attachments}</b> {c.attachments === 1 ? "attachment" : "attachments"}</li>
              <li><b>{c.labels}</b> labels</li>
              <li><b>{c.decisions}</b> {c.decisions === 1 ? "decision, open or answered" : "decisions, open or answered"}</li>
            </ul></div>
            <div><b className="t2">Stays in {info.workspace.name}</b><ul>
              <li>Agents. {info.agents.length ? `${andList(info.agents)} ${info.agents.length === 1 ? "is" : "are"} taken off its cards; ${info.agents.length === 1 ? "its" : "their"} open questions are withdrawn.` : "None of its agents are lost."}</li>
              <li>Members. {t.lostPeople.length ? `${andList(t.lostPeople)} ${t.lostPeople.length === 1 ? "isn’t" : "aren’t"} in ${t.name} and lose${t.lostPeople.length === 1 ? "s" : ""} access. Cards they own go to you.` : `Everyone on it is in ${t.name}.`}</li>
              <li>Chats with agents, webhooks and Slack for this board.</li>
            </ul></div>
          </div>
          <div className="box t2 mvids">{t.prefixChanged
            ? <>Card ids change from <b className="mono">{info.board.prefix}-{info.sample}</b> to <b className="mono">{t.prefix}-{info.sample}</b>: {t.name} already has a {info.board.prefix} board. Numbers stay the same, and old links and ids keep working.</>
            : <>Card ids stay the same (<b className="mono">{info.board.prefix}-{info.sample}</b>). Old links keep working.</>}</div>
          <p className="t2 muted" style={{ margin: 0 }}>You can create boards in both workspaces, so you can move it. Everyone on the board sees “Moved to {t.name} by {info.you}” in its activity.</p>
        </>)}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          {(!info || info.targets.length > 0) && <button type="button" className="btn pri" disabled={!t || busy} onClick={() => void go()}>Move to {t?.name ?? "…"}</button>}
        </div>
      </div>
    </Dialog>
  );
}

// the toast after a move: "Moved to <workspace>", Undo moves it back (the server keeps it undoable for a few seconds)
export const movedToast = (ws: string) => undoCopy.moved(ws);
