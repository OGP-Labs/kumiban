// SPDX-License-Identifier: FSL-1.1-MIT
// The card's Links section (SPEC §5.6, prototype "Links" sec2 / .lnkc): one row per link with the kind's icon, the
// title and "kind · host", opened in a new tab; × removes it (Undo adds it back). Add → Link, or the section's Add,
// opens a box for an https link. Titles come from the URL on the server; nothing is fetched. All text is plain text.
import { useState } from "react";
import type { CardLink } from "../integration/types.ts";
import { errMsg } from "../integration/errors.ts";
import { Icon } from "./components/icons.tsx";
import { useToast } from "./components/toasts.tsx";
import { PI } from "./components/icons.tsx";
import { githubPr, linkHost, linkLabel } from "../../shared/card-links.ts";
import { GhChip } from "./components/chips.tsx";
import "./links.css";
import { addCardLink, removeCardLink } from "../integration/cards.ts";
import { usePrStatus } from "../integration/pr-status.ts";

const KIND_ICON: Record<string, string> = { github: "github", trello: "trello", figma: "figma", notion: "notion", linear: "linear", gdocs: "gdocs", slack: "slack" };
export const linkIcon = (kind: string) => KIND_ICON[kind] ?? "globe";

export function CardLinks({ cardId, ro, links, adding, setAdding, onChange }: { cardId: string; ro?: boolean; links: CardLink[]; adding: boolean; setAdding: (v: boolean) => void; onChange: (f: (ls: CardLink[]) => CardLink[]) => void }) {
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async (url: string, title?: string) => {
    const r = await addCardLink<{ link: CardLink }>(cardId, title ? { url, title } : { url });
    onChange((ls) => [...ls.filter((l) => l.id !== r.link.id), r.link]);
    return r.link;
  };
  const submit = async () => {
    const u = draft.trim();
    if (!u || busy) return;
    setBusy(true);
    try { await add(u); setDraft(""); setAdding(false); } catch (e) { toast(errMsg(e, "Couldn't add the link.")); } finally { setBusy(false); }
  };
  const remove = async (l: CardLink) => {
    try {
      await removeCardLink(cardId, l.id);
      onChange((ls) => ls.filter((x) => x.id !== l.id));
      toast("Link removed", { label: "Undo", run: () => void add(l.url, l.title).catch((e: unknown) => toast(errMsg(e, "Couldn't undo."))) });
    } catch (e) { toast(errMsg(e, "Couldn't remove the link.")); }
  };
  const prKey = links.filter((l) => githubPr(l.url)).map((l) => l.url).join(" ");
  const prs = usePrStatus("cards", prKey ? cardId : null, prKey);
  if (!links.length && !adding) return null;
  return (
    <section className="sec2" aria-labelledby="cd-links"><span className="ico"><PI n="link" /></span><div className="bd">
      <div className="hd"><h3 id="cd-links" className="grow">Links</h3>{!adding && !ro && <button type="button" className="btn sm" onClick={() => setAdding(true)}>Add</button>}</div>
      {links.length > 0 && <ul className="lnks">
        {links.map((l) => {
          const label = linkLabel(l.url), host = linkHost(l.url);
          return (
            <li key={l.id} className={`lnkc lk-${KIND_ICON[l.kind] ? l.kind : "web"}`}>
              <span className="lki" aria-hidden="true"><Icon n={linkIcon(l.kind)} size={16} /></span>
              <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" title={l.url}><b>{l.title}</b><span>{label}{label !== host ? ` · ${host}` : ""}</span></a>
              <GhChip s={prs[l.url]} />
              {!ro && <button type="button" className="btn ghost icon sm" aria-label="Remove link" onClick={() => void remove(l)}><Icon n="x" size={13} /></button>}
            </li>
          );
        })}
      </ul>}
      {adding && <form className="lnkadd" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <input className="in" autoFocus aria-label="Link URL" placeholder="Paste a link: GitHub PR, Trello card, Figma, Notion…" autoComplete="off" maxLength={2000} value={draft}
          onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setDraft(""); setAdding(false); } }} />
        <button type="submit" className="btn pri sm" disabled={busy || !draft.trim()}>Add</button>
        <button type="button" className="btn ghost sm" onClick={() => { setDraft(""); setAdding(false); }}>Cancel</button>
      </form>}
    </div></section>
  );
}
