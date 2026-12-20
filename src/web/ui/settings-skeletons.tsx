// SPDX-License-Identifier: FSL-1.1-MIT
// Settings loading shapes (prototype loading.js skRows / skTable, design update 2026-12-20, SPEC §11m item 9): each tab
// waits in its own shape. Forms (Account, Workspace, Notifications) keep loading.tsx's "settings" skeleton; a table for
// Members and the Audit log; rows for Webhooks and Recent exports. An empty state shows only once the data says so.
import type { CSSProperties } from "react";
import { useDelayedLoading } from "./loading.tsx";

const S = ({ w, st }: { w: string; st?: CSSProperties }) => <span className="sk skline" style={{ width: w, ...st }} aria-hidden="true" />;
const C = ({ n }: { n: number }) => <span className="sk skcirc" style={{ width: n, height: n, flex: "none" }} aria-hidden="true" />;
const two: CSSProperties = { flex: 1, display: "flex", flexDirection: "column", gap: 6 };
const line = (i: number): CSSProperties => ({ padding: "var(--s-md) var(--s-lg)", borderTop: i ? "1px solid var(--line)" : "0" });
const W1 = ["52%", "40%", "61%", "35%", "48%", "44%"], W2 = ["28%", "22%", "31%", "19%", "26%", "24%"];

// prototype skRows(n, ic): icon or avatar, two bars, a short bar at the end
const RowsBody = ({ n, ic }: { n: number; ic: number }) => <>{Array.from({ length: n }, (_, i) => <div key={i} className="skrow" style={line(i)}><C n={ic} /><div style={two}><S w={W1[i % 6]!} /><S w={W2[i % 6]!} /></div><S w="60px" /></div>)}</>;
// prototype skTable(n): a header row, then avatar, name and role, a role pill, an action
const TableBody = ({ n }: { n: number }) => <>
  <div className="skrow" style={{ padding: "var(--s-sm) var(--s-lg)" }}><S w="80px" /><span style={{ flex: 1 }} /><S w="50px" /><S w="70px" /></div>
  {Array.from({ length: n }, (_, i) => <div key={i} className="skrow" style={line(1)}><C n={28} /><div style={two}><S w={["30%", "24%", "36%", "28%", "22%"][i % 5]!} /><S w={["40%", "34%", "44%", "30%", "38%"][i % 5]!} /></div>
    <span className="sk" style={{ width: 64, height: 26, borderRadius: 8 }} aria-hidden="true" /><S w="22px" /></div>)}</>;

// boxed: draws its own box (skbox); unboxed sits inside a box the tab already draws (the Audit log's)
export function SettingsSkeleton({ shape, what, n, boxed = true }: { shape: "rows" | "table"; what: string; n?: number; boxed?: boolean }) {
  const phase = useDelayedLoading(true);
  const body = shape === "table" ? <TableBody n={n ?? 5} /> : <RowsBody n={n ?? 3} ic={32} />;
  return (
    <div className="skreg" aria-busy="true" data-sk={shape}>
      <span className="sr" role="status">Loading {what}…</span>
      {phase !== "wait" && (boxed ? <div className="skbox" style={{ padding: 0 }}>{body}</div> : body)}
      {phase === "slow" && <p className="skslow" role="status">Still loading… This is taking longer than usual.</p>}
    </div>
  );
}
