// SPDX-License-Identifier: FSL-1.1-MIT
// Board labels (SPEC §7 Board menu › Labels and Card detail › Labels; prototype labelsModal and the card's label picker):
// create, rename, recolour and delete with a 7 s Undo. Labels belong to a board; 1–9 toggle them in this order (SPEC §8).
// Only people who can edit the board see these controls; the server checks it again (SPEC §3.1).
import { useEffect, useState } from "react";
import { undoCopy } from "./lib/undo-copy.ts";
import { LABEL_KEYS, keyName, labelKey, pickUnusedColor } from "../../shared/palette.ts";
import type { PaletteKey } from "../../shared/palette.ts";
import type { BoardData, Label } from "../integration/types.ts";
import { errMsg } from "../integration/errors.ts";
import { byPos } from "./boards.tsx";
import { useToast } from "./components/toasts.tsx";
import { Dialog } from "./components/dialogs.tsx";
import { PI, colorVar } from "./components/icons.tsx";
import type { CSSProperties } from "react";
import { createLabel, deleteLabel, restoreLabel, updateLabel } from "../integration/boards.ts";

// the label colours: eight palette keys (no free colour picker); a new label takes one no label on the board has, else
// one of the least used (src/shared/palette.ts pickUnusedColor)
export const LABEL_COLORS: readonly string[] = LABEL_KEYS;
const nextColor = (ls: Label[]) => pickUnusedColor(LABEL_COLORS, ls.map((l) => l.color));
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const MAX_LABEL = 40;

export type UpdateBoard = (fn: (d: BoardData) => BoardData) => void;

const withLabel = (d: BoardData, l: Label): BoardData => ({ ...d, labels: [...d.labels.filter((x) => x.id !== l.id), l].sort(byPos) });

// a label with this name already on the board, else a new one (prototype newLabel: no duplicate names)
export async function findOrCreateLabel(data: BoardData, update: UpdateBoard, name: string): Promise<Label> {
  const have = data.labels.find((l) => same(l.name, name));
  if (have) return have;
  const r = await createLabel<{ label: Label }>(data.board.id, { name: name.trim(), color: nextColor(data.labels) });
  update((d) => withLabel(d, r.label));
  return r.label;
}

// delete at once, Undo puts the label back on the cards it was on
export function useDeleteLabel(update: UpdateBoard, reload: () => void) {
  const toast = useToast();
  return async (l: Label) => {
    update((d) => ({ ...d, labels: d.labels.filter((x) => x.id !== l.id), cards: d.cards.map((k) => (k.labelIds.includes(l.id) ? { ...k, labelIds: k.labelIds.filter((x) => x !== l.id) } : k)) }));
    try {
      await deleteLabel(l.id);
      toast(undoCopy.labelDeleted(l.name), { label: "Undo", run: () => {
        void restoreLabel<{ label: Label; cardIds: string[] }>(l.id).then((r) => update((d) => ({
          ...withLabel(d, r.label),
          cards: d.cards.map((k) => (r.cardIds.includes(k.id) && !k.labelIds.includes(l.id) ? { ...k, labelIds: [...k.labelIds, l.id] } : k)),
        })), (e) => toast(errMsg(e, "Couldn't undo.")));
      } });
    } catch (e) { reload(); toast(errMsg(e, "Couldn't delete the label.")); }
  };
}

// Board menu › Labels: one row per label (shortcut number, colour, name, how many cards), then "New label"
export function LabelsDialog({ data, update, reload, onClose }: { data: BoardData; update: UpdateBoard; reload: () => void; onClose: () => void }) {
  const toast = useToast();
  const remove = useDeleteLabel(update, reload);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const ls = [...data.labels].sort(byPos);
  const save = async (l: Label, p: { name?: string; color?: string }) => {
    update((d) => withLabel(d, { ...l, ...p }));
    try { await updateLabel(l.id, p); } catch (e) { update((d) => withLabel(d, l)); toast(errMsg(e, "Couldn't save the label.")); }
  };
  const add = async () => {
    const n = name.trim();
    if (!n) return;
    if (ls.some((l) => same(l.name, n))) { toast(`There's already a label called “${n}”.`); return; }
    setBusy(true);
    try { await findOrCreateLabel(data, update, n); setName(""); } catch (e) { toast(errMsg(e, "Couldn't add the label.")); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Labels · ${data.board.name}`} className="sheet narrow">
      <div className="dlgb lbldlg">
        <p className="hint" style={{ margin: "0 0 6px" }}>Labels belong to this board. Colours come from one set of eight that works in light and dark. Press 1–9 over a card to toggle them in this order.</p>
        {ls.length === 0 && <p className="small muted" style={{ margin: 0 }}>No labels yet. Add the first one below.</p>}
        {ls.length > 0 && <ul className="lblrows">{ls.map((l, i) => (
          <LabelRow key={l.id} l={l} n={i < 9 ? i + 1 : null} count={data.cards.filter((k) => k.labelIds.includes(l.id)).length}
            taken={(v) => ls.some((x) => x.id !== l.id && same(x.name, v))} onSave={(p) => void save(l, p)} onDelete={() => void remove(l)} />
        ))}</ul>}
        <form className="row lbladd" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <input className="in sm grow" value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_LABEL} placeholder="New label" aria-label="New label name" data-autofocus={ls.length === 0 || undefined} />
          <button type="submit" className="btn sm" disabled={busy || !name.trim()}>Add label</button>
        </form>
      </div>
    </Dialog>
  );
}

function LabelRow({ l, n, count, taken, onSave, onDelete }: { l: Label; n: number | null; count: number; taken: (name: string) => boolean; onSave: (p: { name?: string; color?: string }) => void; onDelete: () => void }) {
  const toast = useToast();
  const [v, setV] = useState(l.name);
  const [picking, setPicking] = useState(false);
  useEffect(() => setV(l.name), [l.name]);
  const commit = () => {
    const t = v.trim();
    if (t === l.name) return;
    if (!t) { setV(l.name); toast("A label needs a name."); return; }
    if (taken(t)) { setV(l.name); toast(`There's already a label called “${t}”.`); return; }
    onSave({ name: t });
  };
  return (
    <li className="lblrow">
      <div className="row">
        <span className="lblnum" aria-hidden="true">{n ?? ""}</span>
        <span className="lswrap" onKeyDown={(e) => { if (e.key === "Escape" && picking) { e.stopPropagation(); setPicking(false); } }}>
          <button type="button" className="lsw" style={{ "--tc": colorVar(l.color) } as CSSProperties} aria-label={`Colour of ${l.name || "label"}`} aria-haspopup="true" aria-expanded={picking} onClick={() => setPicking(!picking)}><i /></button>
          {picking && (
            <span className="lspop" role="group" aria-label={`Colour of ${l.name || "label"}`}>{LABEL_COLORS.map((c) => (
              <button key={c} type="button" style={{ "--tc": colorVar(c) } as CSSProperties} aria-pressed={c === labelKey(l.color)} aria-label={keyName(c as PaletteKey)} autoFocus={c === labelKey(l.color)} onClick={() => { setPicking(false); if (c !== labelKey(l.color)) onSave({ color: c }); }} />
            ))}</span>
          )}
        </span>
        <input className="in sm grow" value={v} maxLength={MAX_LABEL} aria-label="Label name" onChange={(e) => setV(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); } if (e.key === "Escape") { e.stopPropagation(); setV(l.name); } }} />
        <span className="lblslot hide-sm" aria-hidden="true"><span className="lblprev" style={{ "--tc": colorVar(l.color) } as CSSProperties}>{l.name}</span></span>
        <span className="lblcount">{count === 1 ? "1 card" : `${count} cards`}</span>
        <button type="button" className="btn ghost icon sm danger" aria-label={`Delete label ${l.name}`} onClick={onDelete}><PI n="trash" /></button>
      </div>
    </li>
  );
}
