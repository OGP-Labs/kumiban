// SPDX-License-Identifier: FSL-1.1-MIT
// Onboarding (SPEC §7 Onboarding): step 1 is a full page; steps 2–3 are a closable modal over Home.
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import type { WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { useSession } from "../integration/session.ts";
import { Icon } from "./components/icons.tsx";
import { useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { EMAIL, Field, Form, Select, useForm, val } from "./components/inputs.tsx";
import { AuthCard, useTitle } from "./system.tsx";
import { setCurrentWs } from "./shell.tsx";
import { wsBase } from "../integration/ws-path.ts";
import { SlugField, SlugLine, useSlugCheck } from "./ws-slug-field.tsx";
import { CLIENTS } from "./agents.tsx";
import { loadMcpAddress } from "../integration/agents.ts";
import type { SlugCheck } from "./ws-slug-field.tsx";
import { createWorkspace, suggestWorkspaceSlug } from "../integration/workspace.ts";
import { sendInvitation } from "../integration/members.ts";

const ROLES = ["Product manager", "Designer", "Developer", "Founder or lead"] as const;
const dots = (step: number) => <div className="obdots" role="img" aria-label={`Step ${step} of 3`}>{[1, 2, 3].map((i) => <span key={i} className={i <= step ? "on" : ""} />)}</div>;

export function Welcome() {
  const { me, reload } = useSession();
  const [q] = useSearchParams();
  const nav = useNavigate();
  const f = useForm();
  const [role, setRole] = useState<(typeof ROLES)[number]>("Product manager");
  // the short name: made from the name and shown under it; "Change" lets you pick your own
  const [name, setName] = useState("");
  const [auto, setAuto] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  useEffect(() => {
    if (slug !== null || !name.trim()) { setAuto(""); return; }
    let live = true;
    const t = setTimeout(() => { suggestWorkspaceSlug<SlugCheck>(encodeURIComponent(name.trim())).then((r) => { if (live) setAuto(r.slug); }, () => {}); }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [name, slug]);
  const check = useSlugCheck(slug ?? "", undefined, slug === null);
  const leaving = useRef(false);
  useTitle("Name your workspace");
  // leaving: the workspace was just made; the reload must not send us to /app before step 2 opens over Home
  if (me && me.workspaces.length && q.get("new") !== "1" && !leaving.current) return <Navigate to="/app" replace />;
  const submit = () => {
    const el = f.ref.current, name = val(el, "name");
    const decisionsOnly = (el?.elements.namedItem("decisionsOnly") as HTMLInputElement | null)?.checked ?? false;
    void f.run({ name: !name && "Enter a name for the workspace.", slug: slug === "" ? "Pick a short name." : slug !== null && check && !check.ok && (check.reason === "taken" ? `${check.slug} is taken.` : check.message) }, async () => {
      const r = await createWorkspace<{ workspace: { id: string } }>({ name, title: role, decisionsOnly, ...(slug ? { slug } : {}) });
      setCurrentWs(r.workspace.id);
      leaving.current = true;
      await reload();
      nav("/app?onboarding=2", { replace: true });
    }, ["name", "slug"]);
  };
  return (
    <AuthCard>
      {dots(1)}
      <h1>Name your workspace</h1>
      <p className="asub">Usually your company or team. You can change it later.</p>
      <Form form={f} onSubmit={submit}>
        <Field name="name" label="Workspace name" placeholder="e.g. Northwind Labs" autoFocus onChange={(e) => setName(e.target.value)} />
        {slug === null
          ? <SlugLine slug={name.trim() ? auto : ""} onChange={() => setSlug(auto)} />
          : <SlugField id="ob-slug" value={slug} onChange={setSlug} check={check} err={f.errors.slug} />}
        <fieldset className="obrole">
          <legend>What do you do?</legend>
          {ROLES.map((r) => (
            <label key={r}><input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} /><span>{r}</span></label>
          ))}
        </fieldset>
        <label className="obdec"><input type="checkbox" name="decisionsOnly" /> Decisions only for now: our agents work elsewhere and come here to ask</label>
        <button className="btn pri big" disabled={f.busy}>Continue</button>
      </Form>
    </AuthCard>
  );
}

// steps 2–3; closing skips the rest (Home's Get started checklist picks it up)
export function OnboardingModal({ ws, step, onStep, onClose }: { ws: WorkspaceRef; step: 2 | 3; onStep: (s: 2 | 3) => void; onClose: () => void }) {
  const toast = useToast();
  const f = useForm();
  const [roles, setRoles] = useState<("member" | "admin")[]>(["member", "member", "member"]);
  const dev = ws.title === "Developer";
  const nav = useNavigate();
  // step 3 (prototype obStep): a non-developer gets the workspace address to send; "I'll connect my own agent" and a
  // developer get the client tiles (Claude Code preselected for a developer), Continue opens that client's guide
  const [own, setOwn] = useState(false);
  const [client, setClient] = useState<string | null>(dev ? "claude_code" : null);
  const [address, setAddress] = useState<string | null>(null);
  useEffect(() => { if (step === 3 && !dev) loadMcpAddress<{ address: string }>(ws.id).then((r) => setAddress(r.address), () => {}); }, [step, dev, ws.id]);
  const copy = (t: string) => void navigator.clipboard.writeText(t).then(() => toast("Copied"), () => toast("Couldn't copy. Select the address and copy it."));
  const sendInvites = () => {
    const emails = [0, 1, 2].map((i) => val(f.ref.current, `email${i}`));
    const checks = Object.fromEntries(emails.map((e, i) => [`email${i}`, e && !EMAIL.test(e) ? `“${e}” isn't a valid email.` : null]));
    void f.run(checks, async () => {
      let sent = 0;
      const unsent: string[] = [];
      for (const [i, email] of emails.entries()) {
        if (!email) continue;
        try { const r = await sendInvitation<{ emailSent?: boolean }>(ws.id, { email, role: roles[i] }); if (r.emailSent === false) unsent.push(email); else sent++; }
        catch (e) { if (e instanceof ApiErr) throw new ApiErr(e.status, { code: e.code, message: e.message, field: `email${i}` }); throw e; }
      }
      // invites whose email failed still stand: Settings › Members › Pending invites › Resend sends them again
      if (unsent.length) toast(`Invited ${unsent.join(", ")}, but the email couldn't be sent. Resend it from Settings › Members.`);
      else if (sent) toast(`Invited ${sent} ${sent > 1 ? "people" : "person"}`); // prototype obInvite
      onStep(3);
    }, ["email0", "email1", "email2"]);
  };
  return (
    <Dialog open onClose={onClose} className="sheet ob" label={`Set up ${ws.name}`}>
      <div className="dlgh obh">{dots(step)}<button type="button" className="btn ghost icon end" aria-label="Close" onClick={onClose}><Icon n="x" /></button></div>
      <div className="dlgb obbody">
        {step === 2 ? (<>
          <h1>Invite your team</h1>
          <p className="asub">{dev ? "Add the PMs and designers who’ll answer your agents’ questions." : "Add your developers. They connect their own agents, like Claude Code, after they join."} Agents and guests are never billed.</p>
          <Form form={f} onSubmit={sendInvites} prefix="ob" className="stack obform">
            {[0, 1, 2].map((i) => (
              <div key={i} className="obrow">
                <Field name={`email${i}`} label={<span className="sr">Teammate email {i + 1}</span>} type="email" placeholder="name@company.com" autoFocus={i === 0} {...(i === 0 ? { "data-autofocus": true } : {})} />
                <Select label={`Role for teammate ${i + 1}`} value={roles[i] ?? "member"} options={[{ value: "member", label: "Member" }, { value: "admin", label: "Admin" }]} onChange={(v) => setRoles((r) => r.map((x, j) => (j === i ? v : x)))} />
              </div>
            ))}
            <span className="sample">Admins can manage people, agents and settings. Add guests later from a board's Share menu.</span>
            <button className="btn pri big" style={{ marginTop: 4 }} disabled={f.busy}>Send invites</button>
            <button type="button" className="btn ghost big" onClick={() => onStep(3)}>Skip for now</button>
          </Form>
          <Link to={`${wsBase()}/import`} className="obtrello" onClick={onClose}><Icon n="trello" size={16} />Bring your boards from Trello</Link>
        </>) : dev || own ? (<>
          <h1>{dev ? "Connect your agent" : "Connect your first agent"}</h1>
          <p className="asub">Where does your agent run? You'll get a token and a one-line setup.</p>
          <div className="obgrid">{CLIENTS.map((c) => (
            <button key={c.k} type="button" className={`obtile${client === c.k ? " on" : ""}`} aria-pressed={client === c.k} onClick={() => setClient(c.k)}><b>{c.label}</b><span>{tileHint(c.url?.file ?? c.tok.file)}</span></button>
          ))}</div>
          <button type="button" className="btn pri big" disabled={!client} onClick={() => { onClose(); nav(`${wsBase()}/agents?connect=${client}`); }}>Continue</button>
          <button type="button" className="btn ghost big" onClick={() => { onClose(); toast("You're all set"); }}>Skip for now</button>
        </>) : (<>
          <h1>Bring your developer’s agent</h1>
          <p className="asub">Your developers connect their own agents after they join. Nothing to install for you. Send them this address if they ask.</p>
          {address && <div className="obaddr"><code>{address}</code><button type="button" className="btn sm" onClick={() => copy(address)}>Copy</button></div>}
          <button type="button" className="btn pri big" onClick={() => { onClose(); toast("You're all set"); }}>Done</button>
          <button type="button" className="btn ghost big" onClick={() => setOwn(true)}>I’ll connect my own agent</button>
        </>)}
      </div>
    </Dialog>
  );
}

// the line under a client tile (prototype obtile): how its setup looks
const tileHint = (file: string) => file === "Terminal" ? "Terminal command" : file === "Address" ? "Remote MCP server URL" : `${file.split("/").pop() ?? file} entry`;
