// SPDX-License-Identifier: FSL-1.1-MIT
// Workspace short names on the server (1.3.0; rules in src/shared/ws-slug.ts). A name is taken when a workspace
// has it now or had it before (workspace_slug_aliases): old links keep reaching their workspace, never someone else's.
import { and, eq, inArray } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { workspaceMembers, workspaceSlugAliases, workspaces } from "./db/schema.ts";
import { isWsSlug, wsSlugFrom } from "../shared/ws-slug.ts";
import { UUID_RE as UUID } from "../shared/ids.ts";

type Q = Pick<DB, "select">;

// which workspace holds this short name (now, or as an earlier one), or null
export async function slugOwner(db: Q, slug: string): Promise<string | null> {
  const [w] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.slug, slug));
  if (w) return w.id;
  const [a] = await db.select({ id: workspaceSlugAliases.workspaceId }).from(workspaceSlugAliases).where(eq(workspaceSlugAliases.slug, slug));
  return a?.id ?? null;
}

// the first free short name from a base: base, base-2, base-3… (one query for the candidates, then a check per clash)
export async function freeSlug(db: Q, base: string, mine: string | null = null): Promise<string> {
  const cands = [base, ...Array.from({ length: 9 }, (_, i) => `${base}-${i + 2}`)];
  const [now, old] = await Promise.all([
    db.select({ s: workspaces.slug, id: workspaces.id }).from(workspaces).where(inArray(workspaces.slug, cands)),
    db.select({ s: workspaceSlugAliases.slug, id: workspaceSlugAliases.workspaceId }).from(workspaceSlugAliases).where(inArray(workspaceSlugAliases.slug, cands)),
  ]);
  const held = new Set([...now, ...old].filter((r) => r.id !== mine).map((r) => r.s));
  const first = cands.find((s) => !held.has(s));
  if (first) return first;
  // ten in a row taken: carry on one by one (rare)
  for (let n = 11; ; n++) { const s = `${base}-${n}`; const o = await slugOwner(db, s); if (!o || o === mine) return s; }
}

// a new workspace's short name: the one asked for when it's free and well formed, else made from the name
export async function newWorkspaceSlug(db: Q, name: string, wanted?: string | null): Promise<string> {
  if (wanted && isWsSlug(wanted) && !(await slugOwner(db, wanted))) return wanted;
  return freeSlug(db, wsSlugFrom(name));
}

// /w/<ref>/…: the workspace a short name, earlier short name or (old ?ws= links) uuid names, when this person is a
// member. Null otherwise: a name that doesn't exist and one the person can't see answer the same.
export async function resolveWorkspaceRef(db: Q, ref: string, userId: string): Promise<{ id: string; slug: string } | null> {
  const r = ref.toLowerCase();
  let id: string | null = null;
  if (UUID.test(r)) id = r;
  else if (r.length <= 64) id = await slugOwner(db, r);
  if (!id) return null;
  const [m] = await db.select({ id: workspaces.id, slug: workspaces.slug }).from(workspaces)
    .innerJoin(workspaceMembers, eq(workspaceMembers.workspaceId, workspaces.id))
    .where(and(eq(workspaces.id, id), eq(workspaceMembers.userId, userId)));
  return m ?? null;
}

// a workspace's short name, for links (falls back to the id, which the app redirects)
export async function wsSlugOf(db: Q, workspaceId: string): Promise<string> {
  const [w] = await db.select({ slug: workspaces.slug }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return w?.slug ?? workspaceId;
}
