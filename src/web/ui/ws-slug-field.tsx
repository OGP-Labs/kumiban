// SPDX-License-Identifier: FSL-1.1-MIT
// The workspace "Short name" field (1.3.0): /w/ before the input, a live check as you type ("acme is taken, try
// acme-2"), and a preview of the links. Used in Settings › Workspace and when a workspace is made (onboarding).
import { useEffect, useState } from "react";

import { Icon } from "./components/icons.tsx";
import { wsSlugProblem } from "../../shared/ws-slug.ts";
import { checkWorkspaceSlug } from "../integration/workspace.ts";

export interface SlugCheck { slug: string; ok: boolean; reason?: "taken" | "invalid"; message?: string; suggestion?: string }

// the server's answer for a short name, a moment after typing stops; null while it's being asked
export function useSlugCheck(slug: string, forId?: string, skip = false) {
  const [res, setRes] = useState<SlugCheck | null>(null);
  useEffect(() => {
    setRes(null);
    if (skip) return;
    if (!slug) { setRes({ slug, ok: false, reason: "invalid", message: "Pick a short name." }); return; } // prototype slugState('')
    const local = wsSlugProblem(slug);
    if (local) { setRes({ slug, ok: false, reason: "invalid", message: local }); return; }
    let live = true;
    const t = setTimeout(() => {
      checkWorkspaceSlug<SlugCheck>(encodeURIComponent(slug), forId ? `&for=${encodeURIComponent(forId)}` : "").then((r) => { if (live) setRes(r); }, () => { /* the save answers */ });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [slug, forId, skip]);
  return res;
}

// a short name typed in: lowercase, spaces and underscores as dashes
export const cleanSlug = (v: string) => v.toLowerCase().replace(/[\s_]+/g, "-");

export function SlugField({ id, value, onChange, check, disabled, err, note }: { id: string; value: string; onChange: (v: string) => void; check: SlugCheck | null; disabled?: boolean; err?: string; note?: string }) {
  const bad = err ?? (check && !check.ok ? (check.reason === "taken" ? `${check.slug} is taken` : check.message) : undefined);
  return (
    <div className="f">
      <label htmlFor={id}>Short name</label>
      <div className="slugin">
        <span className="slugpre mono" aria-hidden="true">{location.host}/w/</span>
        <input id={id} className="in mono" value={value} maxLength={32} spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={disabled}
          aria-invalid={bad ? true : undefined} aria-describedby={`${id}-st ${id}-pv`} onChange={(e) => onChange(cleanSlug(e.target.value))} />
      </div>
      <span id={`${id}-st`} aria-live="polite">
        {bad && <span className="ferr"><Icon n="alert" size={14} />{bad}{check?.suggestion && <>, try <button type="button" className="lnk2 mono" onClick={() => onChange(check.suggestion as string)}>{check.suggestion}</button></>}</span>}
      </span>
      {/* the preview shows when the name is fine; the host is the app's own (APP_URL), never a fixed domain */}
      <span id={`${id}-pv`} className="hint">{!bad && <>Links look like <span className="mono">{location.host}/w/{value || "…"}/decisions/D-16</span></>}</span>
      {/* prototype slugField opt.note: a line under the field (Settings › Workspace) */}
      {note && <span className="t1 muted" style={{ display: "block" }}>{note}</span>}
    </div>
  );
}

// the line under a new workspace's name (prototype slugLine): "Address: <host>/w/<short> · Change", or, before a name is
// typed, "The address follows the name."
export function SlugLine({ slug, onChange }: { slug: string; onChange: () => void }) {
  return (
    <span className="t1 muted slugline">
      {slug ? <>Address: <span className="mono">{location.host}/w/{slug}</span> · <button type="button" className="lnk2" onClick={onChange}>Change</button></> : <span className="muted">The address follows the name.</span>}
    </span>
  );
}
