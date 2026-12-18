// SPDX-License-Identifier: FSL-1.1-MIT
// Linked repository (1.2.0; v1 has no GitHub integration): a combobox of the repositories this workspace's agent
// sessions reported with hello, newest first, still taking a typed owner/name or git address. A repository already
// linked to another board is shown disabled, "Linked to <board>": one repository per board, one board per repository
// (the server refuses it too, 409 repo_taken). 1.2.3: free rows read "Seen from <agent> · 14 min ago"
// (the agent of the repository's latest session, only one the viewer can see; the server decides), and the inline
// errors use the SPEC copy. 1.3.0: with GitHub connected (Settings › GitHub), the
// organisation's repositories that agents haven't reported follow under "From GitHub · <org>", "Not linked yet" or
// "Linked to <board>" (disabled). Without GitHub, or for people who can't link (403), nothing changes.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { ApiErr } from "../integration/errors.ts";
import { mergeRepos, repoOptions, repoProblem, repoSub, takenProblem } from "./lib/repo-copy.ts";
import type { GhRepoRow, KnownRepo } from "./lib/repo-copy.ts";
import { loadKnownRepos } from "../integration/workspace.ts";
import { loadGithubRepos } from "../integration/settings.ts";

export type { KnownRepo } from "./lib/repo-copy.ts";
export { mergeRepos, repoOptions, repoProblem, repoSub, takenProblem } from "./lib/repo-copy.ts";

// 1.4.0 (prototype repoField): "Linked repository (optional)"; with no rows the list still opens and says how rows
// appear; an error takes the hint's place
export const REPO_HINT = "Agent sessions in this repository show on the board, and a board proposal for it finds this board.";
export function RepoField({ ws, value, onChange, boardId = null, label = <>Linked repository <span className="sample">(optional)</span></>, hint = REPO_HINT, err, onEnter, autoFocus }: {
  ws: string; value: string; onChange: (v: string) => void; boardId?: string | null; label?: ReactNode; hint?: string; err?: string | null; onEnter?: (e: KeyboardEvent<HTMLInputElement>) => void; autoFocus?: boolean;
}) {
  const id = useId(), lb = `${id}-list`, hintId = `${id}-h`;
  const [hello, setHello] = useState<KnownRepo[]>([]);
  const [gh, setGh] = useState<{ login: string; repos: GhRepoRow[] } | null>(null);
  const [open, setOpen] = useState(false);
  const [act, setAct] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  // a failed list says so under the field (typing owner/name still works); GitHub's 403 (can't link) is not a failure
  const [failed, setFailed] = useState<{ hello?: boolean; gh?: boolean }>({});
  useEffect(() => { loadKnownRepos<{ repos: KnownRepo[] }>(ws).then((r) => { setHello(r.repos); setFailed((f) => ({ ...f, hello: false })); }, () => setFailed((f) => ({ ...f, hello: true }))); }, [ws]);
  useEffect(() => { loadGithubRepos<{ account: { login: string } | null; repos: GhRepoRow[] }>(ws).then((r) => { setGh(r.account ? { login: r.account.login, repos: r.repos } : null); setFailed((f) => ({ ...f, gh: false })); }, (e) => { setGh(null); if (!(e instanceof ApiErr && e.status === 403)) setFailed((f) => ({ ...f, gh: true })); }); }, [ws]);
  const all = useMemo(() => mergeRepos(hello, gh?.repos ?? []), [hello, gh]);
  const opts = useMemo(() => repoOptions(all, value, boardId).slice(0, 100), [all, value, boardId]);
  const shown = open;
  const pick = (i: number) => { const o = opts[i]; if (!o || o.taken) return; onChange(o.repo); setOpen(false); setAct(-1); };
  const step = (by: 1 | -1) => { if (!opts.length) return; let i = act; for (let n = 0; n < opts.length; n++) { i = (i + by + opts.length) % opts.length; if (!opts[i]!.taken) break; } setAct(i); setOpen(true); };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    else if (e.key === "Escape" && shown) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === "Enter" && shown && act >= 0 && !e.metaKey && !e.ctrlKey) { e.preventDefault(); pick(act); }
    else onEnter?.(e);
  };
  const problem = err ?? repoProblem(value) ?? takenProblem(all, value, boardId);
  return (
    <div className="f repof" ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <label htmlFor={id}>{label}</label>
      {/* prototype .rpwrap: the list hangs under the input, whatever the label's height */}
      <div className="rpwrap">
      <input id={id} className="in mono" role="combobox" aria-expanded={shown} aria-controls={lb} aria-autocomplete="list" aria-activedescendant={shown && act >= 0 ? `${lb}-${act}` : undefined}
        aria-invalid={problem ? true : undefined} aria-describedby={hintId} autoFocus={autoFocus} data-autofocus={autoFocus || undefined} value={value} placeholder="owner/name" maxLength={300} autoComplete="off" spellCheck={false}
        onFocus={() => setOpen(true)} onChange={(e) => { onChange(e.target.value); setOpen(true); setAct(-1); }} onKeyDown={key} />
      {shown && <ul id={lb} role="listbox" className="pop repolist" aria-label={gh ? "Repositories your agents work in, and from GitHub" : "Repositories your agents work in"}>
        {!opts.length && <><li role="presentation" className="dlbl t1 muted" aria-hidden="true">Repositories your agents work in</li><li role="presentation" className="sample" style={{ margin: "6px 10px" }}>None yet. Repositories appear here once an agent works in one. You can type one.</li></>}
        {opts.map((o, i) => [
          // a group heading before the first GitHub row and before the first hello row
          (i === 0 || !!opts[i - 1]!.gh !== !!o.gh) && <li key={`h-${o.gh ? "gh" : "hello"}`} role="presentation" className="dlbl t1 muted" aria-hidden="true">{o.gh && gh ? `From GitHub · ${gh.login}` : "Repositories your agents work in"}</li>,
          <li key={o.repo} id={`${lb}-${i}`} role="option" aria-selected={i === act} aria-disabled={o.taken || undefined} className={`mi${i === act ? " act" : ""}${o.taken ? " off" : ""}`}
            onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)}>
            <b className="mono ell">{o.repo}</b>{repoSub(o) && <span className="t1 muted ell">{repoSub(o)}</span>}
          </li>,
        ])}
      </ul>}
      </div>
      {problem && value.trim() ? <span id={hintId} className="ferr small" role="alert">{problem}</span> : <span id={hintId} className="t1 muted">{hint}</span>}
      {(failed.hello || failed.gh) && <span className="ferr small" role="alert">{`Couldn’t load ${failed.hello && failed.gh ? "the repositories" : failed.hello ? "the repositories agents reported" : "the GitHub repositories"}. You can still type owner/name.`}</span>}
    </div>
  );
}
