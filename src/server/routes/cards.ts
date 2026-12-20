// SPDX-License-Identifier: FSL-1.1-MIT
// The card detail (SPEC §7 Card detail, milestone 3): checklists and items, comments, attachments (§6c), card activity.
// Every route finds the card (or the row's card) through cardFor, which authorises with canSee and 404s outsiders.
// Deletes are soft (deleted_at) so Undo restores the row; purge.ts drops them after 30 days.
import { uploadLimitMb } from "../billing.ts";
import { notify, readNotesFor } from "../decisions.ts";
import { addCardPeople, cardPeopleWhoSee, peopleOnCards, removeCardPeople, sessionLabels } from "../card-people.ts";
import { Hono } from "hono";
import { z } from "zod";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { place, placeFields, placing, siblings, type Placed } from "../positions.ts";
import type { AppEnv, C } from "../http.ts";
import { body, fail, limit } from "../http.ts";
import { activityEvents, attachments, boardPrefixAliases, boards, cardAliases, cardLabels, cards, checklistItems, checklists, comments, dmMessages, lists, users, workspaceMembers } from "../db/schema.ts";
import { can, canSee } from "../access.ts";
import type { Role } from "../db/schema.ts";
import { INLINE_IMAGES, MIME_TYPE, TooLarge, readGrant, contentDisposition } from "../storage.ts";
import type { Blobs } from "../storage.ts";
import { agentsWhoSee, boardFor, boardPeople, cardFor, cardOut, isUuid, log, nextNumber, orNotFound } from "./boards.ts";
import { makeThumb } from "../thumbs.ts";
import { publish } from "../events.ts";
import { addLinks, linkOut, linksOf, removeLinks, tooMany } from "../card-links.ts";
import { prStatuses } from "../github-pr.ts";
import { CARD_LINKS_MAX, LINK_TITLE_MAX, LINK_URL_MAX, cardLinkOf, githubPr } from "../../shared/card-links.ts";
import { stageMove } from "../workflow.ts";


type Card = Awaited<ReturnType<typeof cardFor>>;
const notFound = (what: string): never => fail(404, "not_found", `No such ${what}.`);
const posC = (col: typeof checklists.position | typeof checklistItems.position) => sql`${col} collate "C"`;
// guests can edit a card's content but not who is on it (like the card's agents)
const peopleEdits = (a: Card) => { if (a.role === "guest" || !can(a.role, "editCards")) fail(403, "forbidden", "Guests can't change who is on a card."); };
const edits = (a: Card) => { if (!can(a.role, "editCards")) fail(403, "forbidden", "You don't have permission to do that."); };

/* ---------- attachments: limits and blocked types (SPEC §6c) ---------- */
const MB = 1024 * 1024;
export const BACKGROUND_MAX = 5 * MB; // board background photos
export const BLOCKED = new Set(["exe", "msi", "msp", "bat", "cmd", "com", "scr", "pif", "vbs", "vbe", "jse", "wsf", "wsh", "hta", "cpl", "lnk", "reg", "ps1", "psm1", "msix", "msixbundle", "appx", "appxbundle", "application"]);
export const extOf = (name: string) => (/\.([A-Za-z0-9]+)$/.exec(name)?.[1] ?? "").toLowerCase();
const fmtMb = (n: number) => `${Math.ceil(n / MB)} MB`;
const fileIn = z.object({
  fileName: z.string().trim().min(1, "Name the file.").max(255).transform((s) => s.replace(/[\u0000-\u001f/\\]/g, "_")),
  mime: z.string().max(200).default("").transform((m) => (MIME_TYPE.test(m) ? m.toLowerCase() : "application/octet-stream")),
  size: z.number().int().min(0),
  forComment: z.boolean().optional(), // staged in the comment box: attached to the comment when it's saved
});
async function checkFile(c: C, f: z.infer<typeof fileIn>, purpose: "card" | "background" | "chat" | "comment", workspaceId: string) {
  if (BLOCKED.has(extOf(f.fileName))) fail(400, "blocked_type", `“${f.fileName}” can't be attached: Windows programs and scripts are blocked for safety. Zip it if it really needs sharing.`, "fileName");
  const max = purpose === "background" ? BACKGROUND_MAX : (await uploadLimitMb(c.get("deps"), workspaceId)) * MB;
  if (purpose === "background" && !INLINE_IMAGES.has(f.mime)) fail(400, "invalid", "Pick a PNG, JPEG, GIF or WebP photo.", "mime");
  if (f.size > max) fail(413, "file_too_large", `“${f.fileName}” is ${fmtMb(f.size)}, over the ${fmtMb(max)} limit per file.`, "size", { limit: max });
  return max;
}

type Att = typeof attachments.$inferSelect;
export async function attachmentOut(c: C, f: Att) {
  const preview = f.status === "ready" && INLINE_IMAGES.has(f.mime) ? await c.get("deps").storage.downloadUrl(f.previewKey ?? f.storageKey, { fileName: f.fileName, mime: f.mime, inline: true }) : null;
  return { id: f.id, cardId: f.cardId, commentId: f.commentId, fileName: f.fileName, mime: f.mime, size: f.size, status: f.status, uploaderType: f.uploaderType, uploaderId: f.uploaderId, createdAt: f.createdAt, previewUrl: preview };
}

// create the row and a signed upload URL; the file counts once POST /attachments/:id/complete confirms it
// decisionId (1.4.0): a file staged in a decision's Discussion box (purpose "comment", no card); the message claims it
export async function startUpload(c: C, a: { board: { id: string; workspaceId: string }; user: { id: string } }, purpose: "card" | "background" | "chat" | "comment", cardId: string | null, decisionId: string | null = null) {
  await limit(c, `upload:${a.user.id}`, 300, 3600e3);
  const v = await body(c, fileIn);
  if (purpose === "card" && v.forComment) purpose = "comment";
  await checkFile(c, v, purpose, a.board.workspaceId);
  const d = c.get("deps");
  const key = `${a.board.workspaceId}/${a.board.id}/${crypto.randomUUID()}`;
  const [f] = await d.db.insert(attachments).values({ workspaceId: a.board.workspaceId, boardId: a.board.id, cardId, decisionId, purpose, uploaderType: "user", uploaderId: a.user.id, fileName: v.fileName, mime: v.mime, size: v.size, storageKey: key, createdAt: d.now() }).returning();
  if (!f) throw new Error("attachment insert returned nothing");
  const upload = await d.storage.uploadUrl(key, { mime: v.mime, size: v.size });
  return c.json({ attachment: await attachmentOut(c, f), upload }, 201);
}

/* ---------- finding rows and authorising through their card ---------- */
async function checklistFor(c: C, id: string, o: { deleted?: boolean } = {}) {
  if (!isUuid(id)) return notFound("checklist");
  const [l] = await c.get("deps").db.select().from(checklists).where(and(eq(checklists.id, id), o.deleted ? sql`${checklists.deletedAt} is not null` : isNull(checklists.deletedAt)));
  if (!l) return notFound("checklist");
  const a = await cardFor(c, l.cardId).catch(orNotFound(() => notFound("checklist")));
  if (a.card.workspaceId !== l.workspaceId) return notFound("checklist");
  return { checklist: l, ...a };
}
async function itemFor(c: C, id: string, o: { deleted?: boolean } = {}) {
  if (!isUuid(id)) return notFound("item");
  const [i] = await c.get("deps").db.select().from(checklistItems).where(and(eq(checklistItems.id, id), o.deleted ? sql`${checklistItems.deletedAt} is not null` : isNull(checklistItems.deletedAt)));
  if (!i) return notFound("item");
  const a = await checklistFor(c, i.checklistId).catch(orNotFound(() => notFound("item")));
  if (a.card.workspaceId !== i.workspaceId) return notFound("item");
  return { item: i, ...a };
}
async function commentFor(c: C, id: string, o: { deleted?: boolean } = {}) {
  if (!isUuid(id)) return notFound("comment");
  const [m] = await c.get("deps").db.select().from(comments).where(and(eq(comments.id, id), o.deleted ? sql`${comments.deletedAt} is not null` : isNull(comments.deletedAt)));
  if (!m) return notFound("comment");
  const a = await cardFor(c, m.cardId).catch(orNotFound(() => notFound("comment")));
  if (a.card.workspaceId !== m.workspaceId) return notFound("comment");
  return { comment: m, ...a };
}
// a card attachment authorises through its card, a board photo through its board
async function attachmentFor(c: C, id: string, o: { deleted?: boolean; pending?: boolean } = {}) {
  if (!isUuid(id)) return notFound("file");
  const [f] = await c.get("deps").db.select().from(attachments).where(and(eq(attachments.id, id), o.deleted ? sql`${attachments.deletedAt} is not null` : isNull(attachments.deletedAt), o.pending ? undefined : eq(attachments.status, "ready")));
  if (!f) return notFound("file");
  const a = f.cardId ? await cardFor(c, f.cardId).catch(orNotFound(() => notFound("file"))) : await boardFor(c, f.boardId).catch(orNotFound(() => notFound("file")));
  if (a.board.workspaceId !== f.workspaceId || (!f.cardId && a.board.id !== f.boardId)) return notFound("file");
  // a chat file belongs to one conversation: only the person in it (its uploader, or whoever it was sent to)
  if (f.purpose === "chat") {
    const [m] = f.dmMessageId ? await c.get("deps").db.select({ u: dmMessages.userId }).from(dmMessages).where(and(eq(dmMessages.id, f.dmMessageId), eq(dmMessages.workspaceId, f.workspaceId))) : [];
    if (!(f.uploaderType === "user" && f.uploaderId === a.user.id) && m?.u !== a.user.id) return notFound("file");
  }
  return { file: f, ...a };
}
// commenting people edit their own comments; they, owners and admins may delete them
const canDeleteComment = (a: { role: Role; user: { id: string } }, m: { authorType: string; authorId: string | null }) => can(a.role, "deleteComment", { isAuthor: m.authorType === "user" && m.authorId === a.user.id });

const itemOut = (i: typeof checklistItems.$inferSelect) => ({ id: i.id, checklistId: i.checklistId, text: i.text, done: i.done, position: i.position, blockedByDecisionId: i.blockedByDecisionId });
type AttOut = Awaited<ReturnType<typeof attachmentOut>>;
// session: for an agent's comment, the board (or repository) of the session that wrote it (1.2.1); null for older rows
const commentOut = (m: typeof comments.$inferSelect, files: AttOut[] = [], session: string | null = null) => ({ id: m.id, authorType: m.authorType, authorId: m.authorId, authorName: m.authorName, source: m.source, body: m.body, createdAt: m.createdAt, editedAt: m.editedAt, files, session });
const eventOut = (e: typeof activityEvents.$inferSelect) => ({ id: e.id, cardId: e.cardId, actorType: e.actorType, actorId: e.actorId, type: e.type, payload: e.payload, createdAt: e.createdAt });

export const cardRoutes = new Hono<AppEnv>()

  // the whole card for the detail dialog
  .get("/cards/:id", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    const db = c.get("deps").db, k = a.card, ws = k.workspaceId;
    // 1.6.3: opening the card reads this person's notifications about its comments
    await readNotesFor(db, { workspaceId: ws, userId: a.user.id, cardId: k.id, now: c.get("deps").now() });
    const [cls, files, cms, evs, lbs, lks] = await Promise.all([
      db.select().from(checklists).where(and(eq(checklists.cardId, k.id), eq(checklists.workspaceId, ws), isNull(checklists.deletedAt))).orderBy(posC(checklists.position), asc(checklists.id)),
      db.select().from(attachments).where(and(eq(attachments.cardId, k.id), eq(attachments.workspaceId, ws), eq(attachments.status, "ready"), isNull(attachments.deletedAt), inArray(attachments.purpose, ["card", "comment"]))).orderBy(desc(attachments.createdAt)),
      db.select().from(comments).where(and(eq(comments.cardId, k.id), eq(comments.workspaceId, ws), isNull(comments.deletedAt))).orderBy(desc(comments.createdAt)).limit(200),
      db.select().from(activityEvents).where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.workspaceId, ws))).orderBy(desc(activityEvents.createdAt)).limit(100),
      db.select().from(cardLabels).where(eq(cardLabels.cardId, k.id)),
      linksOf(db, ws, [k.id]),
    ]);
    const outs = await Promise.all(files.filter((f) => f.purpose === "card" || f.commentId).map((f) => attachmentOut(c, f)));
    const items = cls.length ? await db.select().from(checklistItems).where(and(inArray(checklistItems.checklistId, cls.map((l) => l.id)), eq(checklistItems.workspaceId, ws), isNull(checklistItems.deletedAt))).orderBy(posC(checklistItems.position), asc(checklistItems.id)) : [];
    const [people, on, labels] = await Promise.all([boardPeople(db, a.board, a.memberIds, a.role !== "guest"), peopleOnCards(db, ws, [k.id]),
      sessionLabels(db, ws, [...cms.filter((m) => m.authorType === "agent").map((m) => m.authorSessionId), ...files.filter((f) => f.uploaderType === "agent").map((f) => f.uploaderSessionId)], { userId: a.user.id, role: a.role })]);
    const sess = new Map(files.map((f) => [f.id, f.uploaderType === "agent" && f.uploaderSessionId ? labels.get(f.uploaderSessionId) ?? null : null]));
    const outs2 = outs.map((f) => ({ ...f, session: sess.get(f.id) ?? null }));
    return c.json({
      // peopleIds: the people on the card (1.2.1), only those who can still see the board
      card: { ...cardOut(k, a.board.prefix, lbs.map((l) => l.labelId)), peopleIds: (on.get(k.id) ?? []).filter((u) => people.some((p) => p.id === u)) },
      // the ids it had before it moved to this board (SPEC "Moving a card to another board"); old links still open it
      formerly: (await db.select({ prefix: boards.prefix, number: cardAliases.number }).from(cardAliases).innerJoin(boards, eq(boards.id, cardAliases.boardId)).where(and(eq(cardAliases.cardId, k.id), eq(boards.workspaceId, ws)))).filter((x) => x.prefix !== a.board.prefix || x.number !== k.number).map((x) => `${x.prefix}-${x.number}`)
        // and its id under the board's old prefix, when the board moved here and had to change it
        .concat((await db.select({ p: boardPrefixAliases.prefix }).from(boardPrefixAliases).where(and(eq(boardPrefixAliases.boardId, a.board.id), eq(boardPrefixAliases.workspaceId, ws)))).map((x) => `${x.p}-${k.number}`)),
      board: { id: a.board.id, name: a.board.name, prefix: a.board.prefix },
      checklists: cls.map((l) => ({ id: l.id, title: l.title, hideChecked: l.hideChecked, position: l.position, items: items.filter((i) => i.checklistId === l.id).map(itemOut) })),
      links: lks.map(linkOut), // external links (SPEC §5.6), oldest first
      attachments: outs2.filter((f) => !f.commentId), // the card's own files; a comment's files show under it
      comments: cms.map((m) => commentOut(m, outs2.filter((f) => f.commentId === m.id), m.authorType === "agent" && m.authorSessionId ? labels.get(m.authorSessionId) ?? null : null)),
      activity: evs.map(eventOut),
      people, // who can be @mentioned: the people who can see the board
      agents: a.role === "guest" ? [] : await agentsWhoSee(db, a.board, a.memberIds), // and the agents that can see it (the @ picker); guests don't get the workspace's agents
      me: { id: a.user.id, role: a.role },
      maxUploadMb: await uploadLimitMb(c.get("deps"), a.board.workspaceId),
    });
  })

  /* ---------- people on a card (1.2.1): whoever can edit the card, except guests; only people who can see the board ---------- */
  .get("/cards/:id/people", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    const ps = await cardPeopleWhoSee(c.get("deps").db, a.board, a.card.id);
    return c.json({ people: ps.map((p) => ({ id: p.id, name: p.name, initials: p.initials, avatarColor: p.avatarColor })), canEdit: a.role !== "guest" && can(a.role, "editCards") });
  })
  .put("/cards/:id/people/:userId", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    peopleEdits(a);
    const uid = c.req.param("userId");
    if (!z.string().uuid().safeParse(uid).success) return notFound("person");
    const d = c.get("deps"), now = d.now();
    const p = (await boardPeople(d.db, a.board, a.memberIds)).find((x) => x.id === uid);
    if (!p) return fail(400, "invalid", "They can't see this board, so they can't be on this card.");
    const added = await d.db.transaction(async (tx) => {
      const added = await addCardPeople(tx, { workspaceId: a.card.workspaceId, cardId: a.card.id, userIds: [p.id], by: a.user.id, now });
      if (added.length) {
        await log(tx, a, "person_added", { userId: p.id, name: p.name }, a.card.id, now);
        await publish(tx, { type: "card.people_added", ws: a.card.workspaceId, actor: { type: "user", id: a.user.id }, cardId: a.card.id, payload: { userIds: [p.id], ref: `${a.board.prefix}-${a.card.number}` }, now });
      }
      return added;
    });
    return c.json({ ok: true });
  })
  .delete("/cards/:id/people/:userId", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    peopleEdits(a);
    const uid = c.req.param("userId");
    if (!z.string().uuid().safeParse(uid).success) return notFound("person");
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      const gone = await removeCardPeople(tx, { workspaceId: a.card.workspaceId, cardId: a.card.id, userIds: [uid] });
      if (!gone.length) return;
      const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, uid));
      await log(tx, a, "person_removed", { userId: uid, name: u?.name ?? "" }, a.card.id, now);
    });
    return c.json({ ok: true });
  })

  /* ---------- external links (SPEC §5.6): whoever can edit the card; https only, title from the URL, never fetched ---------- */
  // 1.3.2: the status of the card's GitHub pull request links, for people who can see the card
  .get("/cards/:id/pr-status", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    await limit(c, `pr-status:${a.user.id}`, 600, 3600e3);
    const ls = await linksOf(c.get("deps").db, a.card.workspaceId, [a.card.id]);
    return c.json(await prStatuses(c.get("deps"), a.card.workspaceId, ls.map((l) => l.url)));
  })
  .post("/cards/:id/links", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    edits(a);
    await limit(c, `card-link:${a.user.id}`, 300, 3600e3);
    const v = await body(c, z.object({ url: z.string().max(LINK_URL_MAX), title: z.string().max(LINK_TITLE_MAX).optional() }));
    const l = cardLinkOf(v.url, v.title, { addScheme: true });
    if (!l) return fail(400, "invalid", "Paste an https:// link.", "url");
    const d = c.get("deps"), now = d.now(), ws = a.card.workspaceId;
    const row = await d.db.transaction(async (tx) => {
      if (await tooMany(tx, ws, a.card.id, [l.url])) return fail(400, "invalid", `A card can have up to ${CARD_LINKS_MAX} links.`, "url");
      const [row] = await addLinks(tx, { workspaceId: ws, cardId: a.card.id, actor: { type: "user", id: a.user.id }, links: [l], now });
      if (!row) return fail(409, "conflict", "That link is already on this card.", "url");
      await log(tx, a, "link_added", { linkId: row.id, url: row.url, title: row.title, kind: row.kind }, a.card.id, now);
      return row;
    });
    // v1.3.0: a pull request link counts as the review stage, as when an agent posts one, where the board's
    // Agent workflow is on; right only, never into the people-only list (src/server/workflow.ts)
    const wf = githubPr(row.url) && !a.card.archivedAt && !a.card.done
      ? await stageMove(d.db, a.board, a.card, "review", now, (tx, k, p) => log(tx, a, "card_moved", p, k.id, now)) : null;
    return c.json({ link: linkOut(row), ...(wf ? { workflow: wf } : {}) }, 201);
  })
  .delete("/cards/:id/links/:linkId", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    edits(a);
    const lid = c.req.param("linkId");
    if (!isUuid(lid)) return notFound("link");
    const d = c.get("deps"), now = d.now();
    const gone = await d.db.transaction(async (tx) => {
      const [g] = await removeLinks(tx, { workspaceId: a.card.workspaceId, cardId: a.card.id, ids: [lid], urls: [] });
      if (!g) return notFound("link");
      await log(tx, a, "link_removed", { linkId: g.id, url: g.url, title: g.title, kind: g.kind }, a.card.id, now);
      return g;
    });
    return c.json({ ok: true, link: linkOut(gone) });
  })

  /* ---------- checklists ---------- */
  .post("/cards/:id/checklists", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    edits(a);
    const v = await body(c, z.object({ title: z.string().trim().max(200).default("").transform((s) => s || "Checklist") }));
    const d = c.get("deps"), now = d.now();
    const l = await d.db.transaction(async (tx) => {
      const { position } = await place(tx, siblings.checklists(a.card.id), null, {}, now);
      const [l] = await tx.insert(checklists).values({ workspaceId: a.card.workspaceId, cardId: a.card.id, title: v.title, position, createdAt: now, updatedAt: now }).returning();
      if (!l) throw new Error("checklist insert returned nothing");
      await log(tx, a, "checklist_added", { checklistId: l.id, title: l.title }, a.card.id, now);
      return l;
    });
    return c.json({ checklist: { id: l.id, title: l.title, hideChecked: l.hideChecked, position: l.position, items: [] } }, 201);
  })
  .patch("/checklists/:id", async (c) => {
    const a = await checklistFor(c, c.req.param("id"));
    edits(a);
    const v = await body(c, z.object({ title: z.string().trim().min(1, "Name the checklist.").max(200).optional(), hideChecked: z.boolean().optional(), ...placeFields }));
    const d = c.get("deps"), now = d.now();
    let renumbered: Placed[] = [];
    const [l] = await d.db.transaction(async (tx) => {
      let position: string | undefined;
      if (placing(v)) ({ position, renumbered } = await place(tx, siblings.checklists(a.card.id), a.checklist.id, v, now));
      const r = await tx.update(checklists).set({ ...(v.title !== undefined ? { title: v.title } : {}), ...(v.hideChecked !== undefined ? { hideChecked: v.hideChecked } : {}), ...(position !== undefined ? { position } : {}), updatedAt: now }).where(and(eq(checklists.id, a.checklist.id), eq(checklists.workspaceId, a.card.workspaceId))).returning();
      if (v.title !== undefined && v.title !== a.checklist.title) await log(tx, a, "checklist_renamed", { from: a.checklist.title, to: v.title }, a.card.id, now);
      return r;
    });
    const r = l ?? a.checklist;
    return c.json({ checklist: { id: r.id, title: r.title, hideChecked: r.hideChecked, position: r.position }, renumbered });
  })
  .delete("/checklists/:id", async (c) => {
    const a = await checklistFor(c, c.req.param("id"));
    edits(a);
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(checklists).set({ deletedAt: now }).where(and(eq(checklists.id, a.checklist.id), eq(checklists.workspaceId, a.card.workspaceId)));
      await log(tx, a, "checklist_deleted", { title: a.checklist.title }, a.card.id, now);
    });
    return c.json({ ok: true });
  })
  .post("/checklists/:id/restore", async (c) => {
    const a = await checklistFor(c, c.req.param("id"), { deleted: true });
    edits(a);
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(checklists).set({ deletedAt: null }).where(and(eq(checklists.id, a.checklist.id), eq(checklists.workspaceId, a.card.workspaceId)));
      await log(tx, a, "checklist_restored", { title: a.checklist.title }, a.card.id, now);
    });
    return c.json({ ok: true });
  })

  /* ---------- checklist items ---------- */
  .post("/checklists/:id/items", async (c) => {
    const a = await checklistFor(c, c.req.param("id"));
    edits(a);
    await limit(c, `item:${a.user.id}`, 1200, 3600e3);
    const v = await body(c, z.object({ text: z.string().trim().min(1, "Write the item.").max(500) }));
    const d = c.get("deps"), now = d.now();
    const i = await d.db.transaction(async (tx) => {
      const { position: p } = await place(tx, siblings.items(a.checklist.id), null, {}, now);
      const [i] = await tx.insert(checklistItems).values({ workspaceId: a.card.workspaceId, checklistId: a.checklist.id, text: v.text, position: p, createdAt: now, updatedAt: now }).returning();
      if (!i) throw new Error("item insert returned nothing");
      await log(tx, a, "checklist_item_added", { itemId: i.id, text: i.text }, a.card.id, now);
      return i;
    });
    return c.json({ item: itemOut(i) }, 201);
  })
  // edit text, tick, reorder, or move to another checklist on the same card
  .patch("/checklist-items/:id", async (c) => {
    const a = await itemFor(c, c.req.param("id"));
    edits(a);
    const v = await body(c, z.object({ text: z.string().trim().min(1, "Write the item.").max(500).optional(), done: z.boolean().optional(), ...placeFields, checklistId: z.string().uuid().optional() }));
    const d = c.get("deps"), now = d.now(), i0 = a.item;
    if (v.checklistId && v.checklistId !== i0.checklistId) {
      const [t] = await d.db.select({ id: checklists.id }).from(checklists).where(and(eq(checklists.id, v.checklistId), eq(checklists.cardId, a.card.id), eq(checklists.workspaceId, a.card.workspaceId), isNull(checklists.deletedAt)));
      if (!t) return notFound("checklist");
    }
    let renumbered: Placed[] = [];
    const i = await d.db.transaction(async (tx) => {
      // a move says where (after or before a neighbour); another checklist with no neighbour named means its end
      const to = v.checklistId ?? i0.checklistId;
      let position: string | undefined;
      if (placing(v) || to !== i0.checklistId) ({ position, renumbered } = await place(tx, siblings.items(to), i0.id, v, now));
      const [i] = await tx.update(checklistItems).set({ ...(v.text !== undefined ? { text: v.text } : {}), ...(v.done !== undefined ? { done: v.done } : {}), ...(v.checklistId !== undefined ? { checklistId: v.checklistId } : {}), ...(position !== undefined ? { position } : {}), updatedAt: now }).where(and(eq(checklistItems.id, i0.id), eq(checklistItems.workspaceId, a.card.workspaceId))).returning();
      if (!i) throw new Error("item update returned nothing");
      if (v.done !== undefined && v.done !== i0.done) await log(tx, a, v.done ? "checklist_item_done" : "checklist_item_reopened", { itemId: i.id, text: i.text }, a.card.id, now);
      if (v.text !== undefined && v.text !== i0.text) await log(tx, a, "checklist_item_edited", { itemId: i.id, from: i0.text, to: v.text }, a.card.id, now);
      if ((position !== undefined && position !== i0.position) || (v.checklistId && v.checklistId !== i0.checklistId)) await log(tx, a, "checklist_item_moved", { itemId: i.id, toChecklistId: i.checklistId }, a.card.id, now);
      return i;
    });
    return c.json({ item: itemOut(i), renumbered });
  })
  .delete("/checklist-items/:id", async (c) => {
    const a = await itemFor(c, c.req.param("id"));
    edits(a);
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(checklistItems).set({ deletedAt: now }).where(and(eq(checklistItems.id, a.item.id), eq(checklistItems.workspaceId, a.card.workspaceId)));
      await log(tx, a, "checklist_item_deleted", { itemId: a.item.id, text: a.item.text }, a.card.id, now);
    });
    return c.json({ ok: true });
  })
  .post("/checklist-items/:id/restore", async (c) => {
    const a = await itemFor(c, c.req.param("id"), { deleted: true });
    edits(a);
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(checklistItems).set({ deletedAt: null }).where(and(eq(checklistItems.id, a.item.id), eq(checklistItems.workspaceId, a.card.workspaceId)));
      await log(tx, a, "checklist_item_restored", { itemId: a.item.id, text: a.item.text }, a.card.id, now);
    });
    return c.json({ item: itemOut({ ...a.item, deletedAt: null }) });
  })

  // 1.22.0 (SPEC §11m item 4): Convert to card. One transaction: a new card at the bottom of a list on this card's board
  // (title, owner, due date from the dialog; "Made from a checklist item on PAY-142" in its activity), and the item's text
  // becomes the new card's id and title, so it links and previews. The item keeps its place and its tick; nothing ticks it.
  .post("/checklist-items/:id/convert", async (c) => {
    const a = await itemFor(c, c.req.param("id"));
    edits(a);
    await limit(c, `card:${a.user.id}`, 600, 3600e3);
    const v = await body(c, z.object({ title: z.string().trim().min(1, "Give the card a title.").max(500), listId: z.string().uuid(), ownerId: z.string().uuid().nullable().default(null), dueDate: z.iso.date().nullable().default(null) }));
    const d = c.get("deps"), db = d.db, now = d.now(), b = a.board;
    const [l] = await db.select({ id: lists.id }).from(lists).where(and(eq(lists.id, v.listId), eq(lists.boardId, b.id), isNull(lists.deletedAt), isNull(lists.archivedAt)));
    if (!l) return fail(400, "invalid", "Pick a list on this board.", "listId");
    if (v.ownerId) {
      const [om] = await db.select({ role: workspaceMembers.role }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, b.workspaceId), eq(workspaceMembers.userId, v.ownerId)));
      if (!om || !canSee({ visibility: b.visibility, memberIds: a.memberIds }, { userId: v.ownerId, role: om.role })) return fail(400, "invalid", "They can't see this board.", "ownerId");
    }
    const from = `${b.prefix}-${a.card.number}`;
    const out = await db.transaction(async (tx) => {
      const number = await nextNumber(tx, b.id);
      const { position } = await place(tx, siblings.cards(l.id), null, {}, now);
      const [k] = await tx.insert(cards).values({ workspaceId: b.workspaceId, boardId: b.id, listId: l.id, number, title: v.title, ownerId: v.ownerId, dueDate: v.dueDate, position, createdBy: a.user.id, createdAt: now, updatedAt: now }).returning();
      if (!k) throw new Error("card insert returned nothing");
      await tx.delete(cardAliases).where(and(eq(cardAliases.boardId, b.id), eq(cardAliases.number, number)));
      const ref = `${b.prefix}-${number}`;
      await log(tx, a, "card_created", { title: k.title, listId: l.id, fromItem: from }, k.id, now);
      const [i] = await tx.update(checklistItems).set({ text: `${ref} ${v.title}`.slice(0, 500), updatedAt: now }).where(and(eq(checklistItems.id, a.item.id), eq(checklistItems.workspaceId, b.workspaceId))).returning();
      if (!i) throw new Error("item update returned nothing");
      await log(tx, a, "checklist_item_converted", { itemId: i.id, text: a.item.text, ref, title: k.title }, a.card.id, now);
      return { card: cardOut(k, b.prefix, []), item: itemOut(i) };
    });
    return c.json(out, 201);
  })

  /* ---------- comments (text only, rendered as text; @mentions notify people who can see the board) ---------- */
  .post("/cards/:id/comments", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    edits(a);
    await limit(c, `comment:${a.user.id}`, 300, 3600e3);
    const v = await body(c, z.object({ body: z.string().trim().max(10000).default(""), attachmentIds: z.array(z.string().uuid()).max(10).default([]) })
      .refine((x) => x.body || x.attachmentIds.length, { message: "Write a comment.", path: ["body"] }));
    const d = c.get("deps"), now = d.now(), ids = [...new Set(v.attachmentIds)];
    // only files this person staged in this card's comment box, uploaded and not yet on a comment
    const staged = ids.length ? await d.db.select().from(attachments).where(and(inArray(attachments.id, ids), eq(attachments.cardId, a.card.id), eq(attachments.workspaceId, a.card.workspaceId), eq(attachments.purpose, "comment"), isNull(attachments.commentId), eq(attachments.status, "ready"), isNull(attachments.deletedAt), eq(attachments.uploaderType, "user"), eq(attachments.uploaderId, a.user.id))) : [];
    if (staged.length !== ids.length) return fail(400, "invalid", "A file isn't ready yet, or isn't yours to attach. Remove it and try again.", "attachmentIds");
    const [m, files] = await d.db.transaction(async (tx) => {
      const [m] = await tx.insert(comments).values({ workspaceId: a.card.workspaceId, cardId: a.card.id, authorType: "user", authorId: a.user.id, body: v.body, createdAt: now }).returning();
      if (!m) throw new Error("comment insert returned nothing");
      const files = ids.length ? await tx.update(attachments).set({ commentId: m.id }).where(and(inArray(attachments.id, ids), eq(attachments.workspaceId, a.card.workspaceId), isNull(attachments.commentId))).returning() : [];
      if (files.length !== ids.length) throw new Error("a staged file was attached twice");
      await log(tx, a, "comment_added", { commentId: m.id, files: files.length }, a.card.id, now);
      // @mentioned people and agents, the owner and the card's people (src/server/events.ts "comment.created")
      await publish(tx, { type: "comment.created", ws: a.card.workspaceId, actor: { type: "user", id: a.user.id }, cardId: a.card.id, commentId: m.id, now });
      return [m, files] as const;
    });
    return c.json({ comment: commentOut(m, await Promise.all(files.map((f) => attachmentOut(c, f)))) }, 201);
  })
  .patch("/comments/:id", async (c) => {
    const a = await commentFor(c, c.req.param("id"));
    if (a.comment.authorType !== "user" || a.comment.authorId !== a.user.id) fail(403, "forbidden", "You can only edit your own comments.");
    const v = await body(c, z.object({ body: z.string().trim().min(1, "Write a comment.").max(10000) }));
    const d = c.get("deps");
    const [m] = await d.db.update(comments).set({ body: v.body, editedAt: d.now() }).where(and(eq(comments.id, a.comment.id), eq(comments.workspaceId, a.card.workspaceId))).returning();
    return c.json({ comment: commentOut(m ?? a.comment) });
  })
  .delete("/comments/:id", async (c) => {
    const a = await commentFor(c, c.req.param("id"));
    if (!canDeleteComment(a, a.comment)) fail(403, "forbidden", "Only the author, owners and admins can delete a comment.");
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(comments).set({ deletedAt: now }).where(and(eq(comments.id, a.comment.id), eq(comments.workspaceId, a.card.workspaceId)));
      await log(tx, a, "comment_deleted", { commentId: a.comment.id }, a.card.id, now);
    });
    return c.json({ ok: true });
  })
  .post("/comments/:id/restore", async (c) => {
    const a = await commentFor(c, c.req.param("id"), { deleted: true });
    if (!canDeleteComment(a, a.comment)) fail(403, "forbidden", "Only the author, owners and admins can restore a comment.");
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(comments).set({ deletedAt: null }).where(and(eq(comments.id, a.comment.id), eq(comments.workspaceId, a.card.workspaceId)));
      await log(tx, a, "comment_restored", { commentId: a.comment.id }, a.card.id, now);
    });
    return c.json({ comment: commentOut({ ...a.comment, deletedAt: null }) });
  })

  /* ---------- attachments ---------- */
  .post("/cards/:id/attachments", async (c) => {
    const a = await cardFor(c, c.req.param("id"));
    edits(a);
    return startUpload(c, a, "card", a.card.id);
  })
  // a board background photo (max 5 MB); PATCH /boards/:id {background:{kind:'image', value:<id>}} then uses it
  .post("/boards/:id/background-photo", async (c) => {
    const a = await boardFor(c, c.req.param("id"));
    if (!can(a.role, "editBoard")) fail(403, "forbidden", "Guests can't change boards, lists or labels.");
    return startUpload(c, a, "background", null);
  })
  // the upload finished: check what's stored against the limit and the declared size, then it counts
  .post("/attachments/:id/complete", async (c) => {
    const a = await attachmentFor(c, c.req.param("id"), { pending: true });
    const f = a.file, d = c.get("deps");
    if (f.uploaderType !== "user" || f.uploaderId !== a.user.id) return notFound("file");
    if (f.status === "ready") return c.json({ attachment: await attachmentOut(c, f) });
    const size = await d.storage.size(f.storageKey);
    if (size === null) return fail(409, "not_uploaded", "The file hasn't arrived yet. Try again.");
    const max = f.purpose === "background" ? BACKGROUND_MAX : (await uploadLimitMb(d, f.workspaceId)) * MB;
    if (size > max || size !== f.size) {
      await d.storage.remove(f.storageKey);
      await d.db.delete(attachments).where(and(eq(attachments.id, f.id), eq(attachments.workspaceId, f.workspaceId)));
      return size > max ? fail(413, "file_too_large", `“${f.fileName}” is ${fmtMb(size)}, over the ${fmtMb(max)} limit per file.`) : fail(400, "invalid", "The upload didn't match the file. Try again.");
    }
    const now = d.now();
    const previewKey = f.purpose === "card" || f.purpose === "comment" || f.purpose === "decision" || f.purpose === "chat" ? await makeThumb(d.storage, f.storageKey, f.mime, size) : null;
    const [r] = await d.db.transaction(async (tx) => {
      const r = await tx.update(attachments).set({ status: "ready", ...(previewKey ? { previewKey } : {}) }).where(and(eq(attachments.id, f.id), eq(attachments.workspaceId, f.workspaceId))).returning();
      if (f.cardId && f.purpose === "card") await log(tx, a, "attachment_added", { attachmentId: f.id, fileName: f.fileName }, f.cardId, now);
      return r;
    });
    return c.json({ attachment: await attachmentOut(c, r ?? f) });
  })
  // a short-lived signed URL, only for people who can see the card (or board)
  .get("/attachments/:id/url", async (c) => {
    const a = await attachmentFor(c, c.req.param("id"));
    const inline = c.req.query("inline") === "1";
    const url = await c.get("deps").storage.downloadUrl(a.file.storageKey, { fileName: a.file.fileName, mime: a.file.mime, inline });
    return c.json({ url, expiresIn: 300 });
  })
  .delete("/attachments/:id", async (c) => {
    const a = await attachmentFor(c, c.req.param("id"));
    // a file still staged in a comment box (not yet on a comment) is its uploader's to remove
    const stagedByMe = a.file.purpose === "comment" && !a.file.commentId && a.file.uploaderType === "user" && a.file.uploaderId === a.user.id;
    if (!stagedByMe && !can(a.role, a.file.cardId ? "editCards" : "editBoard")) fail(403, "forbidden", "You don't have permission to do that.");
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(attachments).set({ deletedAt: now }).where(and(eq(attachments.id, a.file.id), eq(attachments.workspaceId, a.file.workspaceId)));
      if (a.file.cardId) await log(tx, a, "attachment_removed", { attachmentId: a.file.id, fileName: a.file.fileName }, a.file.cardId, now);
    });
    return c.json({ ok: true });
  })
  .post("/attachments/:id/restore", async (c) => {
    const a = await attachmentFor(c, c.req.param("id"), { deleted: true });
    if (!can(a.role, a.file.cardId ? "editCards" : "editBoard")) fail(403, "forbidden", "You don't have permission to do that.");
    const d = c.get("deps"), now = d.now();
    await d.db.transaction(async (tx) => {
      await tx.update(attachments).set({ deletedAt: null }).where(and(eq(attachments.id, a.file.id), eq(attachments.workspaceId, a.file.workspaceId)));
      if (a.file.cardId) await log(tx, a, "attachment_restored", { attachmentId: a.file.id, fileName: a.file.fileName }, a.file.cardId, now);
    });
    return c.json({ attachment: await attachmentOut(c, { ...a.file, deletedAt: null }) });
  });

/* ---------- the local and memory storage drivers' signed URLs (storage.ts) ---------- */
// The token is the permission: issued above after canSee, scoped to one key and one operation, valid for minutes.
export const fileRoutes = new Hono<AppEnv>()
  .put("/files/:token", async (c) => {
    const d = c.get("deps"), s = d.storage as Partial<{ blobs: Blobs; secret: Buffer }>;
    if (!s.blobs || !s.secret) return notFound("file");
    const g = readGrant(s.secret, c.req.param("token"), d.now().getTime());
    if (!g || g.op !== "put") return fail(403, "forbidden", "This upload link has expired. Try again.");
    const declared = Number(c.req.header("content-length") ?? NaN);
    if (Number.isFinite(declared) && declared > (g.max ?? 0)) return fail(413, "file_too_large", "The file is larger than announced.");
    const body = c.req.raw.body;
    if (!body) return fail(400, "invalid", "No file.");
    try { await s.blobs.write(g.k, body, g.max ?? 0); } catch (e) {
      if (e instanceof TooLarge) return fail(413, "file_too_large", "The file is larger than announced.");
      throw e;
    }
    return c.body(null, 204);
  })
  .get("/files/:token", async (c) => {
    const d = c.get("deps"), s = d.storage as Partial<{ blobs: Blobs; secret: Buffer }>;
    if (!s.blobs || !s.secret) return notFound("file");
    const g = readGrant(s.secret, c.req.param("token"), d.now().getTime());
    if (!g || g.op !== "get") return fail(403, "forbidden", "This link has expired. Open the file again from the card.");
    const f = await s.blobs.read(g.k);
    if (!f) return notFound("file");
    const inline = !!g.inline && INLINE_IMAGES.has(g.mime ?? "");
    // never rendered as a page: download unless a raster image preview; no sniffing; a sandbox if opened anyway
    return new Response(f.stream, { headers: {
      "content-type": inline ? (g.mime as string) : "application/octet-stream",
      "content-length": String(f.size),
      "content-disposition": contentDisposition(g.name ?? "file", inline),
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, max-age=300",
    } });
  });
