// SPDX-License-Identifier: FSL-1.1-MIT
// Name, card id prefix, lists (add, remove, reorder), visibility and linked repository: the board form shared by the
// New board dialog and a board proposal's Edit first (1.2.0). Not a <form>: Enter in a field never creates the board
// (src/web/ui/lib/board-draft.ts enterAction); the dialog's Create board button or Cmd/Ctrl+Enter does.
import { useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Icon } from "./components/icons.tsx";
import { MAX_LISTS, addListAfter, cleanPrefix, enterAction, moveList, prefixOf, removeList } from "./lib/board-draft.ts";
import { DEFAULT_BOARD_LISTS } from "../../shared/workflow.ts";
import { RepoField, REPO_HINT } from "./repo-field.tsx";
import "./proposal.css";

export interface BoardDraft { name: string; prefix: string; prefixTouched: boolean; lists: string[]; visibility: "workspace" | "private"; repo: string }
export const draftOf = (o: Partial<Omit<BoardDraft, "prefixTouched">> = {}): BoardDraft => ({ name: o.name ?? "", prefix: o.prefix ?? "", prefixTouched: !!o.prefix, lists: o.lists?.length ? o.lists : [...DEFAULT_BOARD_LISTS], visibility: o.visibility ?? "workspace", repo: o.repo ?? "" });
export const draftOut = (d: BoardDraft) => ({ name: d.name.trim(), prefix: d.prefix.trim() || prefixOf(d.name), lists: d.lists.map((l) => l.trim()).filter(Boolean), visibility: d.visibility, repo: d.repo.trim() || null });

// afterName: New board puts "Start from" right under the name (prototype newBoardModal, SPEC §7 New board)
// the up and down arrows beside each list (prototype listRows: inline sv(path, 14))
function Arrow({ d }: { d: string }) {
  return <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

export function BoardFields({ ws, d, set, onCreate, nameErr, repo, repoHint, repoErr, nameMax = 60, afterName, children, sections = false }: {
  ws: string; d: BoardDraft; set: (f: (d: BoardDraft) => BoardDraft) => void; onCreate: () => void; nameErr?: string | null; repo: boolean; repoHint?: string; repoErr?: string | null; nameMax?: number; afterName?: ReactNode; children?: ReactNode;
  // 1.26.0 (SPEC §11o item 3, New board): a long form: name and prefix on one row, Start from, Lists; "Who sees it"
  // (Visibility and Colour side by side); "Code" (Linked repository)
  sections?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const focusList = (i: number) => requestAnimationFrame(() => box.current?.querySelector<HTMLInputElement>(`[data-list="${i}"]`)?.focus());
  const key = (e: KeyboardEvent, field: "list" | "input", i = -1) => {
    const a = enterAction(e.nativeEvent, field);
    if (!a) return;
    e.preventDefault();
    if (a === "create") onCreate();
    else if (a === "addList" && d.lists.length < MAX_LISTS) { set((x) => ({ ...x, lists: addListAfter(x.lists, i) })); focusList(i + 1); }
  };
  const move = (i: number, by: -1 | 1) => { set((x) => ({ ...x, lists: moveList(x.lists, i, by) })); focusList(i + by); };
  const nameEl = (<>
      <label className="f">Board name<input className="in" data-autofocus value={d.name} maxLength={nameMax} autoComplete="off" placeholder="e.g. Mobile app v3" aria-invalid={nameErr ? true : undefined}
        onKeyDown={(e) => key(e, "input")} onChange={(e) => { const name = e.target.value; set((x) => ({ ...x, name, prefix: x.prefixTouched ? x.prefix : prefixOf(name || "B") })); }} />{nameErr && <span className="ferr small" role="alert">{nameErr}</span>}</label>
  </>), prefixEl = (<>
      <label className="f">Card id prefix<input className="in mono propprefix" value={d.prefix} maxLength={5} autoComplete="off" onKeyDown={(e) => key(e, "input")} onChange={(e) => { const prefix = cleanPrefix(e.target.value); set((x) => ({ ...x, prefix, prefixTouched: true })); }} />
        <span className="t1 muted">Cards will be {d.prefix || "…"}-1, {d.prefix || "…"}-2…</span></label>
  </>), listsEl = (<>
      <div className="f"><span id="bf-lists">Lists</span>
        <div className="stack proplistsed" role="group" aria-labelledby="bf-lists">
          {d.lists.map((l, i) => (
            <div key={i} className="row proplist">
              <span className="grip" aria-hidden="true"><Icon n="grip" size={14} /></span>
              <input className="in sm grow" data-list={i} value={l} maxLength={40} aria-label={`List ${i + 1}`} onKeyDown={(e) => key(e, "list", i)} onChange={(e) => { const v = e.target.value; set((x) => ({ ...x, lists: x.lists.map((y, j) => (j === i ? v : y)) })); }} />
              <button type="button" className="btn sm ghost icon" aria-label={`Move ${l || `list ${i + 1}`} up`} disabled={i === 0} onClick={() => move(i, -1)}><Arrow d="M12 19V5M6 11l6-6 6 6" /></button>
              <button type="button" className="btn sm ghost icon" aria-label={`Move ${l || `list ${i + 1}`} down`} disabled={i === d.lists.length - 1} onClick={() => move(i, 1)}><Arrow d="M12 5v14M6 13l6 6 6-6" /></button>
              <button type="button" className="btn sm ghost icon" aria-label={`Remove list ${l}`} disabled={d.lists.length < 2} onClick={() => set((x) => ({ ...x, lists: removeList(x.lists, i) }))}><Icon n="x" size={15} /></button>
            </div>
          ))}
          {/* at the limit the Add a list button gives way to a line */}
          {d.lists.length < MAX_LISTS ? <div><button type="button" className="btn sm ghost" onClick={() => { set((x) => ({ ...x, lists: [...x.lists, ""] })); focusList(d.lists.length); }}><Icon n="plus" size={15} /> Add a list</button> <span className="t1 muted">Enter in a list adds the next one</span></div>
            : <span className="t1 muted">Up to {MAX_LISTS} lists. Add more on the board.</span>}
        </div>
      </div>
  </>), visEl = (<>
      <div className="f"><span>Visibility</span>
        <div className="seg" role="radiogroup" aria-label="Visibility">
          {([["workspace", "Workspace"], ["private", "Private"]] as const).map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={d.visibility === v} className={d.visibility === v ? "on" : ""} onClick={() => set((x) => ({ ...x, visibility: v }))}>{label}</button>)}
        </div>
      </div>
  </>), repoEl = (<>
      {repo && <RepoField ws={ws} value={d.repo} onChange={(v) => set((x) => ({ ...x, repo: v }))} onEnter={(e) => key(e, "input")} err={repoErr}
        hint={repoHint ?? REPO_HINT} />}
  </>);
  return (
    <div className={sections ? "bfields" : "stack bfields"} ref={box} onKeyDown={(e) => { if (enterAction(e.nativeEvent, "other") === "create") { e.preventDefault(); onCreate(); } }}>
      {sections ? (<>
        <div className="fsec"><div className="frow fname">{nameEl}{prefixEl}</div>{afterName}{listsEl}</div>
        <div className="fsec"><h3>Who sees it</h3><div className="frow">{visEl}{children}</div></div>
        {repo && <div className="fsec"><h3>Code</h3>{repoEl}</div>}
      </>) : (<>{nameEl}{afterName}{prefixEl}{listsEl}{visEl}{children}{repoEl}</>)}
    </div>
  );
}
