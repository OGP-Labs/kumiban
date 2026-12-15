// SPDX-License-Identifier: FSL-1.1-MIT
// Board settings (prototype screens/board-settings.js): Edit board, Agent workflow and Repository dialogs.
import { Fragment, useEffect, useState } from "react";
import { boardKey, keyName } from "../../shared/palette.ts";
import type { PaletteKey } from "../../shared/palette.ts";
import { LIST_STEPS, STAGES, STAGE_NAME, STEP_CHECKS, effectiveWorkflow, flowMap, stepLists, workflowProblem } from "../../shared/workflow.ts";
import type { Stage, StepStage, Workflow } from "../../shared/workflow.ts";
import type { BoardRef, Card, List } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { Select } from "./components/inputs.tsx";
import { colorVar } from "./components/icons.tsx";
import { BOARD_COLORS, useBoards } from "./boards.tsx";
import { RepoField, repoProblem } from "./repo-field.tsx";
import { cleanPrefix } from "./lib/board-draft.ts";
import { saveBoard } from "../integration/boards.ts";
import { loadGithubRepos } from "../integration/settings.ts";
import type { GhRepoRow } from "./lib/repo-copy.ts";
import { isStaff } from "../../shared/access.ts";

// Board menu › Name, colour and visibility (prototype boardModal "Edit board"): name, who can see it, colour swatches
// 1.3.2: and the card id prefix (prototype boardModal "Card id prefix"; PATCH /api/boards/:id `prefix`)
// 1.4.0 (prototype boardModal): owners and admins also get the Linked repository select when GitHub is connected (the
// organisation's repositories, "— linked to <board>" disabled), else "Connect GitHub in Settings › GitHub…"
export function EditBoardDialog({ board: b, canShare, onClose, onSave }: { board: BoardRef; canShare: boolean; onClose: () => void; onSave: (p: Partial<BoardRef>) => Promise<string | null> }) {
  const ws = useBoards().ws;
  const staff = isStaff(ws.role);
  const [gh, setGh] = useState<GhRepoRow[] | null | undefined>(undefined); // undefined while loading, null when not connected
  const [repo, setRepo] = useState(b.repo ?? "");
  useEffect(() => {
    if (!staff) return;
    let gone = false;
    loadGithubRepos<{ account: { login: string } | null; repos: GhRepoRow[] }>(ws.id).then((r) => { if (!gone) setGh(r.account ? r.repos : null); }, () => { if (!gone) setGh(null); });
    return () => { gone = true; };
  }, [staff, ws.id]);
  const [name, setName] = useState(b.name);
  const [prefix, setPrefix] = useState(b.prefix);
  const [prefixErr, setPrefixErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [vis, setVis] = useState(b.visibility);
  const [color, setColor] = useState<string>(boardKey(b.color));
  const submit = async () => {
    const n = name.trim(); if (!n) return;
    if (!prefix) { setPrefixErr("Use 1 to 5 letters or digits."); return; }
    const p: Partial<BoardRef> = {}; if (n !== b.name) p.name = n; if (vis !== b.visibility) p.visibility = vis; if (color !== boardKey(b.color)) p.color = color; if (prefix !== b.prefix.toUpperCase()) p.prefix = prefix; if (staff && gh && repo !== (b.repo ?? "")) p.repo = repo || null;
    setBusy(true); const err = await onSave(p); setBusy(false); setPrefixErr(err);
  };
  return (
    <Dialog open onClose={onClose} title="Edit board" className="sheet narrow">
      <form className="dlgb ebgrid" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="f">Board name<input className="in" data-autofocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mobile app v3" /></label>
        <label className="f">Card id prefix<input className="in mono ebprefix" value={prefix} maxLength={5} autoComplete="off" aria-invalid={!!prefixErr || undefined} aria-describedby="eb-prefix-h" onChange={(e) => { setPrefix(cleanPrefix(e.target.value)); setPrefixErr(null); }} />
          {prefixErr ? <span id="eb-prefix-h" className="ferr small" role="alert">{prefixErr}</span> : <span id="eb-prefix-h" className="t1 muted">Cards will be {prefix || "…"}-1, {prefix || "…"}-2…</span>}</label>
        {canShare && <div className="f ebfull"><span>Visibility</span><Select label="Visibility" value={vis} onChange={setVis} options={[{ value: "workspace", label: `Workspace — everyone in ${ws.name} except guests` }, { value: "private", label: "Private — only people added to the board" }]} /></div>}
        {staff && gh !== undefined && (gh
          ? <div className="f ebfull"><span>Linked repository</span><Select label="Linked repository" value={repo} onChange={setRepo} options={[{ value: "", label: "None" }, ...(b.repo && !gh.some((r) => r.repo === b.repo) ? [{ value: b.repo, label: b.repo }] : []), ...gh.map((r) => { const other = r.board && r.board.id !== b.id ? r.board : null; return { value: r.repo, label: `${r.repo}${other ? ` — linked to ${other.name}` : ""}`, disabled: !!other }; })]} />
            <span className="sample">Agent sessions working in this repository show up on this board, and their decisions land here. One repository per board.</span></div>
          : <div className="t2 muted ebfull">Connect GitHub in Settings › GitHub to link a repository to this board.</div>)}
        <fieldset className="ebfull ebsw"><legend>Colour</legend><div className="row wrap">{BOARD_COLORS.map((c) => <button key={c} type="button" className={`sw${c === color ? " on" : ""}`} aria-pressed={c === color} aria-label={keyName(c as PaletteKey)} style={{ background: colorVar(c) }} onClick={() => setColor(c)} />)}</div></fieldset>
        <div className="row ebfull" style={{ justifyContent: "flex-end" }}><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn pri" aria-busy={busy || undefined} disabled={busy || !name.trim()}>Save</button></div>
      </form>
    </Dialog>
  );
}

// Board menu › Agent workflow (1.2.0; owners and admins): each stage's list, inferred from list names until saved
export function WorkflowDialog({ board, lists, onClose, onSaved }: { board: BoardRef; lists: List[]; onClose: () => void; onSaved: (w: Workflow | null) => void }) {
  const [w, setW] = useState<Workflow>(() => effectiveWorkflow(board.workflow, lists));
  // who may adopt decisions no session picked up, when the asking agent's sessions are gone
  const [same, setSame] = useState(board.adoptSameOwner ?? true);
  const [others, setOthers] = useState(board.adoptOthers ?? false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // undefined keeps the inferred default (nothing stored); null goes back to it
  const save = async (next: Workflow | null | undefined) => {
    setBusy(true); setErr("");
    try { const r = await saveBoard<{ board: BoardRef }>(board.id, { workflow: next, adoptSameOwner: same, adoptOthers: others }); onSaved(r.board.workflow ?? null); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't save the agent workflow."); } finally { setBusy(false); }
  };
  // v1.3.1: Agents stop before at or left of an agent stage's list is refused; shown here before saving
  const problem = workflowProblem(w, lists);
  const HINT: Record<Stage, string> = { working: "when an agent starts the card", self_review: "when it checks its own work", review: "when it’s ready for a person, or posts a pull request link", people_only: "agents don’t move cards here or further on their own; a person can still ask one to" };
  return (
    <Dialog open onClose={onClose} title="Agent workflow" className="sheet narrow">
      <form className="dlgb wflow" onSubmit={(e) => { e.preventDefault(); void save(!board.workflow && JSON.stringify(w) === JSON.stringify(effectiveWorkflow(null, lists)) ? undefined : w); }}>
        <label className="row wfon"><input type="checkbox" role="switch" checked={w.on} onChange={(e) => setW({ ...w, on: e.target.checked })} /> <span><b>Move cards as agents work</b><span className="small muted" style={{ display: "block" }}>When an agent reports what it’s doing, Kumiban moves its card to the matching list. A card never moves backwards, and stays put for 10 minutes after a person moves it back.</span></span></label>
        {/* SPEC §11e item 7: the board's lists in order; outlined = an agent stage moves cards into it, dashed = people only */}
        <div className="wfmap" role="list" aria-label="How cards move">{flowMap(w, lists).map((x, i) => (
          <Fragment key={x.id}>{i > 0 && <Icon n="chevr" size={12} />}<span role="listitem" className={x.kind} title={x.title || undefined}>{x.name}{x.title && <span className="sr"> ({x.title})</span>}</span></Fragment>
        ))}</div>
        <span className="small muted wfkey">Outlined: agents move cards into it. Dashed: people only.</span>
        <div>{STAGES.map((st) => (
          <div key={st} className="wfrow">
            <label htmlFor={`wf-${st}`}><b>{STAGE_NAME[st]}</b><span className="small muted" style={{ display: "block" }}>{HINT[st]}</span></label>
            <select id={`wf-${st}`} className="in" disabled={!w.on} aria-invalid={problem && st === "people_only" ? true : undefined} aria-describedby={problem && st === "people_only" ? "wf-problem" : undefined} value={w[st] ?? ""} onChange={(e) => setW({ ...w, [st]: e.target.value || null })}>
              <option value="">None</option>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        ))}</div>
        {problem && <p className="ferr wferr" role="alert" id="wf-problem"><Icon n="alert" size={14} /><span>{problem}</span></p>}
        <p className="small muted" style={{ margin: 0 }}>{board.workflow ? "Saved for this board." : "Guessed from the list names. Save to keep it even if lists are renamed."}</p>
        <StepsBox saved={!!board.workflow} w={w} lists={lists} />
        <fieldset className="wfadopt"><legend><b>Unpicked decisions</b><span className="small muted" style={{ display: "block" }}>When the agent that asked has no session left, a new session on this board may take its open or answered questions.</span></legend>
          <label className="row"><input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} /> Agents of the same person may adopt them</label>
          <label className="row"><input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} /> Other people's agents may adopt them</label>
        </fieldset>
        {err && err !== problem && <p className="ferr" role="alert">{err}</p>}
        <div className="row" style={{ justifyContent: "flex-end" }}>{board.workflow && <button type="button" className="btn ghost" disabled={busy} onClick={() => void save(null)}>Use list names</button>}<button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn pri" aria-busy={busy || undefined} aria-describedby={problem ? "wf-problem" : undefined} title={problem ? "Fix ‘Agents stop before’ first" : undefined} disabled={busy || !!problem}>Save</button></div>
      </form>
    </Dialog>
  );
}

// SPEC §11i item 4: what agents are told in each list, read-only: the list steps (src/shared/workflow.ts
// LIST_STEPS, what the server gives agents) for the mapping on screen, in board order, plus the list after Agents stop
// before ("Live"). Only a saved mapping has steps.
const STEP_TAG: Record<StepStage, string> = { ...STAGE_NAME, live: "Live" };
function StepsBox({ saved, w, lists }: { saved: boolean; w: Workflow; lists: List[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const L = saved ? stepLists(w, lists) : [];
  const stop = L.find((x) => x.stage === "people_only")?.name ?? STAGE_NAME.people_only;
  return (
    <section className="stack wfstepsbox" aria-labelledby="wfst" style={{ gap: "var(--s-xs)" }}>
      <b className="t2" id="wfst">What agents are told in each list</b>
      <span className="t1 muted">An agent gets these when its card moves into the list. Kumiban checks what it can and tells the agent what’s missing; it only refuses moving a card into {stop} before its pull request is merged. The steps come with the board’s template and can’t be edited yet.</span>
      {!saved ? <p className="t1 muted" style={{ margin: 0 }}>Save this workflow to give its lists their steps. A guessed one has none.</p>
        : !L.length ? <p className="t1 muted" style={{ margin: 0 }}>No list is mapped, so agents get no steps.</p>
        : <ul className="wfsteps">{L.map((x) => {
          const st = LIST_STEPS[x.stage];
          return (
            <li key={x.id}><details open={open === x.id}>
              <summary onClick={(e) => { e.preventDefault(); setOpen(open === x.id ? null : x.id); }}>
                <b className="t2 ell">{x.name}</b><span className="chip c-n">{STEP_TAG[x.stage]}</span>
                <span className="t1 muted grow" style={{ textAlign: "right" }}>{st.before.length} to check · {st.after.length ? `${st.after.length} to do` : "nothing to do"}</span><Icon n="chevr" size={13} />
              </summary>
              <div className="wfstepcols">
                <div><span className="wfsh">When a card arrives</span><ul>{st.before.map((c) => <li key={c}>{STEP_CHECKS[c].rule}</li>)}</ul></div>
                <div><span className="wfsh">Then</span>{st.after.length ? <ol>{st.after.map((t) => <li key={t}>{t}</li>)}</ol> : <p className="t1 muted" style={{ margin: 0 }}>Nothing: the work is done.</p>}</div>
              </div>
            </details></li>
          );
        })}</ul>}
    </section>
  );
}

// Linked repository (owners and admins; prototype repoModal): agent sessions in this repository land on this board
// (SPEC "Sessions, repositories and boards"); intro line, the picker, Unlink (danger, left), Cancel and Save
export function RepoDialog({ board, ws, onClose, onSaved }: { board: BoardRef; ws: string; onClose: () => void; onSaved: (repo: string | null) => void }) {
  const [v, setV] = useState(board.repo ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (repo: string | null) => {
    if (repo && repoProblem(repo)) return;
    setBusy(true); setErr("");
    try { const r = await saveBoard<{ board: BoardRef }>(board.id, { repo }); onSaved(r.board.repo ?? null); }
    catch (e) { setErr(e instanceof ApiErr ? e.message : "Couldn't save the repository."); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Linked repository" className="sheet tiny">
      <form className="dlgb" onSubmit={(e) => { e.preventDefault(); void save(v.trim() || null); }}>
        <p className="t2 muted" style={{ margin: 0 }}>Agent sessions running in this repository show on <b>{board.name}</b>, and their questions land here.</p>
        <RepoField ws={ws} value={v} onChange={(x) => { setV(x); setErr(""); }} boardId={board.id} autoFocus err={err || null} />
        <div className="row" style={{ gap: 8 }}>{board.repo && <button type="button" className="btn ghost danger" disabled={busy} onClick={() => void save(null)}>Unlink</button>}<span className="grow" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn pri" aria-busy={busy || undefined} disabled={busy}>Save</button></div>
      </form>
    </Dialog>
  );
}
