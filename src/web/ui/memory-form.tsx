// SPDX-License-Identifier: FSL-1.1-MIT
// The memory entry form (prototype memEditModal): Add an entry, Edit an entry, and a memory
// proposal's Edit first. Title, Type, For (whole workspace or a board), Why. Plain text only.
import { useState } from "react";
import { Dialog } from "./components/dialogs.tsx";
import { Select } from "./components/inputs.tsx";
import { MEMORY_TYPES, TITLE_MAX, TYPE_HINT, TYPE_LABEL, WHY_MAX, draftBody } from "./lib/memory-view.ts";
import type { MemoryDraft, MemoryType } from "./lib/memory-view.ts";

export type MemoryBody = NonNullable<ReturnType<typeof draftBody>>;

export function MemoryForm({ title, save, initial, boards, workspaceOk, busy, err, onClose, onSave }: {
  title: string; save: string; initial: MemoryDraft; boards: { id: string; name: string }[]; workspaceOk: boolean
  busy: boolean; err: string | null; onClose: () => void; onSave: (b: MemoryBody) => void
}) {
  const [d, setD] = useState<MemoryDraft>(initial);
  const [titleErr, setTitleErr] = useState(false);
  // For: the whole workspace only for people who may write there (editMemory); the server checks either way
  const scopes = [...(workspaceOk || initial.scope === "workspace" ? [{ value: "workspace", label: "Whole workspace" }] : []), ...boards.map((b) => ({ value: b.id, label: b.name }))];
  const submit = () => {
    if (busy) return;
    const b = draftBody(d);
    // prototype memSave (Build 11): "Give it a title." under the field, and the title keeps the focus
    if (!b) { setTitleErr(true); document.querySelector<HTMLInputElement>(".memform input[name=title]")?.focus(); return; }
    onSave(b);
  };
  return (
    <Dialog open onClose={onClose} title={title} className="sheet narrow memform">
      <form className="stack dlgb" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="f">Title
          <input className="in" name="title" maxLength={TITLE_MAX} autoFocus autoComplete="off" placeholder="e.g. Ask before changing the database schema" value={d.title}
            aria-invalid={titleErr || undefined} aria-describedby={titleErr ? "memTitleErr" : undefined} onChange={(e) => { setTitleErr(false); setD({ ...d, title: e.target.value }); }} />
          {titleErr && <span className="ferr" id="memTitleErr" role="alert">Give it a title.</span>}
        </label>
        <div className="row wrap memformrow">
          <div className="f grow"><span>Type</span><Select<MemoryType> label="Type" value={d.type} options={MEMORY_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t] }))} onChange={(type) => setD({ ...d, type })} /><span className="sample" id="memTypeHint">{TYPE_HINT[d.type]}</span></div>
          <div className="f grow"><span>For</span><Select<string> label="For" value={d.scope} options={scopes} onChange={(scope) => setD({ ...d, scope })} /></div>
        </div>
        <label className="f">Why<textarea className="in" name="why" rows={3} maxLength={WHY_MAX} placeholder="One or two sentences agents can act on" value={d.why} onChange={(e) => setD({ ...d, why: e.target.value })} /></label>
        {err && <p className="ferr" role="alert">{err}</p>}
        <div className="row memformfoot"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn pri" aria-busy={busy || undefined} disabled={busy}>{save}</button></div>
      </form>
    </Dialog>
  );
}
