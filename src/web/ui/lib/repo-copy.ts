// SPDX-License-Identifier: FSL-1.1-MIT
// The linked repository picker's pure parts (src/web/ui/repo-field.tsx), kept free of React so they can be unit-tested:
// row order for what is typed, the line under each row and the inline errors (SPEC §11e item 9).
import { ago } from "./activity-text.ts";
import { normRepo } from "../../../shared/repo.ts";

export interface KnownRepo { repo: string; lastSeenAt: string; board: { id: string | null; name: string } | null; seenBy?: { name: string; at: string } | null; gh?: { private: boolean } }
// a row of GET /workspaces/:id/github/repos: a repository of the connected GitHub organisation or account
export interface GhRepoRow { repo: string; private: boolean; board: { id: string | null; name: string } | null }
// SPEC §11g item 16: what agents reported with hello first ("Repositories your agents work in"), then the
// connected organisation's repositories that aren't listed there ("From GitHub · <org>"). A hello row GitHub also lists
// takes GitHub's board when hello has none.
export function mergeRepos(hello: KnownRepo[], gh: GhRepoRow[]): KnownRepo[] {
  const mine = hello.map((h): KnownRepo => { const g = gh.find((r) => r.repo === h.repo); return g && !h.board && g.board ? { ...h, board: g.board } : h; });
  const fromGh = gh.filter((r) => !hello.some((h) => h.repo === r.repo)).map((r): KnownRepo => ({ repo: r.repo, lastSeenAt: "", board: r.board, seenBy: null, gh: { private: r.private } }));
  return [...mine, ...fromGh];
}
// "" is fine (no link); otherwise owner/name or a git address
export const repoProblem = (v: string) => (!v.trim() || normRepo(v) ? null : "Type it as owner/name, like northwind/payments.");
// typed (or picked) a repository linked to another board: the same words as the server's 409
export function takenProblem(all: KnownRepo[], v: string, boardId: string | null): string | null {
  const n = normRepo(v), r = n ? all.find((x) => x.repo === n && x.board && x.board.id !== boardId) : undefined;
  return r?.board ? `Already linked to ${r.board.name}. One repository belongs to one board.` : null;
}
// the line under a row's name: "Linked to Payments v2", "Seen from Claude Code · Marek · 14 min ago", or "Linked earlier"
export function repoSub(o: KnownRepo & { taken: boolean }): string {
  // GitHub rows (SPEC §11g item 16): "Not linked yet", or "Linked to <board>" and disabled
  if (o.gh) return o.taken && o.board ? `Linked to ${o.board.name}` : "Not linked yet";
  if (o.taken && o.board) return `Linked to ${o.board.name}`;
  if (o.seenBy) return `Seen from ${o.seenBy.name} · ${ago(o.seenBy.at)}`;
  return o.board ? "Linked earlier" : "";
}
// the picker's rows for what is typed: within each group (agents' first, then GitHub's), matches first by the start of
// owner/name, then anywhere
export function repoOptions(all: KnownRepo[], typed: string, boardId: string | null) {
  const q = typed.trim().toLowerCase();
  const rows = all.map((r) => ({ ...r, taken: !!r.board && r.board.id !== boardId }));
  if (!q) return rows;
  const rank = (l: typeof rows) => {
    const starts = l.filter((r) => r.repo.startsWith(q) || r.repo.split("/")[1]!.startsWith(q)), rest = l.filter((r) => !starts.includes(r) && r.repo.includes(q));
    return [...starts, ...rest];
  };
  return [...rank(rows.filter((r) => !r.gh)), ...rank(rows.filter((r) => r.gh))];
}
