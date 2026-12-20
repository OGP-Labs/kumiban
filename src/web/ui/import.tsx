// SPDX-License-Identifier: FSL-1.1-MIT
// Import from Trello (SPEC "Import from Trello"): /app/import opens the dialog (bottom sheet on phones) over the list of
// recent imports. Source (Connect Trello or a JSON export) → 1 Boards → 2 People → 3 Preview → Progress → Result, with
// the empty and error states. The import runs on the server; closing the dialog doesn't stop it.
import { IdLink, useGoById } from "./components/id-link.tsx";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { Billing, WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { ConfirmDialog, Dialog } from "./components/dialogs.tsx";
import { EMAIL, Select } from "./components/inputs.tsx";
import { ago } from "./activity.tsx";
import { useLive } from "../integration/live.ts";
import { useTitle } from "./system.tsx";
import { boardKey, colorCss } from "../../shared/palette.ts";
import "./import.css";
import { wsBase } from "../integration/ws-path.ts";
import { LoadError } from "./loading.tsx";
import { useLoad } from "../integration/use-load.ts";
import { isStaff } from "../../shared/access.ts";
import { loadMembers } from "../integration/members.ts";
import { loadImport, loadImports, loadTrelloBoards, removeTrelloKey, retryImport, runImport, saveTrelloKey, startJsonImport, startTrelloImport } from "../integration/imports.ts";
import { useToast } from "./components/toasts.tsx";
import { dateTime } from "../../shared/dates.ts";
import { useSession } from "../integration/session.ts";
import { FREE_UPLOAD_MB, PRO_UPLOAD_MB } from "../../shared/billing.ts";
import { FREE_BOARDS } from "../../shared/boards.ts";
import { loadBilling } from "../integration/billing.ts";
import { UpgradeDialog } from "./billing.tsx";

interface BoardRow { trelloId: string; name: string; color: string; status: "waiting" | "working" | "done" | "failed"; boardId: string | null; counts: Record<string, number> | null }
export interface ImportRow { id: string; source: "json" | "trello"; status: "draft" | "queued" | "running" | "done" | "failed"; boards: BoardRow[]; counts: Record<string, number>; skipped: string[]; error: string | null; note?: string | null; invited: string[]; by: string | null; createdAt: string; finishedAt: string | null }
interface Already { boardId: string; name: string; at: string; by?: string | null }
interface TBoardSum { trelloId: string; name: string; color: string; lists: string[]; cards: number; archivedCards: number; members: number; labels: number; checklists: number; due: number; attachments: number; comments: number; already: Already[] }
interface TMember { id: string; name: string; username: string; email: string | null; boards: string[]; match: string | null }
interface Draft extends ImportRow { trelloBoards: TBoardSum[]; members: TMember[]; people: { id: string; name: string }[] }
interface ApiBoard { id: string; name: string; color: string; lists: number; cards: number; members: number; already?: Already[] }
type Err = "file" | "auth" | "failed" | "other";
type Step = "source" | "connecting" | "pick" | "loading" | "boards" | "people" | "preview" | "progress" | "done" | "empty" | "error";

const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const STEPS: [Step, string][] = [["boards", "Boards"], ["people", "People"], ["preview", "Preview"]];

export function ImportPage({ ws }: { ws: WorkspaceRef }) {
  useTitle("Import from Trello");
  const staff = isStaff(ws.role);
  // ?retry=<import id>: the import-stopped email's "Try the rest again" lands on that import's row and its Try again,
  // instead of opening a new import
  const [sp] = useSearchParams();
  const retryId = sp.get("retry");
  const [open, setOpen] = useState(staff && !retryId);
  // members: the owner's name for "Ask <owner> or an admin"
  const owner = useLoad(staff ? null : () => loadMembers<{ members: { name: string; role: string }[] }>(ws.id).then((r) => r.members.find((m) => m.role === "owner")?.name ?? null), [ws.id, staff]);
  const ownerName = owner.data;
  const { data, failed, reload } = useLoad(staff ? () => loadImports<{ trello: { authorizeUrl: string } | null; imports: ImportRow[]; trelloKey: TrelloKeyStatus }>(ws.id) : null, [ws.id, staff]);
  // prototype importPage(): the Import box ends with the Trello API key box (owners and admins), as in Settings
  const toast = useToast();
  const [key, setKey] = useState<TrelloKeyStatus | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; body: string; action: string; run: () => Promise<void> } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const keyStatus = key ?? data?.trelloKey ?? null;
  const load = useCallback(() => void reload(), [reload]);
  useEffect(load, [load]);
  useLive((e) => e.type === "boards" || e.type === "notify", load, 500);
  // the Trello sign-in window comes back here with #token=…: hand it to the dialog that opened it
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const m = /[#&]token=([A-Za-z0-9]+)/.exec(window.location.hash);
    if (!m?.[1]) return;
    history.replaceState(null, "", window.location.pathname);
    if (window.opener && window.opener !== window) { (window.opener as Window).postMessage({ kumibanTrello: m[1] }, window.location.origin); window.close(); }
    else setToken(m[1]);
  }, []);
  // prototype importPage(): members get the not-found style page naming the owner
  if (!staff) return (
    <div className="nfpage"><span className="aico"><Icon n="trello" size={22} /></span><h1>Import from Trello</h1>
      <p className="t2 muted">Only the owner and admins of {ws.name} can import boards. Ask {ownerName ?? "the owner"} or an admin to bring your Trello boards over.</p>
      <div className="row" style={{ justifyContent: "center" }}><Link className="btn pri" to={`${wsBase()}`}>Go to Home</Link></div></div>
  );
  return (
    <div className="stack impage">
      <div><div className="eyebrow">{ws.name}</div><h1>Import from Trello</h1><p className="t2 muted">Bring boards, lists, cards, labels, checklists, due dates, attachments and comments. Your Trello boards stay as they are.</p></div>
      {retryId && data && !data.imports.some((r) => r.id === retryId) && <p className="sub small" role="status" style={{ margin: 0 }}>That import isn’t in this workspace’s recent imports. Start a new import to bring the boards over.</p>}
      <ImportBox button={<button type="button" className="btn sm" onClick={() => setOpen(true)}><Icon n="trello" size={15} />Import from Trello</button>}>
        <RecentImports rows={data?.imports ?? null} onChange={load} highlight={retryId} failed={failed} />
        {keyStatus && <TrelloKeyBox ws={ws} status={keyStatus} onChange={(k) => { setKey(k); load(); }} ask={setConfirm} />}
      </ImportBox>
      {confirm && <ConfirmDialog open title={confirm.title} body={confirm.body} okLabel={confirm.action} busy={confirmBusy} onCancel={() => setConfirm(null)}
        onOk={() => { setConfirmBusy(true); void confirm.run().catch((e: unknown) => toast(e instanceof ApiErr ? e.message : "Couldn’t remove the key. Try again.")).finally(() => { setConfirmBusy(false); setConfirm(null); }); }} />}
      {!open && <div><button type="button" className="btn pri" onClick={() => setOpen(true)}>Start an import</button></div>}
      {open && data && <ImportDialog ws={ws} trello={data.trello} initialToken={token} onClose={() => { setOpen(false); load(); }} />}
    </div>
  );
}

// the Import box (prototype impSection()): in Settings › Workspace and on the import page
export function ImportBox({ button, children }: { button: ReactNode; children?: ReactNode }) {
  return (
    <section className="box" aria-labelledby="w-imp"><div className="row"><h3 id="w-imp" className="bt grow">Import</h3>{button}</div>
      <span className="t2 muted">Bring boards from Trello: lists, cards, labels, checklists, due dates, attachments and comments.</span>
      {children}
    </section>
  );
}

// Settings › Workspace › Import and the import page: the last 5 imports with boards, "N cards · who · when"
// and a status chip Done / Importing / Stopped ("stopped at 1 of 3 boards" + Try again)
const STATUS: Record<string, [string, string]> = { done: ["Done", "imdone"], failed: ["Stopped", "imstop"], queued: ["Importing", ""], running: ["Importing", ""] };
export function RecentImports({ rows, onChange, highlight, failed = false }: { rows: ImportRow[] | null; onChange?: () => void; highlight?: string | null; failed?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const hl = useRef<HTMLLIElement>(null);
  const found = !!highlight && !!rows?.some((r) => r.id === highlight);
  // scroll to the highlighted import once it has loaded, and put focus on its Try again (or the row)
  useEffect(() => {
    const li = hl.current;
    if (!found || !li) return;
    li.scrollIntoView?.({ block: "center" });
    (li.querySelector<HTMLButtonElement>("button") ?? li).focus();
  }, [found]);
  if (!rows) return failed ? <LoadError kind="rows" onRetry={() => onChange?.()} /> : null;
  if (!rows.length) return <span className="t1 muted">No imports yet.</span>;
  const retry = async (id: string) => {
    setBusy(id); setErr(null);
    try { await retryImport(id); onChange?.(); } catch (e) { setErr(e instanceof Error ? e.message : "Couldn’t try again."); } finally { setBusy(null); }
  };
  return (<>
    <ul className="imrecent-l" aria-label="Recent imports" style={{ margin: 0, padding: "var(--s-md) 0 0" }}><li className="lbl" aria-hidden="true">Recent imports</li>{rows.filter((r, i) => i < 5 || r.id === highlight).map((r) => {
      const [label, cls] = STATUS[r.status] ?? ["Importing", ""];
      const cards = r.boards.reduce((n, b) => n + (b.counts?.cards ?? 0), 0) || (r.counts.cards ?? 0);
      return (
        <li key={r.id} className={`imrecent${r.id === highlight ? " hl" : ""}`} {...(r.id === highlight ? { ref: hl, tabIndex: -1, "aria-current": true } : {})}>
          <span className="imico sm" aria-hidden="true"><Icon n="trello" size={14} /></span>
          <span className="grow"><b className="t2 ell" style={{ display: "block" }}>{r.boards.map((b) => b.name).join(", ")}</b>
            <span className="t1 muted">{pl(cards, "card")} · {r.by ?? "Someone"} · {ago(r.createdAt)}{r.status === "failed" ? ` · ${r.note ?? "stopped"}` : ""}</span></span>
          <span className={`chip ${cls}`}>{label}</span>
          {r.status === "failed" && <button type="button" className="btn sm" disabled={busy === r.id} onClick={() => void retry(r.id)}>Try again</button>}
          {r.status === "done" && r.boards.filter((b) => b.boardId).slice(0, 1).map((b) => <IdLink key={b.trelloId} kind="board" id={b.boardId!} className="btn sm ghost">Open</IdLink>)}
        </li>
      );
    })}</ul>
    {err && <p className="ferr" role="alert" style={{ margin: 0 }}><Icon n="alert" size={14} />{err}</p>}
  </>);
}

function ImportDialog({ ws, trello, initialToken, onClose }: { ws: WorkspaceRef; trello: { authorizeUrl: string } | null; initialToken: string | null; onClose: () => void }) {
  const goId = useGoById();
  const nav = useNavigate();
  const [step, setStep] = useState<Step>("source");
  const [err, setErr] = useState<{ kind: Err; msg?: string }>({ kind: "file" });
  const [src, setSrc] = useState<"json" | "trello">("json");
  const [token, setToken] = useState<string | null>(null);
  const [apiBoards, setApiBoards] = useState<ApiBoard[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [arch, setArch] = useState(false);
  const [match, setMatch] = useState<Record<string, string>>({});
  // "Already imported" boards the person chose to import again as a copy, and emails typed for members
  // Trello didn't share one for ("Invite by email…")
  const [copies, setCopies] = useState<string[]>([]);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [imp, setImp] = useState<ImportRow | null>(null);
  const [busy, setBusy] = useState(false);
  // billing on (prototype BILLING()): the plan's file limit in the preview, the Free board limit, the Pro seat chip
  const billing = !!useSession().me?.config.billing;
  const [pro, setPro] = useState<Billing | null>(null);
  const seePro = () => void loadBilling(ws.id, true).then(setPro, () => setPro(null));
  const fileRef = useRef<HTMLInputElement>(null);
  const popup = useRef<Window | null>(null);

  const fail = (e: unknown) => {
    const code = e instanceof ApiErr ? e.code : "";
    if (code === "empty_export") { setStep("empty"); return; }
    setErr({ kind: code === "not_trello" ? "file" : code === "trello_auth" ? "auth" : "other", msg: e instanceof Error ? e.message : undefined });
    setStep("error");
  };
  const gotDraft = (d: Draft) => {
    setDraft(d);
    setSel(d.trelloBoards.map((b) => b.trelloId));
    setMatch(Object.fromEntries(d.members.map((m) => [m.id, m.match ? `u:${m.match}` : "none"])));
    setStep(d.trelloBoards.every((b) => b.cards + b.archivedCards === 0) ? "empty" : src === "trello" ? "people" : "boards");
  };

  // Connect Trello: a sign-in window; it posts the read-only token back
  const listBoards = useCallback(async (t: string) => {
    setToken(t); setSrc("trello"); setStep("loading");
    try {
      const r = await loadTrelloBoards<{ boards: ApiBoard[] }>(ws.id, { token: t });
      setApiBoards(r.boards); setSel([]); setStep(r.boards.length ? "pick" : "empty");
    } catch (e) { fail(e); }
  }, [ws.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (initialToken) void listBoards(initialToken); }, [initialToken, listBoards]);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === window.location.origin && typeof e.data?.kumibanTrello === "string") void listBoards(e.data.kumibanTrello); };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [listBoards]);
  const connect = () => {
    if (!trello) return;
    setSrc("trello"); setStep("connecting");
    popup.current = window.open(trello.authorizeUrl, "trello", "width=560,height=720");
    if (!popup.current) window.location.href = trello.authorizeUrl; // pop-ups blocked: come back to /app/import#token=…
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setSrc("json");
    if (f.size > 40 * 1048576) { setErr({ kind: "other", msg: "That file is over 40 MB. Export a smaller board, or use Connect Trello." }); setStep("error"); return; }
    let data: unknown;
    try { data = JSON.parse(await f.text()); } catch { setErr({ kind: "file" }); setStep("error"); return; }
    setStep("loading");
    try { gotDraft((await startJsonImport<{ import: Draft }>(ws.id, { data })).import); } catch (e) { fail(e); }
  };
  const readPicked = async () => {
    setStep("loading");
    try { gotDraft((await startTrelloImport<{ import: Draft }>(ws.id, { token, boardIds: sel })).import); } catch (e) { fail(e); }
  };
  const run = async () => {
    if (!draft) return;
    setBusy(true);
    const people = Object.fromEntries(Object.entries(match).filter(([id]) => draft.members.some((m) => m.id === id && m.boards.some((b) => sel.includes(b)))).map(([id, v]) => [id, v.startsWith("u:") ? { kind: "user", userId: v.slice(2) } : v.startsWith("invite:") ? { kind: "invite", role: v.slice(7) } : v === "ask" ? { kind: "invite", role: "member", email: (emails[id] ?? "").trim() } : { kind: "none" }]));
    const copy = draft.trelloBoards.some((b) => sel.includes(b.trelloId) && b.already.length > 0);
    try { setImp((await runImport<{ import: ImportRow }>(draft.id, { boardIds: sel, includeArchived: arch, people, copy })).import); setStep("progress"); }
    catch (e) { fail(e); } finally { setBusy(false); }
  };
  const retry = async () => { if (!imp) return; try { setImp((await retryImport<{ import: ImportRow }>(imp.id)).import); setStep("progress"); } catch (e) { fail(e); } };
  // progress: follow the job until it ends
  useEffect(() => {
    if (step !== "progress" || !imp) return;
    const t = setInterval(() => void loadImport<{ import: ImportRow }>(imp.id).then((r) => {
      setImp(r.import);
      if (r.import.status === "done") setStep("done");
      if (r.import.status === "failed") { setErr({ kind: "failed" }); setStep("error"); }
    }, () => {}), 1200);
    return () => clearInterval(t);
  }, [step, imp?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const again = () => { setDraft(null); setImp(null); setSel([]); setArch(false); setCopies([]); setEmails({}); setStep("source"); };

  const boards = draft?.trelloBoards.filter((b) => sel.includes(b.trelloId)) ?? [];
  const members = draft?.members.filter((m) => m.boards.some((b) => sel.includes(b))) ?? [];
  const sum = (k: keyof TBoardSum) => boards.reduce((n, b) => n + (Number(b[k]) || 0), 0);
  const steps = STEPS.some(([s]) => s === step) && (
    <ol className="imsteps" aria-label="Steps">{STEPS.map(([s, l], i) => <li key={s} aria-current={s === step ? "step" : undefined}>{i + 1} · {l}</li>)}</ol>
  );
  const title = step === "progress" ? "Importing from Trello" : step === "done" ? "Import finished" : "Import from Trello";
  let body: ReactNode = null, foot: ReactNode = null;

  if (step === "source") {
    body = (<>
      <p className="t2 muted" style={{ margin: 0 }}>Bring boards, lists, cards, labels, checklists, due dates, attachments and comments. Your Trello boards stay as they are.</p>
      <div className="imsrc">
        {trello && <button type="button" className="imtile" onClick={connect}><span className="imico"><Icon n="trello" size={22} /></span><b>Connect Trello</b><span className="t1 muted">Sign in to Trello and pick boards. Best for several boards.</span></button>}
        <label className="imtile"><span className="imico"><Icon n="upload" size={22} /></span><b>Upload a JSON export</b><span className="t1 muted">One board at a time. In Trello: board menu › Print, export and share › Export as JSON.</span>
          <input ref={fileRef} type="file" accept=".json,application/json" className="sr" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
      </div>
      {/* 1.17.0: no key (workspace or server): only the JSON export, and how to turn Connect Trello on. Only owners and
          admins reach this dialog, so the members' line in the design has no place here. */}
      {!trello && <p className="t1 muted imnokey" style={{ margin: 0 }}>To import several boards at once, add a Trello API key in <button type="button" className="lnk2" onClick={() => { trelloKeyForm.open = true; onClose(); nav(`${wsBase()}?settings=workspace`); }}>Settings › Workspace › Import</button>.</p>}
      <p className="sample">Members of your Trello boards aren’t invited until you choose to, in step 2.</p>
    </>);
  } else if (step === "connecting" || step === "loading") {
    body = (<div className="imcenter" role="status"><span className="spin" aria-hidden="true" /><b>{step === "connecting" ? "Waiting for Trello…" : "Reading your boards…"}</b>
      {step === "connecting" && <><span className="t2 muted">Finish signing in to Trello in the window that opened. Kumiban only reads your boards.</span><button type="button" className="btn sm ghost" onClick={() => { popup.current?.close(); setStep("source"); }}>Cancel</button></>}</div>);
  } else if (step === "empty") {
    const json = src === "json";
    body = (<div className="imcenter"><span className="aico"><Icon n="emptybox" /></span><b>{json ? "This export has no cards" : "No boards in this Trello account"}</b>
      <span className="t2 muted">{json ? "The file is a Trello board, but it has no lists or cards to bring over." : "Trello didn’t return any boards you can open. Boards in closed workspaces don’t show up."}</span>
      <div className="row" style={{ justifyContent: "center" }}><button type="button" className="btn" onClick={again}>Back</button>{!json && <button type="button" className="btn" onClick={() => fileRef.current ? fileRef.current.click() : again()}>Upload a JSON export</button>}</div></div>);
  } else if (step === "error") {
    const [h, p] = err.kind === "file" ? ["That file isn’t a Trello export", "Kumiban couldn’t read it as a Trello board. In Trello, open the board menu › Print, export and share › Export as JSON, and upload that file."]
      : err.kind === "auth" ? ["Trello didn’t give access", "The sign-in was closed or declined. Connect again and click Allow in Trello."]
      : err.kind === "failed" ? ["The import stopped", `${imp?.boards.filter((b) => b.status === "done").map((b) => b.name).join(", ") || "No board"} came over. ${imp?.boards.filter((b) => b.status !== "done").map((b) => b.name).join(", ")} didn’t. Nothing was half-imported; try again to bring the rest.`]
      : ["Something went wrong", err.msg ?? "Try again in a moment."];
    body = (<div className="imcenter"><span className="aico bad"><Icon n="warn" /></span><b>{h}</b><span className="t2 muted">{p}</span>
      <div className="row" style={{ justifyContent: "center" }}><button type="button" className="btn" onClick={again}>Start over</button>
        {err.kind === "failed" ? <button type="button" className="btn pri" onClick={() => void retry()}>Try again</button>
          : err.kind === "auth" ? <button type="button" className="btn pri" onClick={connect}>Try again</button>
          : <button type="button" className="btn pri" onClick={() => { again(); setTimeout(() => fileRef.current?.click(), 0); }}>Upload another file</button>}</div></div>);
  } else if (step === "pick" || step === "boards") {
    const rows = step === "pick" ? apiBoards.map((b) => ({ id: b.id, name: b.name, color: b.color, line: `${pl(b.lists, "list")} · ${pl(b.cards, "card")} · ${pl(b.members, "member")}`, already: b.already?.[0] }))
      : (draft?.trelloBoards ?? []).map((b) => ({ id: b.trelloId, name: b.name, color: b.color, line: `${pl(b.lists.length, "list")} · ${pl(b.cards, "card")} · ${pl(b.members, "member")}`, already: b.already[0] }));
    // Continue waits until each ticked board that is already here is either unticked or marked "Import a copy"
    const blocked = rows.some((b) => b.already && sel.includes(b.id) && !copies.includes(b.id));
    body = (<>
      <ol className="imsteps" aria-label="Steps">{STEPS.map(([s, l], i) => <li key={s} aria-current={s === "boards" ? "step" : undefined}>{i + 1} · {l}</li>)}</ol>
      <p className="t2 muted" style={{ margin: 0 }}>{step === "boards" ? "From your file:" : "Boards in Trello you can open. Pick the ones to bring over."}</p>
      <div className="imlist">{rows.map((b) => (
        <Fragment key={b.id}>
          <label className="imrow"><input type="checkbox" checked={sel.includes(b.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, b.id] : s.filter((x) => x !== b.id)))} />
            <i className="imsw" style={{ background: colorCss(boardKey(b.color)) }} aria-hidden="true" /><span className="grow"><b>{b.name}</b><span className="t1 muted">{b.line}</span></span>
            {b.already && <span className="chip" title={`Imported ${dateTime(b.already.at)}${b.already.by ? ` by ${b.already.by}` : ""}`}>Already imported</span>}</label>
          {b.already && sel.includes(b.id) && (
            <div className="note imwarn soft" role="note"><b>{b.name} was imported {ago(b.already.at)} as “{b.already.name}”.</b> Importing it again makes a second copy; the first one isn’t changed.
              <div className="row" style={{ marginTop: 8 }}><IdLink kind="board" id={b.already.boardId} className="btn sm" onClick={onClose}>Open the first import</IdLink>
                <label className="row small"><input type="checkbox" checked={copies.includes(b.id)} onChange={(e) => setCopies((c) => (e.target.checked ? [...c, b.id] : c.filter((x) => x !== b.id)))} /> Import a copy</label></div>
            </div>
          )}
        </Fragment>
      ))}</div>
      <label className="row t2" style={{ gap: "var(--s-sm)" }}><input type="checkbox" checked={arch} onChange={(e) => setArch(e.target.checked)} /> Include archived cards</label>
    </>);
    foot = (<><button type="button" className="btn ghost" onClick={again}>Back</button><span className="end" /><button type="button" className="btn pri" disabled={!sel.length || blocked} title={blocked ? "Tick “Import a copy” or untick the board" : undefined} onClick={() => (step === "pick" ? void readPicked() : setStep("people"))}>Continue</button></>);
  } else if (step === "people" && draft) {
    const opts = (m: TMember) => [
      ...draft.people.map((p) => ({ value: `u:${p.id}`, label: p.name, group: `People in ${ws.name}` })),
      ...(m.email ? [{ value: "invite:member", label: "Invite as member", group: "Invite" }, { value: "invite:guest", label: "Invite as guest", group: "Invite" }] : [{ value: "ask", label: "Invite by email…", group: "Invite" }]),
      { value: "none", label: "Don’t add · keep their name on cards" },
    ];
    body = (<>{steps}
      <p className="t2 muted" style={{ margin: 0 }}>Match people from Trello to people here. Their cards, comments and checklist items keep the right person.</p>
      {members.length ? <div className="imlist">{members.map((m) => (
        <div key={m.id} className="imrow mem"><span className="imav" aria-hidden="true">{m.name.split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase()}</span>
          <span className="grow"><b>{m.name}</b><span className="t1 muted">{m.email ?? `@${m.username} on Trello · Trello didn’t share an email`}{m.match && match[m.id] === `u:${m.match}` ? " · matched by email" : ""}</span></span>
          <Select small label={`Match ${m.name}`} value={match[m.id] ?? "none"} options={opts(m)} onChange={(v) => setMatch((x) => ({ ...x, [m.id]: v }))} />
          {match[m.id] === "ask" && <input className="in sm imemail" type="email" placeholder="Their email" aria-label={`Email for ${m.name}`} value={emails[m.id] ?? ""} maxLength={320} onChange={(e) => setEmails((x) => ({ ...x, [m.id]: e.target.value }))} />}</div>
      ))}</div> : <p className="small muted" style={{ margin: 0 }}>These boards have no members to match.</p>}
      {(() => { const inv = Object.values(match).filter((v) => v === "invite:member").length; return inv > 0 && billing && ws.plan === "pro" && <div className="chip" style={{ alignSelf: "flex-start" }}>Inviting {pl(inv, "member")} adds {pl(inv, "seat")} when they join</div>; })()}
    </>);
    const missing = members.some((m) => match[m.id] === "ask" && !EMAIL.test((emails[m.id] ?? "").trim()));
    foot = (<><button type="button" className="btn ghost" onClick={() => setStep(src === "trello" ? "pick" : "boards")}>Back</button><span className="end" /><button type="button" className="btn pri" disabled={missing} title={missing ? "Enter an email for each person you invite" : undefined} onClick={() => setStep("preview")}>Continue</button></>);
  } else if (step === "preview" && draft) {
    const cards = sum("cards") + (arch ? sum("archivedCards") : 0);
    const dup = boards.filter((b) => b.already.length);
    const total = (ws.planBoards ?? 0) + boards.length, over = billing && ws.plan === "free" && total > FREE_BOARDS;
    const comes: [number, string][] = [[boards.reduce((n, b) => n + b.lists.length, 0), "list"], [cards, "card"], [sum("labels"), "label"], [sum("checklists"), "checklist"], [sum("due"), "due date"], [sum("attachments"), "attachment"], [sum("comments"), "comment"]];
    body = (<>{steps}
      <div className="imprev">{boards.map((b) => <div key={b.trelloId} className="imb"><i className="imsw" style={{ background: colorCss(boardKey(b.color)) }} aria-hidden="true" /><b className="grow">{b.name}</b><span className="t1">{b.lists.join(" · ")}</span></div>)}</div>
      <div className="imcols">
        <div><b className="t2">Comes over</b><ul className="imul ok">{comes.map(([n, w]) => <li key={w}>{pl(n, w)}</li>)}<li>Card order, covers as attachments</li></ul></div>
        <div><b className="t2">Doesn’t come over</b><ul className="imul no">
          <li>Power-Ups and their data</li><li>Butler automations</li><li>Votes and stickers</li><li>Custom fields <span className="muted">(added to the card description)</span></li>
          {billing && <li>Files over {ws.plan === "free" ? FREE_UPLOAD_MB : PRO_UPLOAD_MB} MB <span className="muted">(kept as links)</span></li>}</ul></div>
      </div>
      <p className="sample">Comments keep their author and date and get a small “from Trello” note. Agents don’t see imported boards until you share them.</p>
      {over && <div className="imwarn"><b>That’s more than the Free plan holds.</b> You’d have {total} boards; Free allows {FREE_BOARDS}. Pick fewer boards or upgrade to Pro.
        <div className="row" style={{ gap: 8, marginTop: 8 }}><button type="button" className="btn sm" onClick={() => setStep(src === "trello" ? "pick" : "boards")}>Pick fewer</button><button type="button" className="btn sm pri" onClick={seePro}>See Pro</button></div></div>}
      {pro && <UpgradeDialog ws={ws} b={pro} onClose={() => setPro(null)} />}
    </>);
    foot = (<><button type="button" className="btn ghost" onClick={() => setStep("people")}>Back</button><span className="end" /><button type="button" className="btn pri" aria-busy={busy || undefined} disabled={busy || !boards.length || over} onClick={() => void run()}>{dup.length ? `Import ${dup.length === boards.length && boards.length === 1 ? "a copy" : pl(boards.length, "board")}` : `Import ${pl(boards.length, "board")}`}</button></>);
  } else if (step === "progress" && imp) {
    const n = imp.boards.length, d = imp.boards.filter((b) => b.status === "done").length, pc = Math.round(((d + (imp.boards.some((b) => b.status === "working") ? 0.5 : 0)) / Math.max(1, n)) * 100);
    body = (<>
      <div className="improg"><div className="bar" role="progressbar" aria-label="Import progress" aria-valuenow={pc} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pc}%` }} /></div><span className="t2 muted">{pc < 100 ? `${pc}%${pc > 0 ? ` · about ${secsLeft(imp.createdAt, pc)} s left` : ""}` : "Finishing up…"}</span></div>
      <div className="imlist">{imp.boards.map((b) => (
        <div key={b.trelloId} className="imrow"><i className="imsw" style={{ background: colorCss(boardKey(b.color)) }} aria-hidden="true" /><span className="grow"><b>{b.name}</b>
          <span className="t1 muted">{b.status === "done" ? `${pl(b.counts?.cards ?? 0, "card")} done` : b.status === "working" ? "Cards, checklists and comments…" : "Waiting"}</span></span>
          {b.status === "done" ? <span className="imok"><Icon n="check" size={16} /></span> : b.status === "working" ? <span className="spin sm" aria-hidden="true" /> : null}</div>
      ))}</div>
      <p className="sample">You can close this. It keeps going, and you get a notification when it’s done.</p>
    </>);
    foot = (<><span className="end" /><button type="button" className="btn" onClick={onClose}>Close</button></>);
  } else if (step === "done" && imp) {
    body = (<>
      <div className="imcenter" style={{ paddingTop: "var(--s-2xs)" }}><span className="aico ok"><Icon n="check" /></span><b>Imported {pl(imp.counts.boards ?? 0, "board")} and {pl(imp.counts.cards ?? 0, "card")}</b>
        {!!imp.invited.length && <span className="t2 muted">Invites sent to {imp.invited.join(", ")}.</span>}</div>
      <div className="imlist">{imp.boards.map((b) => (
        <div key={b.trelloId} className="imrow"><i className="imsw" style={{ background: colorCss(boardKey(b.color)) }} aria-hidden="true" /><span className="grow"><b>{b.name}</b>
          <span className="t1 muted">{pl(b.counts?.lists ?? 0, "list")} · {pl(b.counts?.cards ?? 0, "card")} · {pl(b.counts?.comments ?? 0, "comment")}</span></span>
          {b.boardId && <button type="button" className="btn sm" onClick={() => { onClose(); goId("board", b.boardId!); }}>Open</button>}</div>
      ))}</div>
      {!!imp.skipped.length && <div className="imskip"><b className="t2">Skipped or changed</b><ul className="imul">{imp.skipped.map((s) => <li key={s}>{s}</li>)}</ul></div>}
    </>);
    foot = (<><button type="button" className="btn ghost" onClick={again}>Import more</button><span className="end" /><button type="button" className="btn pri" onClick={onClose}>Done</button></>);
  }
  return (
    <Dialog open onClose={onClose} title={title} className="sheet imp">
      <div className="dlgb">{body}</div>
      {foot && <div className="imfoot row">{foot}</div>}
    </Dialog>
  );
}

// "about N s left" (prototype import progress): the time so far, scaled to what is left
const secsLeft = (since: string, pc: number) => Math.max(1, Math.round(((Date.now() - Date.parse(since)) / 1000) * (100 - pc) / pc));

/* ---------- 1.17.0: the workspace's Trello API key (Settings › Workspace › Import; owners and admins; prototype trelloKeyBox) ---------- */
// Connect Trello needs a Trello API key: the workspace's own (saved encrypted, never shown again, only its last 4
// characters), else this server's. States: none / server key only / saved / adding or changing / checking / refused.
export interface TrelloKeyStatus { key: { last4: string; by: string | null; at: string } | null; serverKey: boolean; origin: string }
const TRELLO_ADMIN = "https://trello.com/power-ups/admin";
// the Import dialog's "Settings › Workspace › Import" link opens the form once Settings shows
export const trelloKeyForm = { open: false };

export function TrelloKeyBox({ ws, status, onChange, ask }: { ws: WorkspaceRef; status: TrelloKeyStatus; onChange: (s: TrelloKeyStatus) => void; ask: (c: { title: string; body: string; action: string; run: () => Promise<void> }) => void }) {
  const toast = useToast();
  const [form, setForm] = useState(() => { const o = trelloKeyForm.open; trelloKeyForm.open = false; return o; });
  const [val, setVal] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLElement>(null), input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (form) { box.current?.scrollIntoView({ block: "center" }); input.current?.focus(); } }, [form]);
  const k = status.key;
  const edit = () => { setVal(""); setErr(""); setForm(true); };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const v = val.trim();
    setVal(v);
    // the same checks the server makes, so the common mistakes answer at once
    if (!v) { setErr("Paste the API key from Trello."); return; }
    if (!/^[0-9a-f]{32}$/i.test(v)) { setErr("That isn’t a Trello API key. It’s 32 letters and numbers, from Authorization › Trello Auth. The app’s Secret is longer and isn’t needed."); return; }
    setErr(""); setBusy(true);
    try {
      const r = await saveTrelloKey<{ trelloKey: TrelloKeyStatus; changed: boolean }>(ws.id, { key: v });
      onChange(r.trelloKey); setForm(false); setVal("");
      toast(r.changed ? "Trello API key changed" : "Trello API key saved. Connect Trello is on.");
    } catch (x) { setErr(x instanceof ApiErr ? x.message : "Couldn’t save the key. Try again."); }
    finally { setBusy(false); }
  };
  const remove = () => ask({
    title: "Remove the Trello API key?",
    body: `${status.serverKey ? `Connect Trello goes back to this server’s key in ${ws.name}.` : `Connect Trello stops working in ${ws.name}.`} Boards you already imported stay, and uploading a JSON export still works.`,
    action: "Remove key",
    run: async () => { const r = await removeTrelloKey<{ trelloKey: TrelloKeyStatus }>(ws.id); onChange(r.trelloKey); toast("Trello API key removed"); },
  });
  const copy = () => void navigator.clipboard?.writeText(status.origin).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <section ref={box} className="tkbox stack" aria-labelledby="tk-h">
      <div className="row" style={{ gap: 8 }}><b className="t2 grow" id="tk-h">Trello API key</b>{!form && k && <><button type="button" className="btn sm" onClick={edit}>Change</button><button type="button" className="btn sm ghost danger" onClick={remove}>Remove</button></>}</div>
      {form ? (
        <form className="stack" style={{ gap: "var(--s-md)" }} onSubmit={(e) => void save(e)} noValidate>
          <p className="t2 muted" style={{ margin: 0 }}>{k ? "Paste the new key. It replaces the old one once Trello accepts it." : "Make the key in Trello, then paste it here. It takes a few minutes."}</p>
          <ol className="tksteps">
            <li>In Trello’s developer admin, create an app (any name, for example “Kumiban”). <a className="lnk2" href={TRELLO_ADMIN} target="_blank" rel="noopener noreferrer">Open Trello’s developer admin<Icon n="open" size={12} /><span className="sr"> (opens in a new tab)</span></a></li>
            <li>In the app, open <b>Authorization › Trello Auth</b> and generate an API key.</li>
            <li>Add this address to the key’s <b>Allowed origins</b>:<div className="tkorigin"><code className="mono">{status.origin}</code><button type="button" className="btn sm" onClick={copy}><Icon n="copy" size={14} /> {copied ? "Copied" : "Copy"}</button></div></li>
            <li>Paste the API key below. You don’t need the app’s Secret.</li>
          </ol>
          <label className="f">API key<input ref={input} className="in mono" name="key" value={val} onChange={(e) => setVal(e.target.value)} autoComplete="off" spellCheck={false} placeholder="32 letters and numbers" disabled={busy} aria-invalid={err ? true : undefined} aria-describedby={err ? "tk-err" : undefined} /></label>
          {err && <div className="ferr" id="tk-err" role="alert"><Icon n="alert" size={14} /><span>{err}</span></div>}
          <div className="row" style={{ gap: 8 }}><button type="button" className="btn" disabled={busy} onClick={() => { setForm(false); setErr(""); }}>Cancel</button><button className="btn pri" disabled={busy}>{busy ? <><span className="spin sm" aria-hidden="true" /> Checking with Trello…</> : "Save key"}</button></div>
          <span className="t1 muted">Kumiban checks the key with Trello before saving, stores it encrypted, and shows only its last 4 characters after that.</span>
        </form>
      ) : k ? (<>
        <div className="row tkkey" style={{ gap: "var(--s-sm)" }}><span className="mono t2">•••• •••• •••• {k.last4}</span><span className="t1 muted">{k.by ? `Added by ${k.by}` : "Added"} {ago(k.at)}</span></div>
        <span className="t1 muted">Connect Trello uses this key in {ws.name}. Kumiban doesn’t show it again.</span>
      </>) : status.serverKey ? (<>
        <span className="t1 muted">Connect Trello uses this server’s Trello key. Add your own to use a Trello app you manage.</span>
        <div><button type="button" className="btn sm" onClick={edit}>Add your own key</button></div>
      </>) : (<>
        <span className="t1 muted">Connect Trello is off: it needs a Trello API key. Uploading a JSON export works without one.</span>
        <div><button type="button" className="btn sm" onClick={edit}>Add Trello API key</button></div>
      </>)}
    </section>
  );
}
