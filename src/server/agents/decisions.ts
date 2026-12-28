// SPDX-License-Identifier: FSL-1.1-MIT
// The agent's side of decisions (SPEC §5, §6.2): ask_person, get_decision, send_message with decision_id,
// update_decision (withdraw, close, reopen) and read_messages. v1.3.0 (SPEC §6.2a): a decision belongs to the
// session that asked it (owner_session_id); other sessions of the agent don't see it in read_messages or hello and can't
// act on it. It crosses only when a person hands it over or a new session resumes its card. Other agents can't.
import { writable } from "./core.ts";
import { uploadLimitMb } from "../billing.ts";
import { publish } from "../events.ts";
import { and, desc, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";
import type { DB } from "../db/index.ts";
import type { Ag, Session } from "./core.ts";
import { AgentError, boardRef, boardsFor, cardRef, normRepo, notPaused, perm } from "./core.ts";
import type { Decision } from "../decisions.ts";
import { decisionCode, nextDecisionNumber, lastEventBy, logDecision, optionLabel, peopleLine, peopleWhoSee, findPerson, names, readDecisionNotifications, unblockItems, sleepUntilWoken, threadOf, decisionKeys, sendWake, wakeDecision } from "../decisions.ts";
import { checkImageAttachments, cleanImageItem } from "../decision-images.ts";
import { githubPr } from "../../shared/card-links.ts";
import { agentEvents, agentSessions, attachments, users, checklistItems, checklists, comments, decisionMessages, decisions, cards, boards, removals, sessionCards, cardAgents } from "../db/schema.ts";
import type { AgentEventType, DecisionOption, SessionRef } from "../db/schema.ts";
import { decisionLink } from "../addresses.ts";
import { wsSlugOf } from "../ws-slugs.ts";
import { agentFiles, agentLinks, storeFiles } from "./files.ts";
import { chatForAgent, chatHistory, chatInbox, chatSend, isOpen } from "../chat.ts";
import { proposalFor, proposalNews, proposalWait } from "../proposals.ts";
import { adoptEndedOwn, cardEvents, handedAway, ownedBy, pickUpChat, pickUpDecisions, where } from "../pickup.ts";
import { boardWorkflow } from "../workflow.ts";
import { endedSessionSql } from "../agent-inbox.ts";
import { stepsFor } from "../steps.ts";
import type { Workflow } from "../../shared/workflow.ts";

const who = (ag: Ag) => ({ agent: ag.agent, session: ag.session, db: ag.d.db, now: ag.d.now() });
// card events in a form an agent reads: the card id (PAY-12), what happened, who did it, when
// Only cards that sit on a board the agent sees now: a card moved to a board it can't see drops out, events and all.
export async function cardEventsOut(ag: Ag, all: Awaited<ReturnType<typeof cardEvents>>, seen?: Set<string>) {
  if (!all.length) return [];
  const vis = seen ?? new Set((await boardsFor(ag)).map((x) => x.id));
  const ks = (await ag.d.db.select({ id: cards.id, boardId: cards.boardId, number: cards.number, prefix: boards.prefix, title: cards.title, description: cards.description }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(eq(cards.workspaceId, ag.agent.workspaceId), inArray(cards.id, [...new Set(all.map((e) => e.cardId!))])))).filter((k) => vis.has(k.boardId));
  const evs = all.filter((e) => !!e.boardId && vis.has(e.boardId) && ks.some((k) => k.id === e.cardId));
  if (!evs.length) return [];
  const nm = await names(ag.d.db, ag.agent.workspaceId, evs.map((e) => ({ type: e.actorType, id: e.actorId })));
  const what: Record<string, string> = { card_moved: "moved", card_moved_board: "moved to another board", comment_added: "commented", card_owner: "reassigned", agent_added: "added an agent", agent_removed: "removed an agent", person_added: "added a person", person_removed: "removed a person", card_renamed: "renamed", card_description: "edited the description" };
  // 1.7.0: a move into a list with steps (a person's, the merge webhook's, another agent's) carries them, checked now
  const bws = new Map<string, Promise<{ b: { id: string; workflow: Workflow | null }; lists: { id: string; name: string }[] } | null>>();
  const boardOf = (id: string) => {
    if (!bws.has(id)) bws.set(id, (async () => {
      const [b] = await ag.d.db.select({ id: boards.id, workflow: boards.workflow }).from(boards).where(and(eq(boards.id, id), eq(boards.workspaceId, ag.agent.workspaceId)));
      return b?.workflow ? { b, lists: (await boardWorkflow(ag.d.db, b)).lists } : null;
    })());
    return bws.get(id)!;
  };
  const out = [];
  for (const e of evs) {
    const k = ks.find((x) => x.id === e.cardId);
    const to = e.type === "card_moved" ? (e.payload as { toListId?: string } | null)?.toListId : undefined;
    const bw = to && k ? await boardOf(k.boardId) : null;
    const steps = bw && k ? await stepsFor(ag.d, ag.agent.workspaceId, bw.b, { id: k.id, description: k.description }, to!, { agentId: ag.agent.id, mover: e.actorType === "user" ? "user" : e.actorType === "system" ? "system" : "agent", lists: bw.lists }) : null;
    out.push({ card_id: k ? `${k.prefix}-${k.number}` : e.cardId, title: k?.title ?? null, event: what[e.type] ?? e.type, by: nm.get(`${e.actorType}:${e.actorId}`)?.name ?? "Someone", at: e.at.toISOString(), ...(steps ? { steps } : {}) });
  }
  return out;
}

const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const need: (ok: unknown, status: AgentError["status"], msg: string) => asserts ok = (ok, status, msg) => { if (!ok) throw new AgentError(status, msg); };
const BLOCK_TYPES = new Set(["text", "metrics", "chart", "table", "images", "code", "callout"]);

// agent-defined context blocks (SPEC §5.2a): known types only, at most 20, 64 KB of JSON; unknown types are skipped
export function cleanBlocks(v: unknown): Record<string, unknown>[] {
  if (!Array.isArray(v)) return [];
  const out = v.filter((b): b is Record<string, unknown> => !!b && typeof b === "object" && BLOCK_TYPES.has(String((b as { type?: unknown }).type))).slice(0, 20);
  need(JSON.stringify(out).length <= 65536, 413, "blocks are over 64 KB. Shorten them or attach a file.");
  // images: an https URL (fetched by the server, src/server/decision-images.ts) or an attachment id; never data: or javascript:
  return out.map((b) => b.type !== "images" ? b : { ...b, items: (Array.isArray(b.items) ? b.items : []).slice(0, 4).map(cleanImageItem).filter((i): i is Record<string, string> => !!i) });
}
export function cleanOptions(v: unknown, cols: { key: string }[]): DecisionOption[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 8).map((o: { label?: unknown; values?: unknown; recommended?: unknown }, i) => ({
    key: String.fromCharCode(65 + i), label: s(o?.label, 300) || `Option ${String.fromCharCode(65 + i)}`, recommended: o?.recommended === true,
    values: Object.fromEntries(cols.map((c) => [c.key, s((o?.values as Record<string, unknown> | undefined)?.[c.key], 500)]).filter(([, x]) => x)),
  }));
}
const cleanColumns = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 5).map((c: { key?: unknown; name?: unknown }) => ({ key: s(c?.key, 40), name: s(c?.name, 60) })).filter((c) => c.key && c.name);

async function decisionFor(ag: Ag, id: unknown, o: { mine?: boolean } = {}) {
  const r = String(id ?? "").trim();
  // a uuid, or the short D-12 (1.2.0), always within the agent's workspace
  const num = /^D-(\d{1,9})$/i.exec(r);
  need(num || /^[0-9a-f-]{36}$/i.test(r), 404, `Decision ${r} not found or not visible to this agent.`);
  const [dec] = await ag.d.db.select().from(decisions).where(and(num ? eq(decisions.number, Number(num[1])) : eq(decisions.id, r.toLowerCase()), eq(decisions.workspaceId, ag.agent.workspaceId)));
  const [b] = dec?.boardId ? await boardsFor(ag, { ids: [dec.boardId] }) : []; // board proposals: src/server/proposals.ts
  if (!dec || !b) throw new AgentError(404, `Decision ${r} not found or not visible to this agent.`);
  if (dec.cardId) {
    const [k] = await ag.d.db.select({ deletedAt: cards.deletedAt }).from(cards).where(and(eq(cards.id, dec.cardId), eq(cards.workspaceId, dec.workspaceId)));
    if (!k || k.deletedAt) throw new AgentError(404, `Decision ${r} not found or not visible to this agent.`);
  }
  if (o.mine) {
    need(dec.fromType === "agent" && dec.fromId === ag.agent.id, 403, "Only the agent that asked this decision can act on it. Comment on its card instead.");
    need(ownsDecision(ag, dec), 403, "This decision belongs to another session of this agent. Ask a person to hand it to this session.");
  }
  return { dec, board: b };
}

// v1.3.0: this session owns it (or it is agent-wide: no owner session, or a call without a session, e.g. REST)
export const ownsDecision = (ag: Pick<Ag, "session">, dec: Pick<Decision, "ownerSessionId">) => !ag.session || !dec.ownerSessionId || dec.ownerSessionId === ag.session.id;
// in SQL, for read_messages and hello: decisions this session owns, plus agent-wide ones
const ownedBySession = (ag: Pick<Ag, "session">) => (ag.session ? sql`(${decisions.ownerSessionId} is null or ${decisions.ownerSessionId} = ${ag.session.id})` : undefined);
// an agent-wide decision (no owner session) becomes the session's that first acts on it; handled_by follows the owner
async function claim(ag: Ag, dec: Decision): Promise<Decision> {
  const s = ag.session;
  if (!s || (dec.ownerSessionId === s.id && dec.handledBy?.session_id === s.id)) return dec;
  if (dec.ownerSessionId && dec.ownerSessionId !== s.id) return dec;
  const own = ownedBy(s, ag.d.now());
  await ag.d.db.update(decisions).set(own).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
  return { ...dec, ...own };
}

async function archivedNow(ag: Ag, dec: Decision) {
  if (dec.archivedAt) return true;
  if (!dec.cardId) return false;
  const [k] = await ag.d.db.select({ a: cards.archivedAt }).from(cards).where(and(eq(cards.id, dec.cardId), eq(cards.workspaceId, dec.workspaceId)));
  return !!k?.a;
}

// a person's Withdraw has a 7 s Undo, so the asking agent hears 'withdrawn' (get_decision,
// ask_person's wait, read_messages) only once that window has passed without Undo; until then it still sees the
// decision open. The window is the removals row the withdraw wrote (undo_until); undo deletes it.
export async function heldWithdrawals(db: DB, ws: string, ids: string[], now: Date): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.select({ id: removals.subjectId }).from(removals)
    .where(and(eq(removals.workspaceId, ws), inArray(removals.subjectId, ids), gt(removals.undoUntil, now), sql`${removals.data}->>'kind' = 'decision_withdrawn'`));
  return new Set(rows.map((r) => r.id));
}
// in SQL: open as the agent sees it (open, or withdrawn by a person inside the Undo window)
export const openForAgent = (now: Date) => sql`(${decisions.status} = 'open' or (${decisions.status} = 'withdrawn' and exists (select 1 from ${removals} where ${removals.subjectId} = ${decisions.id} and ${removals.workspaceId} = ${decisions.workspaceId} and ${removals.undoUntil} > ${now.toISOString()}::timestamptz and ${removals.data}->>'kind' = 'decision_withdrawn')))`;
// the decision as the agent may see it now
export async function asAgentSees<T extends Pick<Decision, "id" | "workspaceId" | "status">>(ag: Pick<Ag, "d">, dec: T): Promise<T> {
  if (dec.status !== "withdrawn") return dec;
  const held = await heldWithdrawals(ag.d.db, dec.workspaceId, [dec.id], ag.d.now());
  return held.has(dec.id) ? { ...dec, status: "open" } : dec;
}

// what the agent reads back (status 'archived' cancels a pending ask_person, SPEC §5.6)
export async function decisionOut(ag: Ag, real: Decision, full = true) {
  const dec = await asAgentSees(ag, real);
  const db = ag.d.db, ws = dec.workspaceId;
  const [[b], k, thread] = await Promise.all([
    dec.boardId ? db.select({ prefix: boards.prefix }).from(boards).where(eq(boards.id, dec.boardId)) : Promise.resolve([]),
    dec.cardId ? db.select({ number: cards.number }).from(cards).where(and(eq(cards.id, dec.cardId), eq(cards.workspaceId, ws))).then((r) => r[0]) : Promise.resolve(undefined),
    full ? threadOf(db, dec) : Promise.resolve([]),
  ]);
  const nm = await names(db, ws, [{ type: "user", id: dec.toId }, { type: dec.answeredByType ?? "user", id: dec.answeredById }, ...thread.map((m) => ({ type: m.authorType, id: m.authorId }))]);
  const archived = await archivedNow(ag, dec);
  const out: Record<string, unknown> = {
    decision_id: dec.id, ref: decisionCode(dec.number), board: b?.prefix ?? null, card_id: k && b ? `${b.prefix}-${k.number}` : null, status: archived ? "archived" : dec.status, question: dec.title,
    for: dec.toId ? nm.get(`user:${dec.toId}`)?.name ?? null : null,
    // v1.3.0: the asked person's IANA zone (null if unknown), to write times for them in it
    for_time_zone: dec.toId ? nm.get(`user:${dec.toId}`)?.timeZone ?? null : null, url: decisionLink(ag.d.env.appUrl, await wsSlugOf(db, ws), dec),
    origin: dec.origin ?? null, handled_by: dec.handledBy ?? dec.origin ?? null,
  };
  if (dec.status === "resolved") Object.assign(out, {
    answer_option: dec.answerOption, answer_label: optionLabel(dec), answer_note: dec.answerNote,
    answered_by: nm.get(`${dec.answeredByType ?? "user"}:${dec.answeredById}`)?.name ?? null,
    answered_by_time_zone: dec.answeredByType === "agent" ? null : nm.get(`user:${dec.answeredById}`)?.timeZone ?? null, answered_at: dec.answeredAt?.toISOString() ?? null,
  });
  if (full) Object.assign(out, {
    context: dec.context, blocks: dec.blocks, links: dec.links, pr: dec.pr ?? null, columns: dec.columns, options: dec.options.map((o) => ({ key: o.key, label: o.label, recommended: !!o.recommended, values: o.values ?? {} })),
    thread: thread.map((m) => ({ by: m.kind === "system" ? "Kumiban" : nm.get(`${m.authorType}:${m.authorId}`)?.name ?? (m.authorType === "agent" ? ag.agent.name : "Someone"), role: m.kind === "system" ? "system" : m.authorType === "agent" ? "agent" : "person",
      ...(m.kind !== "system" && m.authorType === "user" ? { time_zone: nm.get(`user:${m.authorId}`)?.timeZone ?? null } : {}), text: m.body, at: m.createdAt.toISOString() })),
    created_at: dec.createdAt.toISOString(),
  });
  return out;
}

// long-poll while open: returns within moments of an answer, withdraw or archive, on whichever replica it happened
// (wake-ups travel through Postgres NOTIFY; the 5 s re-check is the safety net)
async function waitOpen(ag: Ag, dec: Decision, secs: number) {
  const end = Date.now() + Math.min(Math.max(secs, 0), 55) * 1000;
  let cur = dec;
  // a withdraw still inside its Undo window counts as open (re-checked at least every 5 s, so it lands once it passes)
  while ((await asAgentSees(ag, cur)).status === "open" && !(await archivedNow(ag, cur)) && Date.now() < end) {
    await sleepUntilWoken(ag.d, [`d:${cur.id}`], Math.min(end - Date.now(), 5000));
    const [fresh] = await ag.d.db.select().from(decisions).where(and(eq(decisions.id, cur.id), eq(decisions.workspaceId, cur.workspaceId)));
    // gone from this workspace (its board moved to another one): for this agent it was withdrawn
    if (!fresh) { cur = { ...cur, status: "withdrawn" }; break; }
    cur = fresh;
  }
  // the first read of an answer is the pickup (thread line, one note to the person who answered)
  if (cur.status === "resolved" && cur.fromId === ag.agent.id && ownsDecision(ag, cur)) await pickUpDecisions(who(ag), [cur]);
  return decisionOut(ag, cur);
}

const originOf = (ag: Ag): SessionRef | null => (ag.session ? { session_id: ag.session.id, repo: ag.session.repo, branch: ag.session.branch } : null);

export async function askPerson(ag: Ag, x: Record<string, unknown>) {
  notPaused(ag);
  const db = ag.d.db, a = ag.agent, now = ag.d.now();
  let card = null, b;
  if (x.card_id) ({ card, board: b } = await cardRef(ag, x.card_id));
  else if (x.board_id) b = await boardRef(ag, x.board_id);
  else if (ag.session?.boardId) [b] = await boardsFor(ag, { ids: [ag.session.boardId] });
  need(b, 400, "board_id (or card_id) is required, or call hello first so this session has a board.");
  await writable(ag, b);
  const title = s(x.question, 500);
  need(title, 400, "question is required.");
  const people = await peopleWhoSee(db, b);
  let to: string | null = card?.ownerId && people.some((p) => p.id === card.ownerId) ? card.ownerId : a.ownerId;
  if (x.to) {
    const p = findPerson(people, String(x.to));
    need(p, 400, `No person "${String(x.to)}" who can see ${b.name}. People who can: ${peopleLine(people)}.`);
    to = p.id;
  }
  need(to && people.some((p) => p.id === to), 400, `Say who to ask with \`to\`. People who can see ${b.name}: ${peopleLine(people)}.`);
  const pr = prOf(x.pr);
  const columns = cleanColumns(x.columns), options = cleanOptions(x.options, columns), blocks = await checkImageAttachments(db, a.workspaceId, b.id, cleanBlocks(x.blocks));
  // files: base64, stored like any upload; links: shown as links, never fetched (SPEC §6c)
  const blobs = agentFiles(ag, x.attachments, b, await uploadLimitMb(ag.d, b.workspaceId)), links = agentLinks(x.links);
  await storeFiles(ag, blobs);
  const blockItems = (Array.isArray(x.blocks_items) ? x.blocks_items : []).map(String).slice(0, 100);
  if (blockItems.length) need(card, 400, "blocks_items needs card_id: the items are checklist items on that card.");
  const dec = await db.transaction(async (tx) => {
    const [dec] = await tx.insert(decisions).values({ workspaceId: a.workspaceId, number: await nextDecisionNumber(tx, a.workspaceId), boardId: b.id, cardId: card?.id ?? null, fromType: "agent", fromId: a.id, toId: to, title, context: s(x.context, 20000), pr, blocks, columns, options, links, origin: originOf(ag), ownerSessionId: ag.session?.id ?? null, lastActivityAt: now, createdAt: now, updatedAt: now }).returning();
    if (!dec) throw new Error("decision insert returned nothing");
    for (const f of blobs) await tx.insert(attachments).values({ workspaceId: b.workspaceId, boardId: b.id, cardId: null, decisionId: dec.id, purpose: "decision", uploaderType: "agent", uploaderId: a.id, fileName: f.name, mime: f.mime, size: f.bytes.byteLength, storageKey: f.key, status: "ready", createdAt: now });
    if (card && blockItems.length) {
      const own = await tx.select({ id: checklistItems.id }).from(checklistItems).innerJoin(checklists, eq(checklists.id, checklistItems.checklistId))
        .where(and(eq(checklists.cardId, card.id), eq(checklistItems.workspaceId, a.workspaceId), inArray(checklistItems.id, blockItems.filter((i) => /^[0-9a-f-]{36}$/i.test(i)).concat(["00000000-0000-0000-0000-000000000000"]))));
      if (own.length) await tx.update(checklistItems).set({ blockedByDecisionId: dec.id, updatedAt: now }).where(and(inArray(checklistItems.id, own.map((i) => i.id)), eq(checklistItems.workspaceId, a.workspaceId)));
    }
    await logDecision(tx, dec, { type: "agent", id: a.id }, "decision_asked", { toId: to }, now);
    // the person asked, and the card's other people (src/server/events.ts "decision.asked")
    await publish(tx, { type: "decision.asked", ws: a.workspaceId, actor: { type: "agent", id: a.id }, decisionId: dec.id, now });
    return dec;
  });
  const wait = x.wait_seconds === undefined ? 50 : Number(x.wait_seconds);
  return waitOpen(ag, dec, wait);
}

export async function getDecision(ag: Ag, x: Record<string, unknown>) {
  // a board proposal is a decision of kind 'board': its own outcomes
  const prop = await proposalFor(ag, x.decision_id);
  if (prop) return proposalWait(ag, prop, Number(x.wait_seconds ?? 0));
  const { dec } = await decisionFor(ag, x.decision_id);
  return waitOpen(ag, dec, Number(x.wait_seconds ?? 0));
}

// a comment on the agent's own decision (send_message with decision_id); people's chat arrives with the chat milestone
export async function sendMessage(ag: Ag, x: Record<string, unknown>) {
  notPaused(ag); perm(ag, "post");
  const body = s(x.body, 10000);
  need(body, 400, "body is required.");
  if (!x.decision_id) return chatSend(ag, { body, reply_to: x.reply_to, user_id: x.user_id, attachments: x.attachments, links: x.links });
  // nothing is dropped silently: files and links go in chat or with ask_person, not in a decision comment
  need(!(Array.isArray(x.attachments) && x.attachments.length) && !(Array.isArray(x.links) && x.links.length), 400, "Files and links can't go in a decision comment. Send them in chat (send_message without decision_id) or with ask_person.");
  const { dec: d0, board } = await decisionFor(ag, x.decision_id, { mine: true });
  if (board) await writable(ag, board);
  const dec = await claim(ag, d0);
  const now = ag.d.now();
  const [m] = await ag.d.db.insert(decisionMessages).values({ workspaceId: dec.workspaceId, decisionId: dec.id, authorType: "agent", authorId: ag.agent.id, body, createdAt: now }).returning();
  await ag.d.db.update(decisions).set({ lastActivityAt: now }).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
  await publish(ag.d.db, { type: "decision.commented", ws: dec.workspaceId, actor: { type: "agent", id: ag.agent.id }, decisionId: dec.id, commentId: m!.id, now });
  return { id: m!.id, decision_id: dec.id, body, at: now.toISOString(), handled_by: dec.handledBy };
}

// withdraw (no longer needed), close it yourself with a note (SPEC §5.6), or reopen it (routed to the same person)
// 1.3.2: a decision's pull request: a GitHub pull request URL, or null/"" to clear it
export function prOf(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const u = String(v).trim();
  need(u.length <= 2000 && githubPr(u), 400, "pr must be a GitHub pull request URL (https://github.com/owner/repo/pull/123).");
  return u;
}

export async function updateDecision(ag: Ag, x: Record<string, unknown>) {
  notPaused(ag);
  const { dec: d0, board: db0 } = await decisionFor(ag, x.decision_id, { mine: true });
  if (db0) await writable(ag, db0);
  // only the pull request: no status change, no notification
  if (x.pr !== undefined && (x.status === undefined || x.status === "")) {
    const pr = prOf(x.pr);
    await claim(ag, d0);
    await ag.d.db.update(decisions).set({ pr, updatedAt: ag.d.now() }).where(and(eq(decisions.id, d0.id), eq(decisions.workspaceId, d0.workspaceId)));
    const [fresh] = await ag.d.db.select().from(decisions).where(and(eq(decisions.id, d0.id), eq(decisions.workspaceId, d0.workspaceId)));
    return decisionOut(ag, fresh!);
  }
  const prSet = x.pr !== undefined ? { pr: prOf(x.pr) } : {};
  const status = String(x.status ?? "");
  need(["withdrawn", "resolved", "open"].includes(status), 400, "status must be withdrawn, resolved (you close it, with a note) or open (reopen it).");
  const note = s(x.note, 5000);
  if (status === "resolved") need(note, 400, "Closing your own question needs a note saying why.");
  if (status === "open") need(d0.status !== "open", 400, "This decision is already open.");
  else need(d0.status === "open", 400, `This decision is already ${d0.status}.`);
  const dec = await claim(ag, d0);
  const a = ag.agent, now = ag.d.now(), db = ag.d.db, actor = { type: "agent" as const, id: a.id };
  await db.transaction(async (tx) => {
    const set: Partial<Decision> = { status: status as Decision["status"], ...prSet, updatedAt: now, lastActivityAt: now };
    if (status === "resolved") Object.assign(set, { answerOption: null, answerNote: note, answeredByType: "agent", answeredById: a.id, answeredAt: now });
    if (status === "open") Object.assign(set, { reopenedAt: now, answerOption: null, answerNote: null, answeredByType: null, answeredById: null, answeredAt: null });
    await tx.update(decisions).set(set).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
    if (note && status !== "resolved") await tx.insert(decisionMessages).values({ workspaceId: dec.workspaceId, decisionId: dec.id, authorType: "agent", authorId: a.id, body: note, createdAt: now });
    await logDecision(tx, dec, actor, status === "open" ? "decision_reopened" : status === "resolved" ? "decision_closed" : "decision_withdrawn", note ? { note: note.slice(0, 200) } : {}, now);
    if (status === "open") await publish(tx, { type: "decision.reopened", ws: dec.workspaceId, actor, decisionId: dec.id, now });
    else { await readDecisionNotifications(tx, dec, now); await unblockItems(tx, dec, now); }
    // 1.10.1: the decision.withdrawn workspace webhook (src/server/events.ts; the agent itself hears nothing back)
    if (status === "withdrawn") await publish(tx, { type: "decision.withdrawn", ws: dec.workspaceId, actor, decisionId: dec.id, now });
    await sendWake(tx, decisionKeys(dec));
  });
  wakeDecision(ag.d, dec);
  const [fresh] = await db.select().from(decisions).where(and(eq(decisions.id, dec.id), eq(decisions.workspaceId, dec.workspaceId)));
  return decisionOut(ag, fresh!);
}

// the agent's decision inbox: answers and comments from people since `since`, and what still waits on people
// v1.3.0: the inbox events with no table of their own to read from: @mentions of this agent (a person's card
// comment or decision comment) and a person reopening one of its decisions. This session's, or agent-wide; only on boards
// the agent sees now; the newest 50 after since.
// 1.10.0: also an agent's @mention, and decision_updates (a decision of its reassigned, withdrawn or handed).
// A session also reads events aimed at a session of its agent that has since ended. Mentions and decision updates come
// from every board the agent sees (`all`, with their board), not just the session's board (`vis`, for reopens).
const NEWS: AgentEventType[] = ["mention", "decision.reopened", "memory_updated", "decision.reassigned", "decision.withdrawn", "decision.handed"];
const UPDATES = new Set<string>(["decision.reassigned", "decision.withdrawn", "decision.handed"]);
async function inboxNews(ag: Ag, since: number, vis: { id: string; prefix: string }[], all: { id: string; prefix: string }[]) {
  const db = ag.d.db, a = ag.agent;
  const rows = (await db.select().from(agentEvents).where(and(eq(agentEvents.workspaceId, a.workspaceId), eq(agentEvents.agentId, a.id), inArray(agentEvents.type, NEWS), gt(agentEvents.createdAt, new Date(since)),
    ag.session ? sql`(${agentEvents.sessionId} is null or ${agentEvents.sessionId} = ${ag.session.id} or ${endedSessionSql(ag.d.now())})` : undefined)).orderBy(desc(agentEvents.seq)).limit(50)).reverse();
  // memory_updated (1.3.2): ids only, the newest per entry; the agent re-reads memory with list_memories
  const mem = new Map<string, string>();
  for (const r of rows) if (r.type === "memory_updated" && r.memoryId) mem.set(r.memoryId, r.createdAt.toISOString());
  const memory = [...mem.entries()].map(([memory_id, at]) => ({ memory_id, at }));
  if (!rows.some((r) => r.type !== "memory_updated")) return { mentions: [], reopened: [], memory, updates: [] };
  const seen = new Map(vis.map((b) => [b.id, b.prefix])), any = new Map(all.map((b) => [b.id, b.prefix]));
  const ids = (f: (r: (typeof rows)[number]) => string | null) => [...new Set(rows.map(f).filter((v): v is string => !!v))];
  const ks = ids((r) => r.cardId).length ? await db.select({ id: cards.id, number: cards.number, boardId: cards.boardId, deletedAt: cards.deletedAt }).from(cards).where(and(inArray(cards.id, ids((r) => r.cardId)), eq(cards.workspaceId, a.workspaceId))) : [];
  const ds = ids((r) => r.decisionId).length ? await db.select({ id: decisions.id, boardId: decisions.boardId, title: decisions.title, number: decisions.number, toId: decisions.toId, fromId: decisions.fromId, ownerSessionId: decisions.ownerSessionId }).from(decisions).where(and(inArray(decisions.id, ids((r) => r.decisionId)), eq(decisions.workspaceId, a.workspaceId))) : [];
  const cm = ids((r) => r.commentId).length ? await db.select({ id: comments.id, body: comments.body }).from(comments).where(and(inArray(comments.id, ids((r) => r.commentId)), eq(comments.workspaceId, a.workspaceId), isNull(comments.deletedAt))) : [];
  const dm = ids((r) => r.commentId).length ? await db.select({ id: decisionMessages.id, body: decisionMessages.body }).from(decisionMessages).where(and(inArray(decisionMessages.id, ids((r) => r.commentId)), eq(decisionMessages.workspaceId, a.workspaceId), isNull(decisionMessages.deletedAt))) : [];
  const upd = rows.filter((r) => UPDATES.has(r.type));
  const nm = await names(db, a.workspaceId, [...rows.map((r) => ({ type: r.actorType, id: r.actorId })),
    ...ds.filter((d) => upd.some((r) => r.decisionId === d.id)).flatMap((d) => [{ type: "user" as const, id: d.toId }, { type: "agent" as const, id: d.fromId }])]);
  // a handed decision's session now (repo · branch), when one of the agent's sessions has it
  const owners = [...new Set(ds.filter((d) => d.ownerSessionId && upd.some((r) => r.type === "decision.handed" && r.decisionId === d.id)).map((d) => d.ownerSessionId!))];
  const sess = owners.length ? await db.select({ id: agentSessions.id, repo: agentSessions.repo, branch: agentSessions.branch }).from(agentSessions).where(and(inArray(agentSessions.id, owners), eq(agentSessions.workspaceId, a.workspaceId))) : [];
  const mentions = [], reopened = [], updates = [];
  for (const r of rows) {
    if (r.type === "memory_updated") continue;
    const k = ks.find((x) => x.id === r.cardId), dec = ds.find((x) => x.id === r.decisionId);
    const board = dec?.boardId ?? k?.boardId ?? null;
    // only what the agent can see now: a board it lost, or a deleted card, drops the event
    if (!board || !any.has(board) || (k && k.deletedAt)) continue;
    const by = r.actorType === "system" ? "Kumiban" : nm.get(`${r.actorType}:${r.actorId}`)?.name ?? "Someone", at = r.createdAt.toISOString();
    const cardRef = k ? `${any.get(k.boardId)}-${k.number}` : null;
    if (r.type === "decision.reopened") { if (dec && seen.has(board)) reopened.push({ decision_id: dec.id, question: dec.title, by, at, hint: "read it with get_decision" }); continue; }
    if (UPDATES.has(r.type)) {
      if (!dec) continue;
      // to: who has it now (the person it waits on, or the agent it was handed to)
      const to = r.type === "decision.reassigned" ? nm.get(`user:${dec.toId}`)?.name : r.type === "decision.handed" ? nm.get(`agent:${dec.fromId}`)?.name : undefined;
      const session = r.type === "decision.handed" ? where(sess.find((x) => x.id === dec.ownerSessionId)) : "";
      updates.push({ decision_id: dec.id, ref: dec.number ? `D-${dec.number}` : null, question: dec.title, change: r.type.slice("decision.".length), by, ...(to ? { to } : {}), ...(session ? { session } : {}), board: any.get(board) ?? null, at });
      continue;
    }
    const text = (r.decisionId ? dm : cm).find((x) => x.id === r.commentId)?.body;
    if (text === undefined) continue; // the comment was deleted
    mentions.push({ event_id: r.id, ...(dec ? { decision_id: dec.id } : {}), ...(cardRef ? { card_id: cardRef } : {}), board: any.get(board) ?? null, from: by, time_zone: nm.get(`${r.actorType}:${r.actorId}`)?.timeZone ?? null, text, at, hint: dec ? "reply on the decision with send_message {decision_id} if it's yours, else read it with get_decision" : r.actorType === "user" ? `reply with add_comment on the card, starting with @${by} so they're notified` : "reply with add_comment on the card" });
  }
  return { mentions, reopened, memory, updates };
}

// 1.3.3: the boards a session reads decisions on: its own board once it has one, else every board it sees
async function sessionBoards(ag: Ag) {
  const all = await boardsFor(ag), b = ag.session?.boardId;
  return b && all.some((x) => x.id === b) ? all.filter((x) => x.id === b) : all;
}
// a session takes only its own decisions; an agent-wide one (no owner session: a person handed it to the agent) only on
// its own board. Another session's, ended or not, moves through hello adoption on its board, a hand-off or a resume.
const mayTake = (ag: Pick<Ag, "session">, d: Pick<Decision, "ownerSessionId" | "boardId">) => {
  const s = ag.session;
  if (!s) return true;
  if (d.ownerSessionId) return d.ownerSessionId === s.id;
  return !s.boardId || d.boardId === s.boardId;
};

// 1.3.3 (SPEC §6.2 "inbox"): what is new for this session, carried on every other tool result so a busy session
// that never calls read_messages still hears people. Chat messages are taken (and marked picked up) as read_messages
// takes them, so each arrives once. An answered decision is only pointed at, never marked picked up here: "Picked up"
// means the agent read the answer (get_decision, read_messages, hello), so the pointer repeats until it does; mentions
// since the session's last read_messages repeat until it reads them. Null when there is nothing.
export const INBOX_HINT = "Answer with send_message reply_to; call read_messages for the full context";
// 1.6.3: the one inbox subset. Every tool result's `inbox`, the kumiban://inbox resource and hello's
// unread_messages read this, scoped like read_messages: this session's board (sessionBoards) and its session thread
// (chatInbox). take: chat messages are taken and noted picked up (tool results); without it nothing changes.
export async function sessionInbox(ag: Ag, o: { take: boolean }) {
  const a = ag.agent, db = ag.d.db, sess = ag.session;
  const taken = await chatInbox(ag, ag.d.now().getTime(), o);
  if (o.take) await pickUpChat(who(ag), taken);
  const vis = await sessionBoards(ag);
  // 1.23.3: only what the inbox shows (id, D- number, status, the answer's label) and mayTake needs; every tool result reads it
  const answered = vis.length ? (await db.select({ id: decisions.id, number: decisions.number, status: decisions.status, ownerSessionId: decisions.ownerSessionId, boardId: decisions.boardId, options: decisions.options, answerOption: decisions.answerOption, answerNote: decisions.answerNote }).from(decisions).where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.fromType, "agent"), eq(decisions.fromId, a.id), eq(decisions.status, "resolved"), eq(decisions.answeredByType, "user"),
    isNull(decisions.pickedUpAt), isNull(decisions.archivedAt), inArray(decisions.boardId, vis.map((b) => b.id)), ownedBySession(ag))).limit(20)).filter((d) => mayTake(ag, d)) : [];
  const since = sess ? Math.max(sess.listenedAt?.getTime() ?? 0, sess.startedAt.getTime()) : null;
  const mentions = since === null ? [] : (await inboxNews(ag, since, vis, await boardsFor(ag))).mentions.slice(-5);
  // 1.10.0: people's comments on this session's decisions since its last read_messages, the newest 5
  const comments = since === null || !vis.length ? [] : (await db.select({ decisionId: decisionMessages.decisionId, authorId: decisionMessages.authorId, body: decisionMessages.body, at: decisionMessages.createdAt, ownerSessionId: decisions.ownerSessionId, boardId: decisions.boardId })
    .from(decisionMessages).innerJoin(decisions, eq(decisions.id, decisionMessages.decisionId))
    .where(and(eq(decisionMessages.workspaceId, a.workspaceId), eq(decisions.workspaceId, a.workspaceId), eq(decisions.fromType, "agent"), eq(decisions.fromId, a.id), eq(decisionMessages.authorType, "user"), isNull(decisionMessages.deletedAt),
      isNull(decisions.archivedAt), inArray(decisions.boardId, vis.map((b) => b.id)), ownedBySession(ag), gt(decisionMessages.createdAt, new Date(since))))
    .orderBy(desc(decisionMessages.createdAt)).limit(5)).filter((m) => mayTake(ag, m)).reverse();
  return { messages: taken, answered, mentions, comments, count: taken.length + answered.length + mentions.length + comments.length };
}
// 1.24.2 (SPEC §6.3 "Real-time delivery"): of these agent events (by seq), the ones this session's read_messages shows,
// each with the kind its wake names. sessionInbox decides chat, answers, comments and mentions (push.ts CHECKED_KINDS);
// this decides the rest, so a stream is woken only for what read_messages (or get_decision, for a proposal's outcome)
// will show it. Left out: anything written before the session's last read_messages or its start (a reconnect's replay
// carries events aimed at sessions that have ended since, however old), a decision with no board the agent sees (a
// proposal handed on a resume), a reopen on another board than the session's, a change on a card it is no longer on.
export async function shownEvents(ag: Ag, seqs: number[]): Promise<{ seq: number; kind: string; decision: string | null; card: string | null }[]> {
  const a = ag.agent, db = ag.d.db, sess = ag.session;
  if (!sess || a.paused || !seqs.length) return [];
  const since = new Date(Math.max(sess.listenedAt?.getTime() ?? 0, sess.startedAt.getTime()));
  const rows = await db.select({ seq: agentEvents.seq, type: agentEvents.type, decisionId: agentEvents.decisionId, cardId: agentEvents.cardId }).from(agentEvents)
    .where(and(eq(agentEvents.workspaceId, a.workspaceId), eq(agentEvents.agentId, a.id), inArray(agentEvents.seq, seqs.slice(0, 100)), gte(agentEvents.createdAt, since))).orderBy(agentEvents.seq);
  if (!rows.length) return [];
  const all = new Set((await boardsFor(ag)).map((b) => b.id));
  const vis = sess.boardId && all.has(sess.boardId) ? new Set([sess.boardId]) : all;
  const decIds = [...new Set(rows.map((r) => r.decisionId).filter((v): v is string => !!v))];
  const ds = decIds.length ? await db.select({ id: decisions.id, boardId: decisions.boardId, status: decisions.status }).from(decisions).where(and(eq(decisions.workspaceId, a.workspaceId), inArray(decisions.id, decIds))) : [];
  // inboxNews drops a decision event on a deleted card too
  const allCards = [...new Set(rows.map((r) => r.cardId).filter((v): v is string => !!v))];
  const cardIds = [...new Set(rows.filter((r) => r.type === "card.changed").map((r) => r.cardId).filter((v): v is string => !!v))];
  const ks = allCards.length ? await db.select({ id: cards.id, boardId: cards.boardId, deletedAt: cards.deletedAt }).from(cards).where(and(eq(cards.workspaceId, a.workspaceId), inArray(cards.id, allCards))) : [];
  // card_events reads the cards the agent is on or a session of its holds (pickup.ts cardEvents)
  const on = new Set(cardIds.length ? [
    ...(await db.select({ c: cardAgents.cardId }).from(cardAgents).where(and(eq(cardAgents.workspaceId, a.workspaceId), eq(cardAgents.agentId, a.id), inArray(cardAgents.cardId, cardIds)))).map((x) => x.c),
    ...(await db.select({ c: sessionCards.cardId }).from(sessionCards).where(and(eq(sessionCards.workspaceId, a.workspaceId), eq(sessionCards.agentId, a.id), inArray(sessionCards.cardId, cardIds)))).map((x) => x.c),
  ] : []);
  const out: { seq: number; kind: string; decision: string | null; card: string | null }[] = [];
  for (const r of rows) {
    const dec = ds.find((d) => d.id === r.decisionId), k = ks.find((x) => x.id === r.cardId);
    const shown =
      r.type === "memory_updated" ? true // memory_updated
      : r.type !== "proposal.resolved" && k?.deletedAt ? false
      : r.type === "decision.reopened" ? !!dec?.boardId && vis.has(dec.boardId) // decisions_reopened
      : r.type === "decision.reassigned" || r.type === "decision.withdrawn" || r.type === "decision.handed" ? !!dec?.boardId && all.has(dec.boardId) // decision_updates
      : r.type === "proposal.resolved" ? !!dec && dec.status !== "open" // board_proposals and get_decision
      : r.type === "card.changed" ? !!k && !k.deletedAt && all.has(k.boardId) && on.has(k.id) // card_events
      : false;
    if (shown) out.push({ seq: r.seq, kind: r.type === "proposal.resolved" ? "decision.resolved" : r.type, decision: r.decisionId, card: r.cardId });
  }
  return out;
}

export async function toolInbox(ag: Ag) {
  const db = ag.d.db;
  if (!ag.session || ag.agent.paused) return null;
  const { messages: taken, answered, mentions: news, comments } = await sessionInbox(ag, { take: true });
  const ids = [...new Set([...taken.map((m) => m.userId), ...comments.map((m) => m.authorId).filter((v): v is string => !!v)])];
  const people = ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [];
  const direct_messages = taken.map((m) => ({ id: m.id, from: people.find((p) => p.id === m.userId)?.name ?? "Someone", text: m.body.slice(0, 1000), at: m.createdAt.toISOString(), ...(m.threadSessionId ? { thread: "session" as const } : {}), ...(m.broadcast ? { to: "all_sessions" as const } : {}) }));
  const decs = answered.map((d) => ({ decision_id: d.id, ref: d.number ? `D-${d.number}` : null, status: d.status, answer_label: optionLabel(d) ?? d.answerNote?.slice(0, 200) ?? null }));
  const mentions = news.map((m) => ({ event_id: m.event_id, ...("decision_id" in m ? { decision_id: m.decision_id } : {}), ...("card_id" in m ? { card_id: m.card_id } : {}), board: m.board, from: m.from, text: String(m.text).slice(0, 300), at: m.at }));
  const decision_comments = comments.map((m) => ({ decision_id: m.decisionId, from: people.find((p) => p.id === m.authorId)?.name ?? "Someone", text: m.body.slice(0, 300), at: m.at.toISOString() }));
  if (!direct_messages.length && !decs.length && !mentions.length && !decision_comments.length) return null;
  return { ...(direct_messages.length ? { direct_messages } : {}), ...(decs.length ? { decisions: decs } : {}), ...(mentions.length ? { mentions } : {}), ...(decision_comments.length ? { decision_comments } : {}), hint: INBOX_HINT };
}

const NEWS_WINDOW_MS = 3 * 86_400_000;
// 1.22.5 (SPEC §6.3 "Peek"): what is new, read without taking anything, for a hook or script that runs beside the
// agent (`kumiban inbox --brief`). The same subset a tool result's `inbox` carries (sessionInbox), with take: false: no
// chat is claimed or marked read, no decision is picked up, no handled_by and no receipt. With `repo`, it reads as the
// agent's newest open session that said hello for that repository, so the session's board and session rules apply;
// with `repo` but no open session for it, nothing; without `repo`, as a client without sessions, like the REST read_messages. Names, ids and times
// only: never message text.
export async function peekInbox(ag: Ag, x: { repo?: string | null }) {
  const a = ag.agent, db = ag.d.db, now = ag.d.now();
  if (a.paused) return { count: 0, session: null, paused: true, direct_messages: [], decisions: [], mentions: [], decision_comments: [] };
  const repo = normRepo(x.repo);
  let session: Session | null = null;
  if (repo) {
    const rows = await db.select().from(agentSessions).where(and(eq(agentSessions.agentId, a.id), eq(agentSessions.workspaceId, a.workspaceId), eq(agentSessions.repo, repo), isNull(agentSessions.endedAt)))
      .orderBy(desc(agentSessions.lastSeenAt)).limit(10);
    session = rows.find((r) => isOpen(r, now)) ?? null;
    // no open session for this repository: nothing is new for it yet (its first hello gets what waits); reading
    // agent-wide here would name another board's messages that this session's read_messages never returns
    if (!session) return { count: 0, session: null, direct_messages: [], decisions: [], mentions: [], decision_comments: [] };
  }
  const at: Ag = { ...ag, session };
  const { messages, answered, mentions, comments } = await sessionInbox(at, { take: false });
  const ids = [...new Set([...messages.map((m) => m.userId), ...comments.map((m) => m.authorId).filter((v): v is string => !!v)])];
  const people = ids.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : [];
  const who = (id: string | null) => people.find((p) => p.id === id)?.name ?? "Someone";
  const out = {
    direct_messages: messages.map((m) => ({ id: m.id, from: who(m.userId), at: m.createdAt.toISOString(), ...(m.threadSessionId ? { thread: "session" as const } : {}) })),
    decisions: answered.map((d) => ({ decision_id: d.id, ref: d.number ? `D-${d.number}` : null, status: d.status })),
    mentions: mentions.map((m) => ({ event_id: m.event_id, ...("decision_id" in m ? { decision_id: m.decision_id } : {}), ...("card_id" in m ? { card_id: m.card_id } : {}), board: m.board, from: m.from, at: m.at })),
    decision_comments: comments.map((m) => ({ decision_id: m.decisionId, from: who(m.authorId), at: m.at.toISOString() })),
  };
  const count = out.direct_messages.length + out.decisions.length + out.mentions.length + out.decision_comments.length;
  return { count, session: session?.id ?? null, ...out };
}

export async function readMessages(ag: Ag, x: Record<string, unknown>) {
  const a = ag.agent, db = ag.d.db;
  const sinceRaw = x.since;
  const since = sinceRaw === undefined || sinceRaw === null || sinceRaw === "" ? 0 : typeof sinceRaw === "number" ? sinceRaw : Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : Date.parse(String(sinceRaw)) || 0;
  if (a.paused) return { now: since, paused: true, note: `${a.name} is paused by its owner. Messages wait here and all arrive once it is resumed.`, needs_agent: [], decision_comments: [], waiting_on_people: [], direct_messages: [] };
  if (x.history_before) { need(x.person_id, 400, "history_before needs person_id (from the conversation)."); return chatHistory(ag, String(x.person_id), String(x.history_before)); }
  // "Listening" is the session's listened_at, stamped by the MCP call itself (src/server/sessions.ts), on any replica
  const end = Date.now() + Math.min(Math.max(Number(x.wait) || 0, 0), 50) * 1000;
  {
  const only = x.board_id ? await boardRef(ag, x.board_id) : null;
  for (;;) {
    const now = ag.d.now().getTime();
    // 1.3.3: a session with a board reads that board's decisions only; board_id still picks another
    const vis = only ? [only] : await sessionBoards(ag);
    // 1.10.0: this agent's decisions on the session's own board whose session has
    // ended become this session's (the first session to read them), as hello adoption does
    const home = ag.session?.boardId ? (await boardsFor(ag)).find((b) => b.id === ag.session!.boardId) : undefined;
    if (home) await adoptEndedOwn(who(ag), home, null, { sameRepo: false });
    const mine = vis.length ? await db.select().from(decisions).leftJoin(cards, eq(cards.id, decisions.cardId))
      .where(and(eq(decisions.workspaceId, a.workspaceId), eq(decisions.fromType, "agent"), eq(decisions.fromId, a.id), inArray(decisions.boardId, vis.map((b) => b.id)), isNull(decisions.archivedAt), ownedBySession(ag),
        sql`(${decisions.cardId} is null or (${cards.deletedAt} is null and ${cards.archivedAt} is null))`,
        // withdrawn ones drop out, except a person's withdraw still inside its Undo window: that one still looks open
        sql`(${decisions.status} <> 'withdrawn' or ${openForAgent(ag.d.now())})`)).limit(500) : [];
    const decs = mine.filter((r) => mayTake(ag, r.decisions)).map((r) => (r.decisions.status === "withdrawn" ? { ...r.decisions, status: "open" as const } : r.decisions));
    const msgs = decs.length ? await db.select().from(decisionMessages).where(and(inArray(decisionMessages.decisionId, decs.map((d) => d.id)), eq(decisionMessages.workspaceId, a.workspaceId), isNull(decisionMessages.deletedAt))).orderBy(decisionMessages.createdAt) : [];
    const nm = await names(db, a.workspaceId, msgs.map((m) => ({ type: m.authorType, id: m.authorId })));
    // needs_agent: a person acted last, and it still waits for this session: not one another session picked up
    // (1.6.1, D-31: picking up makes it that session's, so ownedBySession drops it; handled_by still catches answers
    // picked up before 1.6.1), and not one already returned to this session with nothing new since (a cheap no-news check)
    const sid = ag.session?.id ?? null;
    const needs = decs.filter((d) => {
      const last = lastEventBy(d, msgs.filter((m) => m.decisionId === d.id));
      if (last.by !== "user") return false;
      if (sid && d.handledBy?.session_id && d.handledBy.session_id !== sid) return false;
      return !(d.returnedAt && (d.returnedSessionId ?? null) === sid && d.returnedAt.getTime() >= last.at);
    });
    const comments = msgs.filter((m) => m.authorType === "user" && m.createdAt.getTime() > since).map((m) => ({ decision_id: m.decisionId, from: nm.get(`user:${m.authorId}`)?.name ?? "Someone", time_zone: nm.get(`user:${m.authorId}`)?.timeZone ?? null, text: m.body, at: m.createdAt.toISOString() }));
    const taken = await chatInbox(ag, since, { take: true });
    await pickUpChat(who(ag), taken);
    // 1.22.2: with no since (a session's first read), proposal outcomes and decision updates from the last 3 days
    // only, not the agent's whole history; chat, comments and needs_agent still come in full
    const newsSince = since || now - NEWS_WINDOW_MS;
    const proposals = await proposalNews(ag, newsSince);
    // only boards the agent sees now (agentSees): being on a card's agent list doesn't outlive losing the board
    const all = await boardsFor(ag), seen = new Set(all.map((x) => x.id));
    const news = await inboxNews(ag, newsSince, vis, all);
    const waiting = () => decs.filter((d) => d.status === "open" && lastEventBy(d, msgs.filter((m) => m.decisionId === d.id)).by !== "user").map((d) => ({ decision_id: d.id, question: d.title, since: (d.reopenedAt ?? d.createdAt).toISOString() }));
    const fresh = taken.length > 0 || comments.length > 0 || proposals.length > 0 || news.mentions.length > 0 || news.reopened.length > 0 || news.memory.length > 0 || news.updates.length > 0 || needs.length > 0;
    const away = await handedAway(db, a, ag.d.now());
    // 1.2.0 card events: changes by others on this agent's cards after cards_since (default: since, else the last day)
    const cs = x.cards_since !== undefined && x.cards_since !== null && x.cards_since !== "" ? x.cards_since : since || now - 86400e3;
    const csAt = new Date(typeof cs === "number" ? cs : Number.isFinite(Number(cs)) ? Number(cs) : Date.parse(String(cs)) || now - 86400e3);
    const evs = (await cardEvents(db, a, csAt)).filter((e) => !!e.boardId && seen.has(e.boardId));
    if (fresh || away.length > 0 || (x.cards_since !== undefined && evs.length > 0) || Date.now() >= end) {
      const note = await noCardNote(ag);
      // nothing new: the smallest reply (no decision bodies, no lists of what it already has); the first check
      // (no since) still lists what waits on people
      if (!fresh && !away.length && !evs.length) {
        return { now, direct_messages: [], needs_agent: [], decision_comments: [], ...(since ? {} : { waiting_on_people: waiting() }),
          ...(x.cards_since !== undefined ? { card_events: [], cards_cursor: csAt.toISOString() } : {}), ...(note ? { note } : {}) };
      }
      await pickUpDecisions(who(ag), needs);
      if (needs.length) await db.update(decisions).set({ returnedSessionId: sid, returnedAt: ag.d.now() }).where(and(inArray(decisions.id, needs.map((d) => d.id)), eq(decisions.workspaceId, a.workspaceId)));
      const chat = await chatForAgent(ag, taken);
      return {
        ...(note ? { note } : {}),
        now, ...(ag.session?.boardId ? { board: vis.find((b) => b.id === ag.session!.boardId)?.prefix ?? null } : {}),
        direct_messages: chat.direct_messages,
        ...(chat.conversations.length ? { conversations: chat.conversations, reply_with: "send_message {body, reply_to: <message id>}" } : {}),
        needs_agent: await Promise.all(needs.map((d) => decisionOut(ag, d))),
        decision_comments: comments,
        ...(proposals.length ? { board_proposals: proposals } : {}),
        ...(news.mentions.length ? { mentions: news.mentions } : {}),
        ...(news.reopened.length ? { decisions_reopened: news.reopened } : {}),
        ...(news.updates.length ? { decision_updates: news.updates } : {}),
        ...(news.memory.length ? { memory_updated: news.memory, memory_hint: "Memory changed: re-read it with list_memories." } : {}),
        waiting_on_people: waiting(),
        ...(away.length ? { handed_away: away } : {}),
        card_events: await cardEventsOut(ag, evs, seen),
        cards_cursor: (evs[evs.length - 1]?.at ?? csAt).toISOString(),
      };
    }
    await sleepUntilWoken(ag.d, [`a:${a.id}`], Math.min(end - Date.now(), 5000));
  }
  }
}

// card discipline: a session that has made several tool calls and holds no card is reminded, briefly
export const NO_CARD_NOTE = "No card yet: find or create one and call set_working.";
export const NO_CARD_CALLS = 5;
async function noCardNote(ag: Ag) {
  const sess = ag.session;
  if (!sess || (sess.calls ?? 0) < NO_CARD_CALLS) return null;
  const [held] = await ag.d.db.select({ c: sessionCards.cardId }).from(sessionCards).where(and(eq(sessionCards.sessionId, sess.id), eq(sessionCards.workspaceId, ag.agent.workspaceId))).limit(1);
  return held ? null : NO_CARD_NOTE;
}

// open decisions this agent asked on a card or board, for get_card, list_my_cards and hello
export async function openDecisionsOf(ag: Ag, o: { cardIds?: string[]; boardId?: string }) {
  if (o.cardIds && !o.cardIds.length) return [];
  const rows = await ag.d.db.select({ id: decisions.id, title: decisions.title, cardId: decisions.cardId, toId: decisions.toId }).from(decisions)
    .where(and(eq(decisions.workspaceId, ag.agent.workspaceId), openForAgent(ag.d.now()), isNull(decisions.archivedAt), o.cardIds ? inArray(decisions.cardId, o.cardIds) : undefined, o.boardId ? eq(decisions.boardId, o.boardId) : undefined, o.boardId ? eq(decisions.fromId, ag.agent.id) : undefined, o.boardId ? ownedBySession(ag) : undefined, gt(decisions.createdAt, new Date(0))));
  return rows;
}
