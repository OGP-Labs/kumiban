// SPDX-License-Identifier: FSL-1.1-MIT
// Settings › Workspace › Data and privacy (prototype layer p10): one box with Minimal notifications for everyone
// (item 27), Export (what's in it; a link by email that works 7 days), "How long we keep things" (item 28, collapsed),
// "Who handles your data", and a pointer to the Danger zone. Members see it read-only; the server checks every change.
import { useCallback, useEffect, useState } from "react";
import type { WorkspaceRef } from "../integration/types.ts";
import { ApiErr } from "../integration/errors.ts";
import { useSession } from "../integration/session.ts";
import { useToast } from "./components/toasts.tsx";
import { chatGoneLine, retentionRows } from "./lib/legal.ts";
import "./legal.css";
import { LoadError } from "./loading.tsx";
import { SettingsSkeleton } from "./settings-skeletons.tsx";
import { isStaff } from "../../shared/access.ts";
import { loadExports, requestExport } from "../integration/settings.ts";
import { updateWorkspace } from "../integration/workspace.ts";
import { exportDownloadUrl } from "../integration/urls.ts";
import { shortDate } from "../../shared/dates.ts";

interface ExportRow { id: string; status: "queued" | "running" | "done" | "failed"; size: number | null; createdAt: string; available: boolean; expiresAt: string | null }
const mb = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

export function DataPrivacy({ ws, onChanged }: { ws: WorkspaceRef; onChanged: () => Promise<unknown> }) {
  const toast = useToast();
  const { config, me } = useSession();
  const staff = isStaff(ws.role);
  const [minimal, setMinimal] = useState(!!ws.minimalEmail);
  useEffect(() => setMinimal(!!ws.minimalEmail), [ws.minimalEmail]);
  const [rows, setRows] = useState<ExportRow[] | null>(null); // null: loading
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false); // the export list didn't load: say so rather than show none
  const load = useCallback(() => staff ? loadExports<{ exports: ExportRow[] }>(ws.id).then((r) => { setRows(r.exports); setFailed(false); }, () => setFailed(true)) : Promise.resolve(), [ws.id, staff]);
  useEffect(() => { void load(); }, [load]);

  const setMin = async (on: boolean) => {
    setMinimal(on);
    try { await updateWorkspace(ws.id, { minimalEmail: on }); await onChanged(); toast(on ? "Minimal notifications are on for everyone" : "Notifications carry full content again"); }
    catch (e) { setMinimal(!on); toast(e instanceof ApiErr ? e.message : "Couldn't save. Try again."); }
  };
  const exportNow = async () => {
    setBusy(true);
    try { await requestExport(ws.id); toast(`Export of ${ws.name} is being prepared. You'll get an email with the download link.`); await load(); }
    catch (e) { toast(e instanceof ApiErr ? e.message : "Couldn't start the export."); }
    finally { setBusy(false); }
  };
  // prototype Recent exports (design update 2026-12-20): date · who · size; Download until <date>; expired rows muted.
  // The server lists the last five of your own exports, so "who" is you.
  const exRow = (x: ExportRow) => {
    const exp = x.status === "done" && !x.available;
    return <li key={x.id} className={`exrow${exp ? " exp" : ""}`}><span className="grow"><b className="t2">{shortDate(x.createdAt)}</b><span className="t1 muted"> · {me?.user.name ?? "You"}{x.size != null ? ` · ${mb(x.size)}` : ""}</span></span>
      {x.available ? <><a className="btn sm" href={exportDownloadUrl(x.id)}>Download</a>{x.expiresAt && <span className="t1 muted">until {shortDate(x.expiresAt)}</span>}</>
        : <span className="t1 muted">{exp ? "Expired" : x.status === "failed" ? "Didn’t finish" : "Preparing…"}</span>}</li>;
  };

  return (
    <section className="box" aria-labelledby="w-data" id="data" style={{ gap: "var(--s-xl)" }}><h3 className="bt" id="w-data">Data and privacy</h3>
      <div className="dprow">
        <input type="checkbox" id="minWs" checked={minimal} disabled={!staff} onChange={(e) => void setMin(e.target.checked)} />
        <label htmlFor="minWs" className="stack" style={{ gap: "var(--s-2xs)" }}>
          <b className="t2">Minimal notifications for everyone</b>
          <span className="t2 muted">Notification emails and Slack messages say who did what and link to Kumiban, with no card names, comments, decisions or chat. For example: “Claude Code · Lena asked you a decision on PAY-12”. Account and billing emails don’t change. Off by default.</span>
          {!staff && <span className="t1 muted">Only the owner and admins can change this. You can turn it on just for you in Settings › Notifications.</span>}
        </label>
      </div>
      <div className="stack" style={{ gap: "var(--s-xs)" }}>
        <b className="t2">Export</b>
        <span className="t2 muted">One JSON file with everything you can see: boards, cards, comments, decisions, activity and your chats with agents. We email you a link that works for 7 days.</span>
        <div><button type="button" className="btn sm" disabled={!staff || busy} onClick={() => void exportNow()}>Export workspace</button></div>
        {failed && <LoadError kind="rows" onRetry={() => void load()} />}
        {staff && rows === null && !failed && <SettingsSkeleton shape="rows" what="recent exports" />}
        {!!rows?.length && <div className="stack" style={{ gap: "var(--s-2xs)" }}><b className="t1 muted" id="w-exports">Recent exports</b><ul className="exlist" aria-labelledby="w-exports">{rows.map(exRow)}</ul></div>}
      </div>
      <details className="stack">
        <summary className="t2" style={{ cursor: "pointer" }}><b>How long we keep things</b></summary>
        <div style={{ marginTop: "var(--s-sm)" }}>
          <table className="dptbl"><thead><tr><th>What</th><th>How long</th><th>Why</th></tr></thead>
            <tbody>{retentionRows(config).map(([a, b, c]) => <tr key={a}><td>{a}</td><td className="nowrap">{b}</td><td className="muted">{c}</td></tr>)}</tbody></table>
          <p className="t1 muted" style={{ margin: "var(--s-sm) 0 0" }}>When older chat or activity is gone, Kumiban says so where it was: “{chatGoneLine(config.chatKeepDays)}”</p>
        </div>
      </details>
      <div className="stack" style={{ gap: "var(--s-xs)" }}>
        <b className="t2">Who handles your data</b>
        <span className="t2 muted">Your content is used only to run Kumiban. It’s never used to train AI models or sold. A few providers host and deliver it for us (hosting, email, file storage, Slack if you connect it). <a href="/privacy#lg-4" target="_blank" rel="noopener">See the list in the privacy policy</a>.</span>
      </div>
      <span className="t1 muted">{ws.role === "owner" ? "Deleting the workspace is in the Danger zone below." : "Only the owner can delete the workspace, in the Danger zone."}</span>
    </section>
  );
}
