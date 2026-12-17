// SPDX-License-Identifier: FSL-1.1-MIT
// The import job (SPEC "Import from Trello"): each queued import is claimed with FOR UPDATE SKIP LOCKED, then its boards
import { uploadLimitMb } from "../billing.ts";
import { BOARD_KEYS, labelKey, paletteKey } from "../../shared/palette.ts"; // Trello colours map to the nearest palette key
// are imported one by one, each in a single transaction, so a board comes over fully or not at all. Files are fetched
// into storage before the transaction (and removed again if it fails); files that can't be fetched or are over the
// upload limit stay as links in the card description, next to the link back to the Trello card. When the job ends,
// the importer gets an "import" notification and the parsed boards (payload) are dropped.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { Deps } from "../http.ts";
import type { Tx } from "../routes/boards.ts";
import { freeBoardColor, prefixFrom } from "../routes/boards.ts";
import { activityEvents, attachments, boards, cardLabels, cardLinks, cardPeople, cards, checklistItems, checklists, comments, imports, labels, lists, notifications, storageDeletions, users, workspaces } from "../db/schema.ts";
import { importFinishedEmail } from "../email/account.ts";
import { sendQuiet } from "../email/send.ts";
import type { ImportBoardRow } from "../db/schema.ts";
import { emit } from "../live.ts";
import { cardLinkOf } from "../../shared/card-links.ts";

const posDesc = (col: typeof boards.position) => sql`${col} collate "C" desc`;
import type { TBoard, TrelloApi } from "./trello.ts";
import { trelloKeyFor } from "./trello-key.ts";
import { BLOCKED, extOf } from "../routes/cards.ts";
import { inviteDirect } from "../routes/workspaces.ts";
import { safeError } from "../observe.ts";
import { queueFiles, removeQueued } from "../storage-deletions.ts";
import { MIME_TYPE, mimeFromName } from "../storage.ts";
import { handlers } from "../handlers.ts";
import { jobEvent } from "../job-events.ts";

export type D = Pick<Deps, "db" | "env" | "storage" | "now" | "mailer"> & { trello?: TrelloApi | null };
// people: Trello member id → person here (null: not added). guests: invited as guests to the first imported board they are on.
export type ImportOptions = { boardIds: string[]; includeArchived: boolean; people: Record<string, string | null>; guests: { memberId: string; email: string }[]; inviter: string };
export interface Hooks { afterCard?: (n: number) => void }

// Connect Trello tokens live only in this process, for fetching files; after a restart files stay as links.
// They expire with the token itself (the sign-in asks Trello for one day).
const held = new Map<string, { token: string; until: number }>();
export const tokens = {
  set: (id: string, token: string, now = Date.now()) => { for (const [k, v] of held) if (v.until < now) held.delete(k); held.set(id, { token, until: now + 86400e3 }); },
  get: (id: string) => { const v = held.get(id); return v && v.until >= Date.now() ? v.token : undefined; },
  delete: (id: string) => held.delete(id),
};

const chunk = <T,>(xs: T[], n = 500) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const mdText = (s: string) => s.replace(/[[\]\\]/g, (ch) => `\\${ch}`);
const httpUrl = (u: string) => /^https?:\/\/[^\s)]+$/i.test(u);

interface Tally { lists: number; cards: number; labels: number; checklists: number; due: number; attachments: number; comments: number; links: number; customFields: number; archivedLeft: number }

// a copied file's type: the download's, unless it is missing or a generic byte stream (Trello serves e.g. .md files as
// application/octet-stream; S3-style stores say binary/octet-stream), then the attachment's own type from Trello, then the file's extension
const GENERIC = new Set(["application/octet-stream", "binary/octet-stream"]);
export function copiedType(downloaded: string | null, trello: string | null, fileName: string): string {
  const named = (m: string | null) => { const t = (m ?? "").split(";")[0]!.trim().toLowerCase(); return MIME_TYPE.test(t) && !GENERIC.has(t) ? t : null; };
  return named(downloaded) ?? named(trello) ?? mimeFromName(fileName) ?? "application/octet-stream";
}

async function importBoard(d: D, imp: typeof imports.$inferSelect, tb: TBoard, o: ImportOptions, hooks: Hooks) {
  const now = d.now(), ws = imp.workspaceId, byUser = imp.byUser;
  if (!byUser) throw new Error("the person who started the import is gone");
  const t: Tally = { lists: 0, cards: 0, labels: 0, checklists: 0, due: 0, attachments: 0, comments: 0, links: 0, customFields: 0, archivedLeft: 0 };
  const keepList = (l: TBoard["lists"][number]) => o.includeArchived || !l.closed;
  const listsIn = [...tb.lists].filter(keepList).sort((x, y) => x.pos - y.pos);
  const listIds = new Set(listsIn.map((l) => l.id));
  const cardsIn = tb.cards.filter((k) => listIds.has(k.listId) && (o.includeArchived || !k.closed));
  t.archivedLeft = tb.cards.length - cardsIn.length;
  const user = (memberId: string | null) => (memberId && o.people[memberId]) || null;

  // files first, outside the transaction: uploads within the limit come over, everything else stays a link
  const token = tokens.get(imp.id), max = (await uploadLimitMb(d, ws)) * 1048576;
  // the key the token was made with: the workspace's, else the server's (1.17.0); none, and files stay links
  const apiKey = token && d.trello ? await trelloKeyFor(d, ws) : null;
  const files = new Map<string, { key: string; size: number; mime: string }>();
  const boardKey = crypto.randomUUID();
  // each file is queued for removal a day from now before it is stored; the board's transaction takes those rows off
  // the queue, so files of an import that stops half-way (even a crash) still leave storage (src/server/storage-deletions.ts)
  const queued: string[] = [];
  for (const k of cardsIn) for (const a of k.attachments) {
    if (!a.isUpload || !token || !apiKey || !d.trello || BLOCKED.has(extOf(a.name)) || (a.bytes ?? 0) > max) continue;
    const got = await d.trello.download(apiKey, token, a.url, max).catch(() => null);
    if (!got || !got.bytes.byteLength) continue;
    const key = `${ws}/import-${boardKey}/${crypto.randomUUID()}`;
    queued.push(...await queueFiles(d.db, [key], now, { at: new Date(now.getTime() + 86400e3) }));
    const mime = copiedType(got.mime, a.mime, a.name);
    await d.storage.put(key, got.bytes, mime);
    files.set(a.id, { key, size: got.bytes.byteLength, mime });
  }

  try {
    const board = await d.db.transaction(async (tx: Tx) => {
      const [last] = await tx.select({ p: boards.position }).from(boards).where(eq(boards.workspaceId, ws)).orderBy(posDesc(boards.position)).limit(1);
      const [b] = await tx.insert(boards).values({ workspaceId: ws, name: tb.name, prefix: prefixFrom(tb.name), color: paletteKey(tb.color, BOARD_KEYS) ?? await freeBoardColor(tx, ws), visibility: "workspace", createdBy: byUser, position: generateKeyBetween(last?.p ?? null, null), trelloId: tb.id, cardSeq: cardsIn.length, createdAt: now, updatedAt: now }).returning();
      if (!b) throw new Error("board insert returned nothing");
      // labels and lists, in Trello's order
      const labelMap = new Map<string, string>();
      if (tb.labels.length) {
        const lp = generateNKeysBetween(null, null, tb.labels.length);
        const rows = await tx.insert(labels).values(tb.labels.map((l, i) => ({ boardId: b.id, name: l.name, color: labelKey(l.color), position: lp[i] as string, createdAt: now }))).returning({ id: labels.id });
        tb.labels.forEach((l, i) => labelMap.set(l.id, rows[i]!.id));
        t.labels = rows.length;
      }
      const listMap = new Map<string, string>();
      if (listsIn.length) {
        const lp = generateNKeysBetween(null, null, listsIn.length);
        const rows = await tx.insert(lists).values(listsIn.map((l, i) => ({ boardId: b.id, name: l.name, position: lp[i] as string, archivedAt: l.closed ? now : null, createdAt: now, updatedAt: now }))).returning({ id: lists.id });
        listsIn.forEach((l, i) => listMap.set(l.id, rows[i]!.id));
        t.lists = rows.length;
      }
      // cards: order within each list kept; numbers 1…n in board order
      const ordered = listsIn.flatMap((l) => cardsIn.filter((k) => k.listId === l.id).sort((x, y) => x.pos - y.pos));
      const cardMap = new Map<string, string>();
      let n = 0;
      for (const l of listsIn) {
        const ks = ordered.filter((k) => k.listId === l.id);
        if (!ks.length) continue;
        const ps = generateNKeysBetween(null, null, ks.length);
        const values = ks.map((k, i) => {
          const links = k.attachments.filter((a) => !files.has(a.id) && httpUrl(a.url));
          t.links += links.length;
          if (k.custom.length) t.customFields++;
          if (k.due) t.due++;
          const extra = [
            k.custom.length ? `**Custom fields from Trello**\n${k.custom.map((f) => `- ${f.name}: ${f.value}`).join("\n")}` : "",
            links.length ? `**Files kept as links**\n${links.map((a) => `- [${mdText(a.name)}](${a.url})`).join("\n")}` : "",
          ].filter(Boolean).join("\n\n");
          return { workspaceId: ws, boardId: b.id, listId: listMap.get(l.id)!, number: ++n, title: k.name, description: [k.desc.trim(), extra].filter(Boolean).join("\n\n---\n\n"),
            ownerId: k.memberIds.map(user).find(Boolean) ?? null, dueDate: k.due, done: k.dueComplete, position: ps[i] as string, archivedAt: k.closed ? now : null, createdBy: byUser, createdAt: now, updatedAt: now };
        });
        for (const part of chunk(values)) {
          const rows = await tx.insert(cards).values(part).returning({ id: cards.id, number: cards.number });
          for (const r of rows) { cardMap.set(ordered[r.number - 1]!.id, r.id); hooks.afterCard?.(r.number); }
        }
      }
      t.cards = cardMap.size;
      // the original Trello card as a card link (SPEC §5.6), added by the importer
      const tl = ordered.flatMap((k) => { const l = httpUrl(k.url) ? cardLinkOf(k.url, "Original Trello card") : null; return l ? [{ workspaceId: ws, cardId: cardMap.get(k.id)!, ...l, addedByType: "user" as const, addedById: byUser, createdAt: now }] : []; });
      for (const part of chunk(tl)) await tx.insert(cardLinks).values(part);
      // Trello members: the first matched one owns the card, the others are people on it (1.2.1)
      const cp = ordered.flatMap((k) => [...new Set(k.memberIds.map(user).filter((u): u is string => !!u))].slice(1).map((userId) => ({ cardId: cardMap.get(k.id)!, userId, workspaceId: ws, createdAt: now, createdBy: null })));
      for (const part of chunk(cp)) await tx.insert(cardPeople).values(part).onConflictDoNothing();
      const cl = ordered.flatMap((k) => k.labelIds.filter((x) => labelMap.has(x)).map((x) => ({ cardId: cardMap.get(k.id)!, labelId: labelMap.get(x)! })));
      for (const part of chunk(cl)) await tx.insert(cardLabels).values(part).onConflictDoNothing();
      // checklists and their items
      const lists2 = tb.checklists.filter((c) => cardMap.has(c.cardId)).sort((x, y) => x.pos - y.pos);
      for (const k of ordered) {
        const mine = lists2.filter((c) => c.cardId === k.id);
        if (!mine.length) continue;
        const ps = generateNKeysBetween(null, null, mine.length);
        const rows = await tx.insert(checklists).values(mine.map((c, i) => ({ workspaceId: ws, cardId: cardMap.get(k.id)!, title: c.name, position: ps[i] as string, createdAt: now, updatedAt: now }))).returning({ id: checklists.id });
        const items = mine.flatMap((c, i) => { const its = [...c.items].sort((x, y) => x.pos - y.pos), ip = generateNKeysBetween(null, null, its.length); return its.map((it, j) => ({ workspaceId: ws, checklistId: rows[i]!.id, text: it.name, done: it.done, position: ip[j] as string, createdAt: now, updatedAt: now })); });
        for (const part of chunk(items)) await tx.insert(checklistItems).values(part);
        t.checklists += rows.length;
      }
      // comments: the matched person, or the Trello name; the original date
      const cms = tb.comments.filter((c) => cardMap.has(c.cardId)).map((c) => {
        const uid = user(c.memberId);
        return { workspaceId: ws, cardId: cardMap.get(c.cardId)!, authorType: uid ? "user" as const : "system" as const, authorId: uid, authorName: uid ? null : c.name, source: "trello" as const, body: c.text, createdAt: new Date(c.date) };
      });
      for (const part of chunk(cms)) await tx.insert(comments).values(part);
      t.comments = cms.length;
      const fs = ordered.flatMap((k) => k.attachments.flatMap((a) => { const f = files.get(a.id); return f ? [{ workspaceId: ws, boardId: b.id, cardId: cardMap.get(k.id)!, purpose: "card" as const, uploaderType: "user" as const, uploaderId: byUser, fileName: a.name, mime: f.mime, size: f.size, storageKey: f.key, status: "ready" as const, createdAt: now }] : []; }));
      for (const part of chunk(fs)) await tx.insert(attachments).values(part);
      t.attachments = fs.length;
      for (const part of chunk(queued)) await tx.delete(storageDeletions).where(inArray(storageDeletions.id, part));
      await tx.insert(activityEvents).values({ workspaceId: ws, boardId: b.id, actorType: "user", actorId: byUser, type: "board_imported", payload: { from: "trello", name: b.name, cards: t.cards }, createdAt: now });
      await emit(tx, { type: "boards", ws });
      return b;
    });
    return { board, t };
  } catch (e) {
    // the board didn't come over: its files go now (or later, by the job, if the store fails)
    await d.db.update(storageDeletions).set({ nextAt: d.now() }).where(inArray(storageDeletions.id, queued));
    await removeQueued(d.db, d.storage, d.now(), queued).catch(() => {});
    throw e;
  }
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

// run one claimed import to the end
async function runOne(d: D, imp: typeof imports.$inferSelect, hooks: Hooks) {
  const o = imp.options as unknown as ImportOptions;
  const payload = (imp.payload ?? []) as TBoard[];
  const rows: ImportBoardRow[] = imp.boards.map((r) => ({ ...r }));
  const save = (x: Partial<typeof imports.$inferInsert>) => d.db.update(imports).set({ boards: rows, ...x }).where(eq(imports.id, imp.id));
  const total: Tally = { lists: 0, cards: 0, labels: 0, checklists: 0, due: 0, attachments: 0, comments: 0, links: 0, customFields: 0, archivedLeft: 0 };
  for (const [k, v] of Object.entries(imp.counts)) if (k in total) total[k as keyof Tally] = v;
  let failed: string | null = null, powerUps = false;
  const invited = new Set<string>();
  for (const row of rows) {
    if (row.status === "done") continue;
    const tb = payload.find((b) => b.id === row.trelloId);
    if (!tb) { row.status = "failed"; failed = "The board's data is gone; pick it again."; break; }
    powerUps ||= tb.powerUpData;
    row.status = "working"; await save({});
    try {
      const { board, t } = await importBoard(d, imp, tb, o, hooks);
      for (const g of (o.guests ?? []).filter((g) => !invited.has(g.memberId) && tb.members.some((m) => m.id === g.memberId))) {
        invited.add(g.memberId);
        if (imp.byUser) await inviteDirect(d, { workspaceId: imp.workspaceId, email: g.email, role: "guest", boardId: board.id, invitedBy: imp.byUser, inviterName: o.inviter }).catch(() => false);
      }
      row.status = "done"; row.boardId = board.id; row.counts = { lists: t.lists, cards: t.cards, comments: t.comments };
      for (const k of Object.keys(total) as (keyof Tally)[]) total[k] += t[k];
      await save({ counts: { ...total, boards: rows.filter((r) => r.status === "done").length } });
    } catch (e) {
      console.error(JSON.stringify({ level: "error", msg: "import board failed", importId: imp.id, error: safeError(e) }));
      row.status = "failed"; failed = "The import stopped.";
      break;
    }
  }
  const names = [...new Set(payload.filter((b) => o.boardIds.includes(b.id)).flatMap((b) => b.members).filter((m) => !o.people[m.id]).map((m) => m.name))];
  const skipped = [
    total.links ? `${plural(total.links, "file")} kept as links on the card` : "",
    total.customFields ? `Custom fields added to ${plural(total.customFields, "card description")}` : "",
    powerUps ? "Power-Up data not imported" : "",
    total.archivedLeft ? `${plural(total.archivedLeft, "archived card")} left out` : "",
    names.length ? `${names.join(", ")} not added; their name stays on their comments` : "",
  ].filter(Boolean);
  const now = d.now(), done = !failed;
  await d.db.transaction(async (tx) => {
    await tx.update(imports).set({ boards: rows, status: done ? "done" : "failed", error: failed, skipped, counts: { ...total, boards: rows.filter((r) => r.status === "done").length }, finishedAt: now, ...(done ? { payload: null } : {}) }).where(eq(imports.id, imp.id));
    if (imp.byUser) {
      const n = rows.filter((r) => r.status === "done").length;
      const [note] = await tx.insert(notifications).values({ workspaceId: imp.workspaceId, userId: imp.byUser, type: "import", actorType: "system", actorId: null, text: done ? `Your Trello import is done: ${plural(n, "board")} and ${plural(total.cards, "card")} are ready.` : `Import from Trello stopped after ${plural(n, "board")}`, createdAt: now, emailAt: now, slackAt: now }).returning({ id: notifications.id });
      if (note) await jobEvent(tx, "notification.created", { id: note.id, ws: imp.workspaceId });
      await emit(tx, { type: "notify", ws: imp.workspaceId, users: [imp.byUser] });
    }
  });
  if (done) tokens.delete(imp.id);
  // import-finished: only when the dialog was closed (it stopped polling), also when it stopped
  const [w] = imp.byUser ? await d.db.select({ watched: imports.watchedAt }).from(imports).where(eq(imports.id, imp.id)) : [];
  if (imp.byUser && !(w?.watched && now.getTime() - w.watched.getTime() < WATCH_MS)) {
    const [u] = await d.db.select({ email: users.email }).from(users).where(eq(users.id, imp.byUser));
    const [ws] = await d.db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, imp.workspaceId));
    if (u) await sendQuiet(d.mailer, importFinishedEmail(d.env.appUrl, u.email, { ok: done, boards: rows.filter((r) => r.status === "done").map((r) => r.name), total: rows.length, counts: { ...total, invites: invited.size }, skipped, workspace: ws?.name ?? "", notImported: rows.filter((r) => r.status !== "done").map((r) => r.name), importId: imp.id, firstBoard: ((r) => (r?.boardId ? { id: r.boardId, name: r.name, cards: r.counts?.cards ?? 0 } : null))(rows.find((r) => r.status === "done")) }));
  }
}
export const WATCH_MS = 20e3; // the dialog polls every few seconds

// claim and run every queued import; imports left "running" by a process that died are marked stopped
export async function runImports(d: D, hooks: Hooks = {}) {
  const stale = new Date(d.now().getTime() - 60 * 60e3);
  await d.db.update(imports).set({ status: "failed", error: "The import stopped.", finishedAt: d.now() }).where(and(eq(imports.status, "running"), sql`${imports.startedAt} < ${stale}`));
  await d.db.delete(imports).where(and(eq(imports.status, "draft"), sql`${imports.createdAt} < ${new Date(d.now().getTime() - 86400e3)}`)); // drafts nobody started
  let n = 0;
  for (;;) {
    const imp = await d.db.transaction(async (tx) => {
      const [r] = await tx.select().from(imports).where(eq(imports.status, "queued")).orderBy(asc(imports.createdAt)).limit(1).for("update", { skipLocked: true });
      if (!r) return null;
      const [u] = await tx.update(imports).set({ status: "running", startedAt: d.now() }).where(eq(imports.id, r.id)).returning();
      return u ?? null;
    });
    if (!imp) return n;
    await runOne(d, imp, hooks);
    n++;
  }
}

// on a timer (the inline and worker drivers): a sweep every 5 s through the handler (src/server/handlers.ts); starting
// an import also kicks it (the worker hears the kick through Postgres NOTIFY, src/server/job-events.ts)
export function startImports(d: D, everyMs = 5e3) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await handlers.imports(d, d.now()); } catch (e) { console.error(JSON.stringify({ level: "error", msg: "import sweep failed", error: safeError(e) })); } finally { busy = false; }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return { stop: () => clearInterval(t), kick: () => void tick() };
}
