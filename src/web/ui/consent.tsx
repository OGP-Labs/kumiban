// SPDX-License-Identifier: FSL-1.1-MIT
// The consent page an agent opens to sign in (SPEC "Connecting agents by address"): /authorize?req=…, full page
// without the app shell. Pick the workspace, see what it will see, name it, set permissions, Allow or Cancel.
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router";
import { ApiErr } from "../integration/errors.ts";
import { Icon, Logo } from "./components/icons.tsx";
import { WsSquare } from "./components/avatars.tsx";
import { Select } from "./components/inputs.tsx";
import { colorCss } from "../../shared/palette.ts";
import { AuthCard, Loading, useTitle } from "./system.tsx";
import { LoadError } from "./loading.tsx";
import { useSession, here } from "../integration/session.ts";
import { currentWs } from "./shell.tsx";
import { PermsBox } from "./agents.tsx";
import type { Perms } from "./agents.tsx";
import "./agents.css";
import "./consent.css";
import { answerConnectRequest, loadConnectClient, loadConnectRequest } from "../integration/auth.ts";

interface Ws { id: string; name: string; color: string; role: string; slug: string; can_connect: boolean; suggested: { name: string; perms: Perms }; existing_agent: { id: string; name: string; board_ids: string[]; perms: Perms } | null; boards: { id: string; prefix: string; name: string; color: string }[] }
interface Info { client: string; address: string; expires_at: string; workspace_id: string | null; workspaces: Ws[]; me: { id: string; name: string } }
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const boardsN = (n: number) => `${n} board${n === 1 ? "" : "s"}`;
const INSTR_PH = "e.g. Ask a person before schema changes, new infrastructure or anything customer-facing.\nLink the pull request in a comment when you finish a card.\nWrite comments in English.";
type Result = { kind: "connected"; agent: string; ws: string; boards: number; names: string[] } | { kind: "cancelled" } | { kind: "expired" } | { kind: "guest" } | { kind: "failed" };

export function Consent() {
  const { me } = useSession();
  const loc = useLocation();
  const [q] = useSearchParams();
  const req = q.get("req") ?? "";
  const [info, setInfo] = useState<Info | null>(null);
  const [res, setRes] = useState<Result | null>(null);
  const [tries, setTries] = useState(0);
  const [wsId, setWsId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [board, setBoard] = useState("");
  const [perms, setPerms] = useState<Perms>({ create: true, move: true, edit: true, post: true, archive: false, lists: true });
  const [instr, setInstr] = useState("");
  const [asNew, setAsNew] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // signed out (prototype authzView, S.auth false): the client's name for "Sign in to connect <client>"
  const [signedOutClient, setSignedOutClient] = useState<string | null>(null);
  useTitle(info ? `Connect ${info.client}` : signedOutClient ? `Sign in to connect ${signedOutClient}` : "Connect an agent");
  useEffect(() => {
    if (me || !req) return;
    loadConnectClient<{ client: string }>(encodeURIComponent(req)).then((r) => setSignedOutClient(r.client), () => setRes({ kind: "expired" }));
  }, [me, req]);
  useEffect(() => {
    if (!me || !req) return;
    loadConnectRequest<Info>(encodeURIComponent(req)).then((i) => {
      setInfo(i);
      const ok = i.workspaces.filter((w) => w.can_connect);
      if (!ok.length) { setRes({ kind: "guest" }); return; }
      // prototype: the address's workspace, else the one open last if it can connect, else the first that can
      const last = me ? currentWs(me)?.id : undefined;
      const pick = i.workspace_id ?? (ok.find((w) => w.id === last) ?? ok[0]!).id;
      setWsId(pick);
      setName((ok.find((w) => w.id === pick) ?? ok[0]!).suggested.name);
    }, (e) => setRes(e instanceof ApiErr && e.status === 404 ? { kind: "expired" } : { kind: "failed" })); // a network or server error isn't an expired link
  }, [me, req, tries]);
  // the link lives 10 minutes
  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => setRes((r) => r ?? { kind: "expired" }), Math.max(0, Date.parse(info.expires_at) - Date.now()));
    return () => clearTimeout(t);
  }, [info]);

  if (!me && req && !res) return signedOutClient === null ? <Loading /> : (
    <AuthCard>
      <ConsentHead client={signedOutClient} />
      <h1>Sign in to connect {signedOutClient}</h1>
      <p className="asub">{signedOutClient} wants to connect to Kumiban. Sign in first, then pick the workspace it joins.</p>
      <Link className="btn pri big" to={`/signin?next=${here(loc)}`}>Sign in</Link>
    </AuthCard>
  );
  if (!me && !res) return <Navigate to={`/signin?next=${here(loc)}`} replace />;
  if (!req) return <AuthCard><h1>Nothing to connect</h1><p className="asub">Start from your agent: add Kumiban's address and it opens this page.</p></AuthCard>;
  const w = info?.workspaces.find((x) => x.id === wsId) ?? null;
  const existing = w?.existing_agent && !asNew ? w.existing_agent : null;
  const seen = existing ? (existing.board_ids.length ? w!.boards.filter((b) => existing.board_ids.includes(b.id)) : w!.boards) : w ? (board ? w.boards.filter((b) => b.id === board) : w.boards) : [];
  const answer = async (allow: boolean) => {
    setBusy(true); setErr("");
    try {
      const r = await answerConnectRequest<{ redirect: string; agent?: { name: string }; workspace?: { name: string }; boards?: number }>(encodeURIComponent(req), allow ? { allow, workspace_id: wsId ?? undefined, name: name.trim(), board_id: board || null, perms, instructions: instr, new_agent: asNew || undefined } : { allow });
      setRes(allow ? { kind: "connected", agent: r.agent?.name ?? name, ws: r.workspace?.name ?? "", boards: r.boards ?? 0, names: seen.map((b) => b.name) } : { kind: "cancelled" });
      window.location.assign(r.redirect);
    } catch (e) {
      if (e instanceof ApiErr && e.status === 404) setRes({ kind: "expired" });
      else if (e instanceof ApiErr && e.code === "guest") setRes({ kind: "guest" });
      else setErr(e instanceof ApiErr ? e.message : "Something went wrong.");
    } finally { setBusy(false); }
  };
  if (res) return <ResultCard r={res} client={info?.client ?? "your agent"} names={info?.workspaces.map((x) => x.name) ?? []} onClose={() => void answer(false)} onRetry={() => { setRes(null); setTries((n) => n + 1); }} />;
  if (!info) return <Loading />;
  const many = info.workspaces.length > 1;
  // prototype authzView: wsRow (radio rows, or one plain row), the "It will see" chips, the closed permissions section
  const meta = (x: Ws) => !x.can_connect ? "Guest · guests can’t connect agents" : x.existing_agent ? `Already connected as ${x.existing_agent.name}` : `${cap(x.role)} · ${boardsN(x.boards.length)} you can see`;
  const row = (x: Ws) => <><WsSquare w={x} /><span className="azwt"><b>{x.name}</b><span>{meta(x)}</span></span></>;
  const pick = many ? (
    <fieldset className="azws"><legend>Which workspace should it join?</legend>
      {info.workspaces.map((x) => (
        <label key={x.id} className={`azw${wsId === x.id ? " on" : ""}${x.can_connect ? "" : " dis"}`}>
          <input type="radio" name="ws" value={x.id} checked={wsId === x.id} disabled={!x.can_connect} onChange={() => { setWsId(x.id); setName(x.suggested.name); setBoard(""); setAsNew(false); }} />
          {row(x)}
          {x.can_connect && x.existing_agent && <span className="chip c-n">Reconnect</span>}
        </label>
      ))}
    </fieldset>
  ) : w ? <div className="azws"><span className="azlbl">Workspace</span><div className="azw one">{row(w)}</div></div> : null;
  const sees = w && (
    <div className="azsee"><span className="azlbl">It will see {seen.length === w.boards.length && w.boards.length > 1 ? "every board you can see" : boardsN(seen.length)}</span>
      <div className="azbl">{seen.slice(0, 8).map((b) => <span key={b.id} className="azb"><i style={{ background: colorCss(b.color) }} />{b.name}</span>)}{seen.length > 8 && <span className="azb">+{seen.length - 8} more</span>}
        {!seen.length && <span className="t1 muted">No boards yet. It can see new boards you can see.</span>}</div></div>
  );
  const buttons = (label: string) => (
    <div className="row azbtns">
      <button type="button" className="btn big grow" disabled={busy} onClick={() => void answer(false)}>Cancel</button>
      <button type={existing ? "button" : "submit"} className="btn pri big grow" aria-busy={busy || undefined} disabled={busy || !w || (!existing && !name.trim())} onClick={existing ? () => void answer(true) : undefined}>{label}</button>
    </div>
  );
  const error = err && <p className="formerr" role="alert"><Icon n="alert" size={16} />{err}</p>;
  if (existing) return (
    <AuthCard>
      <ConsentHead client={info.client} />
      <h1>Reconnect {existing.name}</h1>
      <p className="asub">{info.client} is signing in again. It keeps its name, boards, permissions and history.</p>
      {pick}{sees}{error}
      {buttons("Reconnect")}
      <button type="button" className="btn ghost azfresh" onClick={() => { setAsNew(true); setName(w!.suggested.name); }}>Connect as a new agent instead</button>
    </AuthCard>
  );
  return (
    <AuthCard>
      <ConsentHead client={info.client} />
      <h1>Connect {info.client} to Kumiban</h1>
      <p className="asub">{many ? "Pick the workspace it joins. " : ""}It works as an agent you own.</p>
      <form className="stack azform" onSubmit={(e) => { e.preventDefault(); void answer(true); }}>
        {pick}
        {w && (<>
          <label className="f">Agent name<input className="in" value={name} maxLength={60} required onChange={(e) => setName(e.target.value)} /></label>
          <div className="f"><span aria-hidden="true">Boards</span><Select label="Boards" value={board} onChange={setBoard} options={[{ value: "", label: "Every board I can see" }, ...w.boards.map((b) => ({ value: b.id, label: b.name }))]} /></div>
          {sees}
          <details className="azmore"><summary>Permissions and instructions</summary>
            <div className="stack">
              <PermsBox perms={perms} onChange={setPerms} />
              <label className="f"><span>Instructions <span className="sample">(optional)</span></span><textarea className="in" rows={3} maxLength={4000} placeholder={INSTR_PH} value={instr} onChange={(e) => setInstr(e.target.value)} /></label>
            </div>
          </details>
        </>)}
        {error}
        {buttons("Allow")}
        <p className="sample azfoot">You can disconnect it any time on the Agents page.</p>
      </form>
    </AuthCard>
  );
}

// the agent's initials (prototype GUIDE_META), three dots, the Kumiban mark
const INITIALS: Record<string, string> = { "Claude Code": "CC", Codex: "CX", Cursor: "CU", "VS Code": "VS", "VS Code (Copilot)": "VS", Windsurf: "WS", "Gemini CLI": "GE", Claude: "CL", "Claude (web & desktop)": "CL", ChatGPT: "GP", "Other MCP client": "MC" };
function ConsentHead({ client }: { client: string }) {
  return <div className="azlogos" aria-hidden="true"><span className="gico">{INITIALS[client] ?? "AG"}</span><span className="azdots">···</span><span className="azh"><Logo size={22} name={false} /></span></div>;
}

function ResultCard({ r, client, names, onClose, onRetry }: { r: Result; client: string; names: string[]; onClose: () => void; onRetry: () => void }) {
  // SPEC "Agent sign-in, Connected": the boards it can see, up to 5 chips then "+N more"
  if (r.kind === "connected") return (
    <AuthCard><span className="aico ok"><Icon n="check" size={24} /></span><h1>{r.agent} is connected</h1>
      <p className="asub">It joined <b>{r.ws}</b> and can see {boardsN(r.boards)}.</p>
      {r.names.length > 0 && <div className="azdone-b">{r.names.slice(0, 5).map((n, i) => <span key={i} className="chip c-n">{n}</span>)}{r.names.length > 5 && <span className="t1 muted">+{r.names.length - 5} more</span>}</div>}
      <p className="asub azafter">It never sees more than you can. Change its boards any time on the Agents page. You can close this tab and go back to {client}.</p>
      <a className="btn big" href="/app">Open Kumiban</a>
    </AuthCard>
  );
  // no button, the request is spent; the Claude Code steps only for Claude Code
  if (r.kind === "cancelled") return <AuthCard><span className="aico"><Icon n="x" size={22} /></span><h1>Not connected</h1><p className="asub">Nothing was shared, and {client} was told you said no. You can close this tab.</p>
    <div className="box azagain"><b className="t2">Changed your mind?</b><p className="t2 muted">This sign-in can’t be reused. Start again from {client}{/claude code/i.test(client) ? <>: type <code>/mcp</code>, pick <b>kumiban</b> and choose <b>Authenticate</b></> : null}.</p></div></AuthCard>;
  if (r.kind === "guest") return (
    <AuthCard><ConsentHead client={client} /><h1>Guests can’t connect agents</h1>
      <p className="asub">You’re a guest in {names.join(", ") || "this workspace"}. Ask an admin to make you a member, then connect {client} again.</p>
      <button type="button" className="btn big" onClick={onClose}>Close</button></AuthCard>
  );
  if (r.kind === "failed") return <AuthCard><ConsentHead client={client} /><LoadError kind="rows" what="this sign-in request" onRetry={onRetry} /></AuthCard>;
  return <AuthCard><ConsentHead client={client} /><h1>This link has expired</h1><p className="asub">Sign-in links work for 10 minutes. Go back to {client} and connect again; it opens a fresh link.</p></AuthCard>;
}
