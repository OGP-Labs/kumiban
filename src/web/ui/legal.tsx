// SPDX-License-Identifier: FSL-1.1-MIT
// Privacy and terms pages (prototype screens/legal.js).
import { Fragment } from "react";
import type { MouseEvent } from "react";
import { Logo } from "./components/icons.tsx";
import { LAST_UPDATED, LEGAL, TERMS_UPDATED, SUBPROCESSORS, placeholdersIn, retentionRows } from "./lib/legal.ts";
import type { Block, Keep } from "./lib/legal.ts";
import { useTitle } from "./system.tsx";

// /privacy and /terms: one reading column, a sticky numbered Contents list (a closed disclosure under the title on phones).
// The words are in ../legal.ts; [Legal text] boxes and [brackets] are placeholders until the legal text is supplied.
export function Legal({ kind, keep, signedIn, sourceUrl, contactEmail }: { kind: "privacy" | "terms"; keep: Keep; signedIn: boolean; sourceUrl: string; contactEmail: string }) {
  const d = LEGAL[kind];
  useTitle(d.title);
  const jump = (e: MouseEvent, i: number) => {
    e.preventDefault();
    const el = document.getElementById(`lg-${i}`);
    el?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#lg-${i}`);
  };
  const links = d.sections.map((s, i) => <a key={s.title} href={`#lg-${i}`} onClick={(e) => jump(e, i)}>{i + 1}. {s.title}</a>);
  const repo = sourceUrl.replace(/\/+$/, "");
  // the draft's [bracketed] gaps are highlighted, as text (never HTML)
  const gaps = (t: string) => t.split(/(\[[^\]]+\])/).map((x, i) => (i % 2 ? <mark key={i} className="lggap">{x}</mark> : x));
  const block = (b: Block, j: number) => {
    switch (b.k) {
      case "p": return <p key={j}>{gaps(b.t)}</p>;
      case "ph": return <div key={j} className="lgph"><b>[Legal text]</b> {b.t}</div>;
      case "fixed": return <div key={j} className="lgfixed"><p><b>{b.lead}</b> {b.t}</p></div>;
      case "subprocessors": return <table key={j}><thead><tr><th>Provider</th><th>What for</th><th>Where</th></tr></thead><tbody>{SUBPROCESSORS.map((r) => <tr key={r[0]}>{r.map((x, i) => <td key={i}>{x}</td>)}</tr>)}</tbody></table>;
      case "retention": return <table key={j}><thead><tr><th>What</th><th>How long</th></tr></thead><tbody>{retentionRows(keep).map(([a, b2]) => <tr key={a}><td>{a}</td><td>{b2}</td></tr>)}</tbody></table>;
      case "ul": return <ul key={j}>{b.items.map(([lead, t]) => <li key={lead}><b>{lead}</b> {gaps(t)}</li>)}</ul>;
      // Email: the server's CONTACT_EMAIL (never written into the repo); without one, the footer's GitHub link
      case "contact": return <div key={j} className="tgrid">{contactEmail ? <><span className="muted">Email</span><span><a href={`mailto:${contactEmail}`}>{contactEmail}</a></span></> : <><span className="muted">Questions</span><span><a href={`${repo}/issues`} target="_blank" rel="noopener noreferrer">On GitHub</a></span></>}{b.rows.map(([l, v]) => <Fragment key={l}><span className="muted">{l}</span><span>{gaps(v)}</span></Fragment>)}</div>;
    }
  };
  return (
    <div className="legal">
      <header className="lghead"><div className="lgheadin">
        <a href="/" className="alogo" aria-label="Kumiban home"><Logo size={22} /></a>
        <span className="grow" />
        <a className="btn sm ghost" href={d.other.href}>{d.other.label}</a>
        <a className="btn sm" href={signedIn ? "/app" : "/signin"}>{signedIn ? "Open Kumiban" : "Sign in"}</a>
      </div></header>
      <div className="lgwrap">
        <nav className="lgtoc" aria-label="Contents"><b className="t1 muted">Contents</b>{links}</nav>
        <article className="lgart">
          <h1>{d.title}</h1>
          <p className="t2 muted">Last updated <b>{kind === "terms" ? TERMS_UPDATED : LAST_UPDATED}</b> · For kumiban.com. A self-hosted server has its own policy, set by whoever runs it.</p>
          {/* phones: Contents as a closed disclosure under the title and date (prototype legal.js 2026-12-20) */}
          <details className="lgtocm"><summary>Contents <span className="muted">· {d.sections.length} sections</span></summary><nav aria-label="Contents">{links}</nav></details>
          {placeholdersIn(d, keep).length > 0 && <div className="lgph"><b>Draft for review.</b> Written from what Kumiban does (retention, providers, self-hosting). Highlighted [brackets] are facts OGP Labs fills in; dashed boxes are sections still to write. Not legal advice: have it checked before it ships.</div>}
          {d.sections.map((s, i) => <section key={s.title} id={`lg-${i}`}><h2>{i + 1}. {s.title}</h2>{s.body.map(block)}</section>)}
        </article>
      </div>
      <footer className="lgfoot"><span>© 2026 OGP Labs Pte. Ltd.</span><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href={`${repo}/security`} target="_blank" rel="noopener noreferrer">Security</a>
        {contactEmail ? <a href={`mailto:${contactEmail}`}>Contact</a> : <a href={`${repo}/issues`} target="_blank" rel="noopener noreferrer">Questions on GitHub</a>}</footer>
    </div>
  );
}
