// SPDX-License-Identifier: FSL-1.1-MIT
// External links on cards (SPEC §5.6): add, remove and list a card's links, for the card detail routes and the
// agent tools. Callers authorise the card (cardFor / cardRef) first; every query here is scoped by workspace_id.
import { and, asc, eq, inArray } from "drizzle-orm";
import type { DB } from "./db/index.ts";
import { cardLinks } from "./db/schema.ts";
import { CARD_LINKS_MAX } from "../shared/card-links.ts";
import type { LinkKind } from "../shared/card-links.ts";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Row = typeof cardLinks.$inferSelect;
export const linkOut = (l: Row) => ({ id: l.id, url: l.url, title: l.title, kind: l.kind, addedByType: l.addedByType, addedById: l.addedById, createdAt: l.createdAt });

// links list in the order they were added (created_at, id): rows added together, or in the same millisecond, get
// created_at one millisecond apart after the card's newest link, so the order never falls back to the random id
const stamps = (rows: { createdAt: Date }[], now: Date) => {
  const base = Math.max(now.getTime(), ...rows.map((r) => r.createdAt.getTime() + 1));
  return (i: number) => new Date(base + i);
};

export async function linksOf(db: DB | Tx, workspaceId: string, cardIds: string[]) {
  if (!cardIds.length) return [];
  return db.select().from(cardLinks).where(and(eq(cardLinks.workspaceId, workspaceId), inArray(cardLinks.cardId, cardIds))).orderBy(asc(cardLinks.createdAt), asc(cardLinks.id));
}

// adds the links the card doesn't have yet (same URL = already linked); returns the new rows. Over CARD_LINKS_MAX in
// all is refused by the caller's check (tooMany) before anything is written.
export async function addLinks(tx: Tx, o: { workspaceId: string; cardId: string; actor: { type: "user" | "agent" | "system"; id: string | null }; links: { url: string; title: string; kind: LinkKind }[]; now: Date }) {
  const rows = await linksOf(tx, o.workspaceId, [o.cardId]);
  const have = new Set(rows.map((l) => l.url));
  const fresh: typeof o.links = [];
  for (const l of o.links) if (!have.has(l.url)) { have.add(l.url); fresh.push(l); }
  if (!fresh.length) return [];
  const at = stamps(rows, o.now);
  return tx.insert(cardLinks).values(fresh.map((l, i) => ({ workspaceId: o.workspaceId, cardId: o.cardId, url: l.url, title: l.title, kind: l.kind, addedByType: o.actor.type, addedById: o.actor.id, createdAt: at(i) }))).returning();
}

// how many links the card would have after adding these (distinct new URLs), to refuse more than CARD_LINKS_MAX
export async function tooMany(db: DB | Tx, workspaceId: string, cardId: string, urls: string[], removing: string[] = []) {
  const have = (await linksOf(db, workspaceId, [cardId])).filter((l) => !removing.includes(l.id) && !removing.includes(l.url));
  const urlsNow = new Set(have.map((l) => l.url));
  const after = urlsNow.size + new Set(urls.filter((u) => !urlsNow.has(u))).size;
  return after > CARD_LINKS_MAX;
}

// removes links by id or by exact URL; returns the removed rows
export async function removeLinks(tx: Tx, o: { workspaceId: string; cardId: string; ids: string[]; urls: string[] }) {
  const rows = (await linksOf(tx, o.workspaceId, [o.cardId])).filter((l) => o.ids.includes(l.id) || o.urls.includes(l.url));
  if (!rows.length) return [];
  return tx.delete(cardLinks).where(and(eq(cardLinks.workspaceId, o.workspaceId), eq(cardLinks.cardId, o.cardId), inArray(cardLinks.id, rows.map((r) => r.id)))).returning();
}

// Copy card / Copy list: the source cards' links onto their copies (the copier becomes added_by)
export async function copyLinks(tx: Tx, o: { workspaceId: string; pairs: { from: string; to: string }[]; actor: { type: "user" | "agent"; id: string }; now: Date }) {
  const src = await linksOf(tx, o.workspaceId, o.pairs.map((p) => p.from));
  const rows = o.pairs.flatMap((p) => src.filter((l) => l.cardId === p.from).map((l, i) => ({ workspaceId: o.workspaceId, cardId: p.to, url: l.url, title: l.title, kind: l.kind, addedByType: o.actor.type, addedById: o.actor.id, createdAt: new Date(o.now.getTime() + i) })));
  if (rows.length) await tx.insert(cardLinks).values(rows);
}
