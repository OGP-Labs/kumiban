// SPDX-License-Identifier: FSL-1.1-MIT
// 1.23.0: the design update 2026-12-21 (SPEC §11n): the "since" date rule, one conversation opening straight in, the
// session chat header and empty states, session titles on the Agents page and in To, the idle-session line on a card
// with Release and Undo, text links in --acc-text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { sinceTime } from "../src/shared/dates.ts";
import { idleSince } from "../src/shared/session-status.ts";
import { soloChat } from "../src/web/ui/lib/chat-back.ts";
import { browser, harness, setUp } from "./helpers.ts";
import { activityEvents, agentSessions, sessionCards } from "../src/server/db/schema.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("since: the clock today, the date on an earlier day this year, the year too in an earlier year", () => {
  const now = "2026-12-21T18:00:00Z";
  assert.equal(sinceTime("2026-12-21T14:05:00Z", now, "UTC"), "2:05 PM");
  assert.equal(sinceTime("2026-12-18T14:05:00Z", now, "UTC"), "Dec 18, 2:05 PM");
  assert.equal(sinceTime("2025-12-18T14:05:00Z", now, "UTC"), "Dec 18, 2025, 2:05 PM");
  // the day is the viewer's: 23:30 UTC on the 20th is already the 21st in Tokyo
  assert.equal(sinceTime("2026-12-20T23:30:00Z", "2026-12-21T05:00:00Z", "Asia/Tokyo"), "8:30 AM");
});

test("idle since: the session's last work or read call, else when it was last seen", () => {
  assert.equal(idleSince({ lastSeenAt: "2026-12-21T10:30:00Z", workedAt: "2026-12-21T10:20:00Z", listenedAt: "2026-12-21T10:24:00Z" }), Date.parse("2026-12-21T10:24:00Z"));
  assert.equal(idleSince({ lastSeenAt: "2026-12-21T10:30:00Z" }), Date.parse("2026-12-21T10:30:00Z"));
});

test("one conversation (one agent, no session chat) opens straight in; otherwise the list", () => {
  assert.equal(soloChat([{ id: "a1", threads: [] }]), "a1");
  assert.equal(soloChat([{ id: "a1" }]), "a1");
  assert.equal(soloChat([{ id: "a1", threads: [{}] }]), null, "an agent with a session chat shows the list (one group)");
  assert.equal(soloChat([{ id: "a1" }, { id: "a2" }]), null);
  assert.equal(soloChat([]), null);
  assert.equal(soloChat(null), null, "still loading: no guess");
});

test("chat panel: the Session chats label, the header and empty states say which chat it is", () => {
  const src = read("src/web/ui/chat.tsx");
  assert.match(src, /<div className="sthlbl" aria-hidden="true">Session chats<\/div>/);
  assert.match(src, /<span className="chip c-n">Session chat<\/span><button type="button" className="ctxlink schmain" onClick=\{onMain\}>Main chat<\/button>/);
  assert.match(src, /<span className="schtitle ell" title=\{sessTitle\}>\{sessTitle\}<\/span>/);
  assert.match(src, /<b>Only this session sees this chat\.<\/b> It’s for this piece of work; for anything \{a\.name\} as a whole should know, use the <button type="button" className="ctxlink" onClick=\{onMain\}>main chat<\/button>\./);
  assert.match(src, /<b>The main chat with \{a\.name\}\.<\/b> Each message goes to one open session; its replies, proposals and hand-offs come back here\./);
  assert.match(src, /placeholder=\{sess \? "Message this session only" : `Message \$\{a\.name\}`\}/);
  assert.match(src, /solo=\{!chat\.sessionId && openId === solo\}/, "the solo main chat has no back button");
  assert.equal((src.match(/\{!solo && <button type="button" className="mback"/g) ?? []).length, 2, "no back button while loading or loaded");
  assert.match(src, /label: sessionTitle\(t\) \?\? toLabel\(t, targets\)/, "the To picker leads with the title");
  assert.doesNotMatch(src, /toall|bcline|bcquote/, "All sessions on <board> waits for SPEC §6.3a approval");
  const css = read("src/web/ui/chat.css");
  for (const r of [".sthlbl{margin:var(--s-2xs) 0 0 48px;font-size:var(--fs-2xs);font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--mut)}", ".schmain{margin-left:auto;flex:none;font-size:var(--fs-xs)}", ".schtitle{display:block;font-size:var(--fs-sm);font-weight:600;color:var(--ink);margin-top:2px}", ".chwhich{max-width:320px}"]) assert.ok(css.includes(r), r);
});

test("Agents page: the session row's card cell is its title, with Working on or No card under it", () => {
  const src = read("src/web/ui/agents.tsx");
  assert.match(src, /<span className="agssc sttl"><b className="t2 ell" title=\{ti\}>\{ti\}<\/b><span className="ell">\{working\}<\/span><\/span>/);
  assert.match(read("src/web/ui/agents.css"), /\.agss \.sttl\{min-width:0\}/);
});

test("tokens and links: text links use --acc-text; Waiting since uses the date rule", () => {
  assert.match(read("src/web/ui/styles/base.css"), /(^|\})a\{color:var\(--acc-text\)/m);
  assert.match(read("src/web/ui/decisions.tsx"), /title=\{`Waiting since \$\{sinceTime\(waitedFrom\(r\)\)\}`\}/);
});

test("card held by an idle session: the line says idle with since, Chat, and Release with Undo", () => {
  const src = read("src/web/ui/agents.tsx");
  assert.match(src, /if \(h && h\.status === "idle"\)/);
  assert.match(src, /<b>\{h\.name\}<\/b> is idle on this\{t !== null \? ` · since \$\{sinceTime\(t, now\)\}` : ""\}/);
  assert.match(src, /undoToast\(toast, `Released \$\{ref\} from \$\{h\.name\}\.`, r\.undo/);
});

test("Release on a card can be undone while the session is open and nobody took the card", async () => {
  const h = await harness();
  try {
    const { b: owner, workspaceId: ws } = await setUp(h);
    const boardId = (await owner.post(`/api/workspaces/${ws}/boards`, { name: "Payments", prefix: "PAY" })).json.board.id as string;
    const full = (await owner.get(`/api/boards/${boardId}`)).json;
    const k = (await owner.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Refund flow" })).json.card as { id: string };
    const a = (await owner.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" })).json.agent as { id: string };
    const [s] = await h.db.insert(agentSessions).values({ workspaceId: ws, agentId: a.id, mcpSessionId: "test", boardId, lastSeenAt: new Date() }).returning();
    await h.db.insert(sessionCards).values({ cardId: k.id, sessionId: s!.id, agentId: a.id, workspaceId: ws, note: "tests" });
    const held = () => h.db.select().from(sessionCards).where(eq(sessionCards.cardId, k.id));
    const r = await owner.del(`/api/cards/${k.id}/hold`);
    assert.equal(r.status, 200);
    assert.equal((await held()).length, 0);
    assert.equal((await owner.post(`/api/removals/${r.json.undo.id}/undo`)).status, 200);
    const [back] = await held();
    assert.equal(back?.sessionId, s!.id);
    assert.equal(back?.note, "tests");
    assert.equal((await h.db.select().from(activityEvents).where(and(eq(activityEvents.cardId, k.id), eq(activityEvents.type, "hold_restored")))).length, 1);
    assert.equal((await owner.get(`/api/cards/${k.id}/agents`)).json.holder?.sessionId, s!.id);
    // the session ended meanwhile: nothing to put back
    const r2 = await owner.del(`/api/cards/${k.id}/hold`);
    await h.db.update(agentSessions).set({ endedAt: new Date() }).where(eq(agentSessions.id, s!.id));
    assert.equal((await owner.post(`/api/removals/${r2.json.undo.id}/undo`)).status, 409);
    assert.equal((await held()).length, 0);
    // someone else's undo is not theirs to run
    const other = browser(h);
    assert.notEqual((await other.post(`/api/removals/${r2.json.undo.id}/undo`)).status, 200);
  } finally { await h.close(); }
});
