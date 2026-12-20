// SPDX-License-Identifier: FSL-1.1-MIT
// Signed-out pages (SPEC §7 Sign in / Sign up / Reset / Invite, System pages › Self-hosted first run).
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import type { Me } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { useSession } from "../integration/session.ts";
import { GoogleMark, Icon } from "./components/icons.tsx";
import { WsSquare } from "./components/avatars.tsx";
import { useToast } from "./components/toasts.tsx";
import { EMAIL, Field, Form, PwField, raw, useForm, val } from "./components/inputs.tsx";
import { AuthCard, Loading, useTitle } from "./system.tsx";
import { setCurrentWs } from "./shell.tsx";
import { SlugField, SlugLine } from "./ws-slug-field.tsx";
import { wsSlugFrom, wsSlugProblem } from "../../shared/ws-slug.ts";
import { acceptInvitation, forgotPassword, loadInvitation, loadResetLink, resendVerify, resetPassword, setUp, signIn, signOutSession, signUp, verifyEmail } from "../integration/auth.ts";
import { googleStartUrl } from "../integration/urls.ts";

const pwCheck = (pw: string) => (!pw ? "Enter a password." : pw.length < 8 ? "Use at least 8 characters." : null);
const emailCheck = (e: string) => (!e ? "Enter your email address." : !EMAIL.test(e) ? "Enter a valid email address." : null);
// where a signed-in person lands: back to `next`, else Home, else onboarding step 1
const landing = (me: Me | null, next: string | null) => (next && next.startsWith("/") && !next.startsWith("//") ? next : me && !me.workspaces.length ? "/welcome" : "/app");

function Google({ label, next }: { label: string; next?: string | null }) {
  const { config } = useSession();
  if (!config.google) return null;
  return (<>
    <a className="btn gbtn" href={googleStartUrl(next)}>
      <GoogleMark />
      {label}
    </a>
    <div className="or">or</div>
  </>);
}

const GOOGLE_ERRORS: Record<string, string> = {
  google_failed: "Signing in with Google didn’t work. Try again.",
  google_unverified: "Your Google account’s email address isn’t verified. Verify it with Google, or sign in with email.",
  signup_closed: "There’s no Kumiban account for that Google address. Sign-up is by invite: ask someone in your team to invite you.",
};
// Google sign-in came back with an error (the server sends it to /signin?error=; prototype auth.js 2026-12-20): a
// banner under the heading, above Continue with Google
function GoogleError({ code }: { code: string | null }) {
  const text = code ? GOOGLE_ERRORS[code] : undefined;
  return text ? <div className="abanner bad" role="alert"><Icon n="warn" size={16} /><span>{text}</span></div> : null;
}

export function Setup() {
  const { config } = useSession();
  const f = useForm();
  const [show, setShow] = useState(false);
  // the short name follows the workspace name until "Change" opens the field (prototype slugUnder('slugSu')); nobody
  // is on the server yet, so only the shape is checked here and the setup request answers the rest
  const [wsName, setWsName] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const shown = slug ?? wsSlugFrom(wsName);
  const problem = slug !== null ? (slug ? wsSlugProblem(slug) : "Pick a short name.") : null;
  useTitle("Set up Kumiban");
  if (!config.setupNeeded) return <Navigate to="/signin" replace />;
  const submit = () => {
    const el = f.ref.current, name = val(el, "name"), email = val(el, "email"), password = raw(el, "password"), workspace = val(el, "workspace");
    void f.run({ name: !name && "Enter your name.", email: emailCheck(email), password: pwCheck(password), workspace: !workspace && "Name your workspace.", slug: problem }, async () => {
      await setUp({ name, email, password, workspace, ...(slug ? { slug } : {}) });
      window.location.assign("/app?onboarding=2"); // a full load: the server now has an owner
    }, ["name", "email", "password", "workspace", "slug"]);
  };
  return (
    <AuthCard sys>
      <span className="chip c-n" style={{ alignSelf: "center" }}>First run</span>
      <h1>Set up Kumiban</h1>
      <p className="asub">This server has no accounts yet. Create the owner account. You can invite everyone else after this.</p>
      <Form form={f} onSubmit={submit}>
        <Field name="name" label="Full name" autoComplete="name" autoFocus />
        <Field name="email" label="Email" type="email" autoComplete="email" />
        <PwField name="password" label="Password" auto="new-password" hint="At least 8 characters." show={show} setShow={setShow} />
        <div className="stack" style={{ gap: 0 }}>
          <Field name="workspace" label="Workspace name" placeholder="e.g. Northwind Labs" hint="Usually your company or team. You can change it later." onChange={(e) => setWsName(e.target.value)} />
          {slug === null ? <SlugLine slug={shown} onChange={() => setSlug(shown)} />
            : <SlugField id="su-slug" value={slug} onChange={setSlug} check={problem ? { slug, ok: false, reason: "invalid", message: problem } : null} err={f.errors.slug} />}
        </div>
        <button className="btn pri big" disabled={f.busy}>Create owner account</button>
      </Form>
      <p className="sample" style={{ margin: 0 }}>This page only shows once, while the server has no accounts.</p>
    </AuthCard>
  );
}

export function SignIn() {
  const { config, me, reload, setMe } = useSession();
  const [q] = useSearchParams();
  const nav = useNavigate();
  const f = useForm();
  const [show, setShow] = useState(false);
  const next = q.get("next"), expired = q.get("expired") === "1", gerr = q.get("error");
  useTitle("Sign in");
  if (me && !expired) return <Navigate to={landing(me, next)} replace />;
  // session ended (prototype sysBody 'session'): the system card with one Sign in button, which opens the form; the
  // stale session is dropped first so the form shows instead of sending you back
  if (expired) return (
    <AuthCard sys>
      <span className="aico"><Icon n="lock" size={22} /></span>
      <h1>You’ve been signed out</h1>
      <p className="asub">For your security, sessions end after 30 days, or when you sign out on another device. Sign in again to pick up where you left off.</p>
      <Link className="btn pri big" to={next ? `/signin?next=${encodeURIComponent(next)}` : "/signin"} onClick={() => setMe(null)}>Sign in</Link>
    </AuthCard>
  );
  const submit = () => {
    const el = f.ref.current, email = val(el, "email"), password = raw(el, "password");
    void f.run({ email: emailCheck(email), password: !password && "Enter your password." }, async () => {
      await signIn({ email, password });
      nav(landing(await reload(), next), { replace: true });
    }, ["email", "password"]);
  };
  return (
    <AuthCard>
      <h1>Sign in to Kumiban</h1>
      <GoogleError code={gerr} />
      <Google label="Continue with Google" next={next} />
      <Form form={f} onSubmit={submit}>
        <Field name="email" label="Email" type="email" autoComplete="email" autoFocus />
        <PwField name="password" label="Password" auto="current-password" show={show} setShow={setShow} extra={<Link to="/forgot" className="lnk">Forgot password?</Link>} />
        <button className="btn pri big" disabled={f.busy}>Sign in</button>
      </Form>
      {/* by sign-up mode (prototype signupMode): never "Create an account" on an invite-only server */}
      {config.allowSignup ? <p className="afoot">New to Kumiban? <Link to="/signup">Create an account</Link></p>
        : config.inviteRequests ? <p className="afoot">No account yet? Kumiban is invite-only for now. <a href="/#request-invite">Request an invite</a></p>
          : <p className="afoot">No account yet? Ask an admin of this Kumiban to invite you.</p>}
    </AuthCard>
  );
}

export function SignUp() {
  const { config, me, reload } = useSession();
  const nav = useNavigate();
  const f = useForm();
  const [show, setShow] = useState(false);
  useTitle("Create your account");
  if (me) return <Navigate to={landing(me, null)} replace />;
  // invite-only with the Request an invite form (prototype signupMode 'invite-form')
  if (!config.allowSignup && config.inviteRequests) return (
    <AuthCard>
      <span className="aico"><Icon n="lock" size={22} /></span>
      <h1>Kumiban is invite-only for now</h1>
      <p className="asub">Request an invite with your email and we’ll reply. Already invited? Open the link in your invite email to make your account.</p>
      <a className="btn big pri" href="/#request-invite">Request an invite</a>
      <p className="afoot">Have an account? <Link to="/signin">Sign in</Link></p>
    </AuthCard>
  );
  if (!config.allowSignup) return (
    <AuthCard>
      <span className="aico"><Icon n="lock" size={22} /></span>
      <h1>Sign-up is by invite</h1>
      <p className="asub">This Kumiban server only lets people in by invite. Ask an admin to invite you.</p>
      <Link className="btn big" to="/signin">Sign in</Link>
    </AuthCard>
  );
  const submit = () => {
    const el = f.ref.current, name = val(el, "name"), email = val(el, "email"), password = raw(el, "password");
    void f.run({ name: !name && "Enter your name.", email: emailCheck(email), password: pwCheck(password) }, async () => {
      await signUp({ name, email, password });
      await reload();
      nav("/check-email", { replace: true });
    }, ["name", "email", "password"]);
  };
  return (
    <AuthCard>
      <h1>Create your account</h1>
      <p className="asub">Start free with your whole team. Agents and guests are never billed.</p>
      <Google label="Sign up with Google" />
      <Form form={f} onSubmit={submit}>
        <Field name="name" label="Full name" autoComplete="name" autoFocus />
        <Field name="email" label="Work email" type="email" autoComplete="email" />
        <PwField name="password" label="Password" auto="new-password" hint="At least 8 characters." show={show} setShow={setShow} />
        <button className="btn pri big" disabled={f.busy}>Create account</button>
        <p className="sample" style={{ textAlign: "center", margin: 0 }}>By creating an account you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.</p>
      </Form>
      <p className="afoot">Already have an account? <Link to="/signin">Sign in</Link></p>
    </AuthCard>
  );
}

// "Check your email": resend with a 30 s cooldown, or use a different email
// sent: the toast after a resend (the verify banner names the address, prototype verifyResend)
export function useResend(sent = "Sent again. Check your spam folder too.") {
  const toast = useToast();
  const [until, setUntil] = useState(() => Date.now() + 30e3);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  const resend = async () => {
    try { await resendVerify(); toast(sent); setUntil(Date.now() + 30e3); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't send it. Try again."); }
  };
  return { left, resend };
}

export function CheckEmail() {
  const { me, setMe } = useSession();
  const nav = useNavigate();
  const { left, resend } = useResend();
  useTitle("Check your email");
  if (!me) return <Navigate to="/signin" replace />;
  if (me.user.verified) return <Navigate to={landing(me, null)} replace />;
  const different = async () => { await signOutSession(); setMe(null); nav("/signup", { replace: true }); };
  return (
    <AuthCard>
      <span className="aico"><Icon n="mail" size={22} /></span>
      <h1>Check your email</h1>
      <p className="asub">We sent a link to <b>{me.user.email}</b>. Open it to verify your address and finish setting up.</p>
      <Link className="btn pri big" to={landing(me, null)}>Continue to Kumiban</Link>
      <div className="row" style={{ justifyContent: "center", gap: 16 }}>
        <button type="button" className="lnk" onClick={resend} disabled={left > 0}>{left > 0 ? `Resend email (${left} s)` : "Resend email"}</button>
        <button type="button" className="lnk" onClick={different}>Use a different email</button>
      </div>
    </AuthCard>
  );
}

const once = new Map<string, Promise<unknown>>(); // a link is used once, even if React runs the effect twice
export function Verify() {
  const { me, reload } = useSession();
  const [q] = useSearchParams();
  const token = q.get("token") ?? "";
  const [state, setState] = useState<{ ok: boolean } | null>(null);
  useTitle("Verify your email");
  useEffect(() => {
    if (!once.has(token)) once.set(token, verifyEmail({ token }));
    once.get(token)!.then(() => { setState({ ok: true }); void reload(); }, () => setState({ ok: false }));
  }, [token, reload]);
  if (!state) return <Loading />;
  // prototype system.js 'verified' / 'badlink': the centred system card (.acard.sys)
  return state.ok ? (
    <AuthCard sys>
      <span className="aico"><Icon n="check" size={22} /></span>
      <h1>Email verified</h1>
      <p className="asub">Thanks. Your address is confirmed.</p>
      <Link className="btn pri big" to={me ? landing(me, null) : "/signin"}>{me ? "Continue" : "Sign in"}</Link>
    </AuthCard>
  ) : (
    <AuthCard sys>
      <span className="aico bad"><Icon n="warn" size={22} /></span>
      <h1>This link doesn’t work</h1>
      <p className="asub">It was already used or it expired. Links in our emails work once, for a limited time.</p>
      {me ? <Link className="btn pri big" to="/check-email">Send a new link</Link> : <Link className="btn pri big" to="/signin">Sign in</Link>}
    </AuthCard>
  );
}

export function Forgot() {
  const f = useForm();
  const [sent, setSent] = useState<string | null>(null);
  useTitle("Reset your password");
  const submit = () => {
    const email = val(f.ref.current, "email");
    void f.run({ email: emailCheck(email) }, async () => { await forgotPassword({ email }); setSent(email); }, ["email"]);
  };
  if (sent) return (
    <AuthCard>
      <span className="aico"><Icon n="mail" size={22} /></span>
      <h1>Check your email</h1>
      <p className="asub">If there's an account for <b>{sent}</b>, we sent a link to reset the password. It works for 1 hour.</p>
      <p className="afoot"><Link to="/signin">Back to sign in</Link></p>
    </AuthCard>
  );
  return (
    <AuthCard>
      <h1>Reset your password</h1>
      <p className="asub">Enter the email you sign in with and we'll send you a link.</p>
      <Form form={f} onSubmit={submit}>
        <Field name="email" label="Email" type="email" autoComplete="email" autoFocus />
        <button className="btn pri big" disabled={f.busy}>Send reset link</button>
      </Form>
      <p className="afoot"><Link to="/signin">Back to sign in</Link></p>
    </AuthCard>
  );
}

export function Reset() {
  const { reload } = useSession();
  const [q] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const f = useForm();
  const [show, setShow] = useState(false);
  useTitle("Choose a new password");
  // prototype reset (2026-12-20): "For <email>. You’ll be signed in here and signed out everywhere else."; a link that
  // is no good (or not checked yet) keeps only the second sentence
  const [resetFor, setResetFor] = useState<string | null>(null);
  const token = q.get("token") ?? "";
  useEffect(() => { if (token) loadResetLink<{ email: string }>(token).then((r) => setResetFor(r.email), () => {}); }, [token]);
  const submit = () => {
    const el = f.ref.current, password = raw(el, "password"), confirm = raw(el, "confirm");
    void f.run({ password: pwCheck(password), confirm: !pwCheck(password) && password !== confirm && "Passwords don't match." }, async () => {
      await resetPassword({ token: q.get("token") ?? "", password });
      toast("Password updated");
      nav(landing(await reload(), null), { replace: true });
    }, ["password"]);
  };
  return (
    <AuthCard>
      <h1>Choose a new password</h1>
      <p className="asub">{resetFor ? `For ${resetFor}. ` : ""}You’ll be signed in here and signed out everywhere else.</p>
      <Form form={f} onSubmit={submit}>
        <PwField name="password" label="New password" auto="new-password" hint="At least 8 characters." show={show} setShow={setShow} autoFocus />
        <Field name="confirm" label="Confirm password" type={show ? "text" : "password"} autoComplete="new-password" />
        <button className="btn pri big" disabled={f.busy}>Update password and sign in</button>
      </Form>
      <p className="afoot">Link not working? <Link to="/forgot">Ask for a new one</Link></p>
    </AuthCard>
  );
}

interface InviteInfo { state: "ok" | "used" | "expired" | "revoked"; email: string; role: string; workspace: { name: string; color: string }; invitedBy: { name: string }; account: boolean }
export function InvitePage() {
  const { token = "" } = useParams();
  const { me, reload, setMe } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const f = useForm();
  const [show, setShow] = useState(false);
  const [inv, setInv] = useState<InviteInfo | null | false>(null);
  const loaded = useRef(false);
  useTitle("Join your team");
  useEffect(() => { if (loaded.current) return; loaded.current = true; loadInvitation<InviteInfo>(encodeURIComponent(token)).then(setInv, () => setInv(false)); }, [token]);
  if (inv === null) return <Loading />;
  const next = `/invite/${token}`;
  if (inv === false) return (
    <AuthCard sys><span className="aico bad"><Icon n="warn" size={22} /></span><h1>This invite link isn’t valid</h1><p className="asub">Check the link in the email, or ask for a new invite.</p><Link className="btn pri big" to="/signin">Sign in</Link></AuthCard>
  );
  if (inv.state === "used") return (
    <AuthCard sys><span className="aico"><Icon n="mail" size={22} /></span><h1>This invite was already used</h1><p className="asub">Each invite link works once. If you joined with it, sign in. If not, ask for a new invite.</p><Link className="btn pri big" to={me ? "/app" : "/signin"}>{me ? "Go to Home" : "Sign in"}</Link></AuthCard>
  );
  if (inv.state !== "ok") return (
    <AuthCard sys><span className="aico"><Icon n="mail" size={22} /></span><h1>This invite has expired</h1><p className="asub">Invites work for 7 days. Ask {inv.invitedBy.name} to send a new one from Settings › Members.</p>{me ? <Link className="btn big" to="/app">Go to Home</Link> : <Link className="btn big" to="/signin">I already have an account</Link>}</AuthCard>
  );
  const joined = async (r: { workspaceId: string }) => { setCurrentWs(r.workspaceId); await reload(); toast(`Welcome to ${inv.workspace.name}`); nav("/app", { replace: true }); };
  const head = (<><WsSquare w={inv.workspace} big /><h1>Join {inv.workspace.name}</h1><p className="asub">{inv.invitedBy.name} invited you to work on its boards with the team and their agents, as {inv.role === "admin" ? "an admin" : `a ${inv.role}`}.</p></>);
  if (me) {
    if (me.user.email !== inv.email) {
      const out = async () => { await signOutSession(); setMe(null); };
      return <AuthCard sys>{head}<div className="note">This invite is for <b>{inv.email}</b>, but you’re signed in as <b>{me.user.email}</b>.</div><button type="button" className="btn pri big" onClick={out}>Sign out and continue</button></AuthCard>;
    }
    return (
      <AuthCard sys>{head}
        <Form form={f} onSubmit={() => void f.run({}, async () => joined(await acceptInvitation(encodeURIComponent(token))))}>
          <button className="btn pri big" disabled={f.busy}>Join {inv.workspace.name}</button>
        </Form>
      </AuthCard>
    );
  }
  if (inv.account) return (
    <AuthCard sys>{head}<p className="note">You already have an account for <b>{inv.email}</b>.</p><Link className="btn pri big" to={`/signin?next=${encodeURIComponent(next)}`}>Sign in to join</Link></AuthCard>
  );
  const submit = () => {
    const el = f.ref.current, name = val(el, "name"), password = raw(el, "password");
    void f.run({ name: !name && "Enter your name.", password: pwCheck(password) }, async () => {
      try { await joined(await acceptInvitation(encodeURIComponent(token), { name, password })); }
      catch (e) { if (e instanceof ApiErr && e.code === "sign_in_required") { nav(`/signin?next=${encodeURIComponent(next)}`); return; } throw e; }
    }, ["name", "password"]);
  };
  return (
    <AuthCard>{head}
      <Google label="Join with Google" next={next} />
      <Form form={f} onSubmit={submit}>
        <Field name="email" label="Email" type="email" value={inv.email} readOnly aria-readonly="true" />
        <Field name="name" label="Full name" autoComplete="name" autoFocus />
        <PwField name="password" label="Password" auto="new-password" hint="At least 8 characters." show={show} setShow={setShow} />
        <button className="btn pri big" disabled={f.busy}>Join {inv.workspace.name}</button>
      </Form>
      <p className="afoot">Already have an account? <Link to={`/signin?next=${encodeURIComponent(next)}`}>Sign in</Link></p>
    </AuthCard>
  );
}
