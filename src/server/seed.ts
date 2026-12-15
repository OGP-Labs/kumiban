// SPDX-License-Identifier: FSL-1.1-MIT
// Demo data for local development: the fictional Northwind Labs workspace from the prototype (people, boards, lists,
// labels, cards, a checklist). Run with `npm run seed` (src/server/seed-main.ts). Never for production data.
import { eq } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import type { DB } from "./db/index.ts";
import { users, workspaces, workspaceMembers, boards, boardMembers, lists, labels, cards, cardLabels, checklists, checklistItems } from "./db/schema.ts";
import { hashPassword } from "./auth/password.ts";

export const DEMO_PASSWORD = "northwind-demo-1";
export const DEMO_DOMAIN = "northwind.example.test";

type Role = "owner" | "admin" | "member" | "guest";
const PEOPLE: { key: string; name: string; initials: string; color: string; title: string; role: Role }[] = [
  { key: "marek", name: "Marek Novak", initials: "MN", color: "#1E40AF", title: "CTO", role: "owner" },
  { key: "ana", name: "Ana Ruiz", initials: "AR", color: "#0F766E", title: "Product manager", role: "admin" },
  { key: "priya", name: "Priya Shah", initials: "PS", color: "#7C3AED", title: "Designer", role: "member" },
  { key: "lena", name: "Lena Fischer", initials: "LF", color: "#B45309", title: "Payments contractor", role: "guest" },
];

const LABELS = [["Backend", "blue"], ["Frontend", "teal"], ["Security", "red"], ["UX", "violet"], ["Ops", "slate"]] as const; // palette keys (SPEC §11d item 10)

const BOARDS: { key: string; name: string; prefix: string; color: string; private?: string[]; members?: string[]; lists: [string, number?][] }[] = [
  { key: "pay", name: "Payments v2", prefix: "PAY", color: "blue", members: ["lena"], lists: [["Backlog"], ["In progress", 4], ["Review"], ["Done"]] },
  { key: "onb", name: "Onboarding revamp", prefix: "ONB", color: "teal", lists: [["Backlog"], ["In progress"], ["Done"]] },
  { key: "sec", name: "Q1 security audit", prefix: "SEC", color: "amber", private: ["marek", "ana"], lists: [["To do"], ["Doing"], ["Done"]] },
  { key: "inf", name: "Infra cost review", prefix: "INF", color: "sky", private: ["marek"], lists: [["To do"], ["Done"]] },
  { key: "mob", name: "Mobile app 3.0", prefix: "MOB", color: "violet", lists: [["Backlog"], ["In progress"], ["Done"]] },
];

type Pri = "none" | "low" | "high" | "urgent";
// [board, number, list index, title, labels, owner, due in days (or null), priority, done, description]
const CARDS: [string, number, number, string, string[], string, number | null, Pri, boolean, string][] = [
  ["pay", 151, 0, "Support partial refunds on split payments", ["Backend"], "ana", 7, "none", false, "Merchants need to refund one leg of a split payment without voiding the rest."],
  ["pay", 149, 0, "Receipt email redesign", ["UX"], "priya", null, "none", false, ""],
  ["pay", 150, 0, "Payout reconciliation job", ["Backend", "Ops"], "marek", null, "none", false, ""],
  ["pay", 142, 1, "Migrate webhook retries to queue-based worker", ["Backend"], "ana", 1, "high", false, "Move retry logic out of the request path into the job queue so failed merchant webhooks don't block checkout. Retries must be observable and replayable."],
  ["pay", 145, 1, "Checkout: saved cards list", ["Frontend"], "marek", 2, "none", false, ""],
  ["pay", 139, 1, "Rotate PSP API keys without downtime", ["Security"], "marek", -4, "urgent", false, "Rotate payment-provider keys using dual-key overlap."],
  ["pay", 137, 2, "3-D Secure challenge modal", ["Frontend", "UX"], "ana", 0, "none", false, ""],
  ["pay", 133, 2, "Idempotency keys on /charges", ["Backend"], "marek", null, "none", false, ""],
  ["pay", 128, 3, "Currency rounding per ISO 4217", ["Backend"], "ana", null, "none", true, ""],
  ["onb", 21, 1, "Self-serve workspace setup wizard", ["Frontend"], "priya", null, "none", false, ""],
  ["onb", 22, 0, "Invite teammates and their agents", ["UX"], "ana", null, "none", false, ""],
  ["sec", 8, 0, "Review agent permission scopes", ["Security"], "marek", null, "none", false, ""],
  ["inf", 3, 0, "Right-size staging database", ["Ops"], "marek", null, "none", false, ""],
  ["mob", 10, 1, "Offline mode for order list", ["Frontend"], "priya", null, "none", false, ""],
];

const CHECKLIST: { card: [string, number]; title: string; items: [string, boolean][] } = {
  card: ["pay", 142], title: "Before merge",
  items: [["Add retry job type to queue", true], ["Dead-letter page behind flag", true], ["Runbook updated", false], ["Load test", false]],
};

export const demoEmail = (key: string) => `${key}@${DEMO_DOMAIN}`;

// refuses production: the demo accounts share a published password
export function assertSeedAllowed(nodeEnv: string | undefined) {
  if (nodeEnv === "production") throw new Error("npm run seed adds demo accounts with a published password; it refuses to run with NODE_ENV=production.");
}

/** Adds the demo workspace. Returns null (and changes nothing) when the demo accounts already exist. */
export async function seedDemo(db: DB, now: Date, password = DEMO_PASSWORD): Promise<{ workspaceId: string; owner: string } | null> {
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, demoEmail("marek")));
  if (exists) return null;
  const hash = await hashPassword(password);
  const day = (n: number) => new Date(now.getTime() + n * 86400e3).toISOString().slice(0, 10);
  return db.transaction(async (tx) => {
    const ids: Record<string, string> = {};
    for (const p of PEOPLE) {
      const [u] = await tx.insert(users).values({ email: demoEmail(p.key), name: p.name, initials: p.initials, avatarColor: p.color, passwordHash: hash, emailVerifiedAt: now, createdAt: now, updatedAt: now }).returning();
      if (!u) throw new Error("user insert returned nothing");
      ids[p.key] = u.id;
    }
    const owner = ids.marek as string;
    const [ws] = await tx.insert(workspaces).values({ name: "Northwind Labs", slug: "northwind-labs", color: "#111522", createdBy: owner, createdAt: now, updatedAt: now }).returning();
    if (!ws) throw new Error("workspace insert returned nothing");
    await tx.insert(workspaceMembers).values(PEOPLE.map((p) => ({ workspaceId: ws.id, userId: ids[p.key] as string, role: p.role, title: p.title, createdAt: now })));

    const bp = generateNKeysBetween(null, null, BOARDS.length);
    const boardIds: Record<string, string> = {}, listIds: Record<string, string[]> = {}, labelIds: Record<string, Record<string, string>> = {};
    for (const [i, b] of BOARDS.entries()) {
      const seq = Math.max(0, ...CARDS.filter((c) => c[0] === b.key).map((c) => c[1]));
      const [row] = await tx.insert(boards).values({ workspaceId: ws.id, name: b.name, prefix: b.prefix, color: b.color, cardSeq: seq, visibility: b.private ? "private" : "workspace", createdBy: owner, position: bp[i] as string, createdAt: now, updatedAt: now }).returning();
      if (!row) throw new Error("board insert returned nothing");
      boardIds[b.key] = row.id;
      const members = [...(b.private ?? []), ...(b.members ?? [])];
      if (members.length) await tx.insert(boardMembers).values(members.map((m) => ({ boardId: row.id, userId: ids[m] as string })));
      const lp = generateNKeysBetween(null, null, b.lists.length);
      const ls = await tx.insert(lists).values(b.lists.map(([name, wip], j) => ({ boardId: row.id, name, wipLimit: wip ?? null, position: lp[j] as string, createdAt: now, updatedAt: now }))).returning();
      listIds[b.key] = b.lists.map(([name]) => ls.find((l) => l.name === name)?.id as string);
      const lb = generateNKeysBetween(null, null, LABELS.length);
      const lr = await tx.insert(labels).values(LABELS.map(([name, color], j) => ({ boardId: row.id, name, color, position: lb[j] as string, createdAt: now }))).returning();
      labelIds[b.key] = Object.fromEntries(lr.map((l) => [l.name, l.id]));
    }

    const cardIds: Record<string, string> = {};
    for (const b of BOARDS) for (const [li, listId] of (listIds[b.key] ?? []).entries()) {
      const inList = CARDS.filter((c) => c[0] === b.key && c[2] === li);
      const cp = generateNKeysBetween(null, null, inList.length);
      for (const [k, [, num, , title, labs, ownerKey, due, priority, done, description]] of inList.entries()) {
        const [card] = await tx.insert(cards).values({ workspaceId: ws.id, boardId: boardIds[b.key] as string, listId, number: num, title, description, ownerId: ids[ownerKey] ?? null, dueDate: due === null ? null : day(due), priority, done, position: cp[k] as string, createdBy: ownerKey === "lena" ? owner : ids[ownerKey] ?? owner, createdAt: now, updatedAt: now }).returning();
        if (!card) throw new Error("card insert returned nothing");
        cardIds[`${b.key}-${num}`] = card.id;
        if (labs.length) await tx.insert(cardLabels).values(labs.map((n) => ({ cardId: card.id, labelId: labelIds[b.key]?.[n] as string })));
      }
    }

    const cardId = cardIds[CHECKLIST.card.join("-")] as string;
    const [cl] = await tx.insert(checklists).values({ workspaceId: ws.id, cardId, title: CHECKLIST.title, position: generateNKeysBetween(null, null, 1)[0] as string, createdAt: now, updatedAt: now }).returning();
    if (!cl) throw new Error("checklist insert returned nothing");
    const ip = generateNKeysBetween(null, null, CHECKLIST.items.length);
    await tx.insert(checklistItems).values(CHECKLIST.items.map(([text, isDone], j) => ({ workspaceId: ws.id, checklistId: cl.id, text, done: isDone, position: ip[j] as string, createdAt: now, updatedAt: now })));
    return { workspaceId: ws.id, owner: demoEmail("marek") };
  });
}
