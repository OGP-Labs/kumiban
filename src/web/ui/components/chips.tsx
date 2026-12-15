// SPDX-License-Identifier: FSL-1.1-MIT
// Pull request status (1.3.2; SPEC "GitHub — A8", prototype ghChip / .dpr): the state pill (Open, Draft,
// Merged, Closed) with checks, read from GET /api/cards/:id/pr-status or /api/decisions/:id/pr-status. Without GitHub,
// or for a repository the workspace's GitHub App doesn't cover, there is no status and nothing is shown.
import type { PrStatus } from "../../integration/pr-status.ts";
import { Icon } from "./icons.tsx";
import { githubPr } from "../../../shared/card-links.ts";
import "../links.css";


const STATE: Record<PrStatus["state"], string> = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };
const CHECKS: Record<NonNullable<PrStatus["checks"]>, string> = { passing: "✓ checks", failing: "✕ checks", pending: "● checks" };
export const prLabel = (s: PrStatus) => `${STATE[s.state]}${s.checks ? `, checks ${s.checks}` : ""}`;

export function GhChip({ s }: { s: PrStatus | null | undefined }) {
  if (!s) return null;
  return <span className={`ghchip gh-${s.state}`} title={`GitHub · ${s.repo}#${s.number}`} aria-label={`Pull request ${prLabel(s)}`}>
    {STATE[s.state]}{s.checks && <span className={`ghck ck-${s.checks}`}>{CHECKS[s.checks]}</span>}
  </span>;
}

// the decision header's chip: repo#number · title · status
export function DecisionPr({ url, s }: { url: string; s: PrStatus | null | undefined }) {
  const p = githubPr(url);
  if (!p) return null;
  return <a className="dpr" href={url} target="_blank" rel="noopener noreferrer nofollow">
    <Icon n="github" size={15} /><b>{p.repo}#{p.number}</b>{s?.title && <span className="ell">{s.title}</span>}<GhChip s={s} />
  </a>;
}
