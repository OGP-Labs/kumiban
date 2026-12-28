// SPDX-License-Identifier: FSL-1.1-MIT
// 1.25.3: what a push says (SPEC §6.4 "Push", "What a push contains"): title = where, line 1 = what and who with the
// card id, line 2 = which item; 60 and 160 characters; minimal content. The sender is a fake: no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { harness, setUp } from "./helpers.ts";
import { mcp } from "./release-1-12-0-notify-world.ts";
import { notifications, workspaces } from "../src/server/db/schema.ts";
import { pushFrom } from "../src/server/env.ts";
import { FakePush, pushPayload } from "../src/server/notify/push.ts";
import { BODY_MAX, TITLE_MAX, pushFormat, pushTitle, summaryLine } from "../src/server/notify/push-format.ts";
import type { PushFacts } from "../src/server/notify/push-format.ts";
import { deliverPending, sendReminders } from "../src/server/notify/deliver.ts";

const MIN = 60e3, HOUR = 60 * MIN;
const n = (s: string) => [...s].length;
const W = { workspace: "Northwind", board: "Payments v2", minimal: false } as const;
const f = (x: Omit<PushFacts, "workspace" | "minimal"> & Partial<PushFacts>) => pushFormat({ ...W, ...x });

/* ---------- one case per row of the table ---------- */
const ROWS: [string, Omit<PushFacts, "workspace" | "minimal"> & Partial<PushFacts>, string][] = [
  ["ask", { kind: "ask", who: "Claude Code · Ana", card: "PAY-142", item: "Retry policy?" }, "Claude Code · Ana asks you · PAY-142\nRetry policy?"],
  ["answer", { kind: "answer", who: "Ana Ruiz", card: "PAY-142", item: "Retry policy?", option: "Exponential, cap 8" }, "Ana Ruiz answered · PAY-142\nRetry policy? → Exponential, cap 8"],
  ["mention", { kind: "mention", who: "Ana Ruiz", card: "PAY-142", item: "@Ben can you check the logs?" }, "Ana Ruiz mentioned you · PAY-142\n@Ben can you check the logs?"],
  ["reply", { kind: "reply", who: "Ana Ruiz", card: "PAY-142", item: "Done, see above." }, "Ana Ruiz replied · PAY-142\nDone, see above."],
  ["comment", { kind: "comment", who: "Ana Ruiz", card: "PAY-142", item: "Migrate webhook retries" }, "Ana Ruiz commented · PAY-142\nMigrate webhook retries"],
  ["chat", { kind: "chat", board: null, who: "Claude Code · Ana", item: "The build is green." }, "Claude Code · Ana replied in chat\nThe build is green."],
  ["assign", { kind: "assign", who: "Ana Ruiz", card: "PAY-142", item: "Migrate webhook retries" }, "Ana Ruiz assigned you · PAY-142\nMigrate webhook retries"],
  ["moved", { kind: "moved", card: "PAY-142", list: "Review", item: "Migrate webhook retries" }, "PAY-142 moved to Review\nMigrate webhook retries"],
  ["due", { kind: "due", card: "PAY-142", when: "tomorrow", item: "Migrate webhook retries" }, "PAY-142 is due tomorrow\nMigrate webhook retries"],
  ["overdue", { kind: "overdue", card: "PAY-142", item: "Migrate webhook retries" }, "PAY-142 is overdue\nMigrate webhook retries"],
  ["limit", { kind: "limit", board: null, who: "Claude Code · Ana" }, "Claude Code · Ana stopped: spending limit\nRaise the limit to let it continue"],
  ["unpicked (decision)", { kind: "unpicked", who: "Claude Code · Ana", card: "PAY-142", item: "Retry policy?" }, "Claude Code · Ana hasn't picked this up · PAY-142\nRetry policy?"],
  ["unpicked (chat)", { kind: "unpicked", board: null, who: "Claude Code · Ana" }, "Claude Code · Ana hasn't picked this up\nYour chat message"],
  ["reminder (one)", { kind: "reminder", count: 1, when: "3 h", item: "Retry policy?" }, "Waiting on you 3 h\nRetry policy?"],
  ["reminder (several)", { kind: "reminder", board: null, count: 3, when: "5 h", item: "Retry policy?" }, "3 decisions waiting on you\nRetry policy?"],
  ["summary", { kind: "summary", board: null, count: 6, item: summaryLine(["ask", "comment", "answer", "ask", "comment", "comment"]) }, "6 things waited for you\n2 decisions, 1 answer, 3 comments"],
  ["test", { kind: "test", board: null }, "Test push\nPush works on this device."],
];
for (const [name, facts, body] of ROWS) {
  test(`row: ${name}`, () => {
    const p = f(facts);
    assert.equal(p.body, body);
    assert.equal(p.title, facts.board === null ? "Northwind" : "Northwind · Payments v2");
  });
}

test("title: with and without a board; over 60 characters the board is cut first, then left out", () => {
  assert.equal(pushTitle("Northwind", "Payments v2"), "Northwind · Payments v2");
  assert.equal(pushTitle("Northwind"), "Northwind");
  assert.equal(pushTitle("Northwind", ""), "Northwind");
  const long = pushTitle("Northwind", "A board with a very long name that goes on and on and on forever");
  assert.ok(n(long) <= TITLE_MAX && n(long) >= TITLE_MAX - 1, long); // a cut at a space drops the space
  assert.ok(long.startsWith("Northwind · A board") && long.endsWith("…"), long);
  const ws = "W".repeat(56);
  assert.equal(pushTitle(ws, "Payments v2"), ws, "fewer than 4 board characters would fit: the board is left out");
  assert.equal(n(pushTitle("W".repeat(80), "Payments v2")), TITLE_MAX, "a long workspace alone is cut");
});

test("body: at most 160 characters, line 2 cut with an ellipsis, line 1 and its card id whole", () => {
  const p = f({ kind: "ask", who: "Claude Code · Ana", card: "PAY-142", item: "Why ".repeat(80) });
  assert.equal(n(p.body), BODY_MAX);
  const [l1, l2] = p.body.split("\n");
  assert.equal(l1, "Claude Code · Ana asks you · PAY-142");
  assert.ok(l2!.endsWith("…"));
  // the excerpt of a mention, reply or chat reply stays at 120 characters
  const m = f({ kind: "mention", who: "Ana", card: "PAY-1", item: "x ".repeat(200) });
  assert.equal(n(m.body.split("\n")[1]!), 120);
  // the answer keeps its option when the question is cut
  const a = f({ kind: "answer", who: "Ana", card: "PAY-1", item: "Why ".repeat(80), option: "Fixed 5 min" });
  assert.ok(n(a.body) <= BODY_MAX && a.body.endsWith(" → Fixed 5 min"), a.body);
});

test("card id never split: a very long name is cut, the card id stays whole", () => {
  const who = "An agent with a name far too long to fit on one line of a push notification";
  for (const kind of ["ask", "answer", "mention", "reply", "comment", "assign", "unpicked"] as const) {
    const p = f({ kind, who, card: "PAYMENTS-14230", item: "Q ".repeat(100) });
    const l1 = p.body.split("\n")[0]!;
    assert.ok(l1.endsWith(" · PAYMENTS-14230"), l1);
    assert.ok(n(p.body) <= BODY_MAX);
  }
  const mv = f({ kind: "moved", card: "PAYMENTS-14230", list: "L".repeat(90), item: "t" });
  assert.ok(mv.body.startsWith("PAYMENTS-14230 moved to L"), mv.body);
});

test("minimal: the workspace as the title, line 1 without names of things, no line 2", () => {
  const m = (x: Omit<PushFacts, "workspace" | "minimal"> & Partial<PushFacts>) => pushFormat({ ...W, ...x, minimal: true });
  assert.deepEqual(m({ kind: "ask", who: "Claude Code", card: "KB-147", item: "Secret codename?" }), { title: "Northwind", body: "Claude Code asks you · KB-147" });
  assert.equal(m({ kind: "moved", card: "KB-147", list: "Secret list", item: "Secret card" }).body, "KB-147 moved");
  assert.equal(m({ kind: "answer", who: "Ana", card: "KB-147", item: "Secret?", option: "Yes" }).body, "Ana answered · KB-147");
  assert.equal(m({ kind: "summary", count: 2, item: "2 decisions" }).body, "2 things waited for you");
  assert.equal(m({ kind: "reminder", count: 1, when: "2 h", item: "Secret?" }).body, "Waiting on you 2 h");
  for (const kind of ["ask", "answer", "mention", "reply", "comment", "chat", "assign", "moved", "due", "overdue", "limit", "unpicked", "reminder", "summary"] as const) {
    const p = m({ kind, who: "Ana", card: "KB-1", list: "Secret list", item: "Secret item", option: "Secret option", count: 2 });
    assert.ok(!p.body.includes("\n") && !p.body.includes("Secret") && p.title === "Northwind", `${kind}: ${p.body}`);
  }
});

test("payload: the two lines survive the payload's own limits", () => {
  const p = JSON.parse(pushPayload({ title: "Northwind · Payments v2", body: "Ana asks you · PAY-1\nRetry policy?", url: "https://x.test", tag: "t" })) as { body: string };
  assert.equal(p.body, "Ana asks you · PAY-1\nRetry policy?");
  assert.equal(n((JSON.parse(pushPayload({ title: "t", body: `a\n${"b".repeat(300)}`, url: "u", tag: "t" })) as { body: string }).body), BODY_MAX);
});

/* ---------- the engine sends the formatted payload ---------- */
const VAPID = { VAPID_PUBLIC_KEY: Buffer.alloc(65, 4).toString("base64url"), VAPID_PRIVATE_KEY: Buffer.alloc(32, 5).toString("base64url"), VAPID_SUBJECT: "mailto:ops@example.test" };
const keys = { p256dh: Buffer.alloc(65, 1).toString("base64url"), auth: Buffer.alloc(16, 2).toString("base64url") };
async function world() {
  const fake = new FakePush();
  const h = await harness({ push: pushFrom(VAPID)! }, undefined, undefined, undefined, undefined, undefined, undefined, fake);
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const r = await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments v2", prefix: "PAY" });
  const full = (await ana.get(`/api/boards/${r.json.board.id}`)).json;
  const k = await ana.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Migrate webhook retries" });
  const a = await ana.post(`/api/workspaces/${ws}/agents`, { name: "Claude Code · Ana", client: "claude_code" });
  await ana.put(`/api/cards/${k.json.card.id}/agents/${a.json.agent.id}`);
  const m = mcp(h, a.json.token);
  await m.rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test" } });
  await m.call("hello", { repo: "northwind/payments", branch: "main", board_id: "PAY" });
  await ana.post("/api/me/push/subscriptions", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys, label: "Chrome on macOS" });
  const deps = { db: h.db, env: h.env, mailer: h.mailer, push: fake };
  const ask = (question: string) => m.call("ask_person", { card_id: k.json.card.ref, question, options: [{ label: "Exponential, cap 8", recommended: true }, { label: "Fixed 5 min" }], wait_seconds: 0 });
  return { h, ana, ws, user, cardId: k.json.card.id as string, ref: k.json.card.ref as string, fake, deps, ask, sweep: () => deliverPending(deps, h.clock.now()) };
}

test("engine: a question pushes title, line 1 and the question", async () => {
  const w = await world();
  await w.ask("Retry policy?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 1);
  const p = w.fake.sent[0]!.payload;
  assert.equal(p.title, "Northwind · Payments v2");
  assert.equal(p.body, `Claude Code · Ana asks you · ${w.ref}\nRetry policy?`);
  await w.h.db.update(workspaces).set({ minimalEmail: true }).where(eq(workspaces.id, w.ws));
  await w.ask("Secret codename?");
  await w.sweep();
  assert.deepEqual({ title: w.fake.sent[1]!.payload.title, body: w.fake.sent[1]!.payload.body }, { title: "Northwind", body: `Claude Code · Ana asks you · ${w.ref}` });
  await w.h.close();
});

test("engine: moved takes the list from the bell row, due and overdue from theirs", async () => {
  const w = await world();
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { events: { ...p.events, moved: { email: false, slack: false, push: true } }, activeFrom: p.activeFrom, activeTo: p.activeTo, weekdaysOnly: p.weekdaysOnly });
  const row = (type: "card_moved" | "due", text: string) => ({ workspaceId: w.ws, userId: w.user.id, type, actorType: "system" as const, actorId: null, cardId: w.cardId, text });
  await w.h.db.insert(notifications).values(row("card_moved", `Kumiban moved ${w.ref} to Ready to ship`));
  await w.sweep();
  await w.h.db.insert(notifications).values(row("due", `${w.ref} is overdue: Migrate webhook retries`));
  await w.sweep();
  await w.h.db.insert(notifications).values(row("due", `${w.ref} is due today: Migrate webhook retries`));
  await w.sweep();
  assert.deepEqual(w.fake.sent.map((s) => s.payload.body), [`${w.ref} moved to Ready to ship\nMigrate webhook retries`, `${w.ref} is overdue\nMigrate webhook retries`, `${w.ref} is due today\nMigrate webhook retries`]);
  await w.h.close();
});

test("engine: the summary after active hours and the reminder use the format", async () => {
  const w = await world();
  const p = (await w.ana.get("/api/me/notifications")).json.prefs;
  await w.ana.put("/api/me/notifications", { events: p.events, activeFrom: 13, activeTo: 18, weekdaysOnly: false }); // now 12:00 UTC
  await w.ask("First?");
  await w.ask("Second?");
  await w.sweep();
  assert.equal(w.fake.sent.length, 0);
  w.h.clock.advance(HOUR);
  await w.sweep();
  assert.deepEqual({ title: w.fake.sent[0]!.payload.title, body: w.fake.sent[0]!.payload.body }, { title: "Northwind", body: "2 things waited for you\n2 decisions" });
  w.h.clock.advance(HOUR + MIN);
  await sendReminders(w.deps, w.h.clock.now());
  const r = w.fake.sent[1]!.payload;
  assert.equal(r.title, "Northwind");
  assert.match(r.body, /^2 decisions waiting on you\n(First|Second)\?$/);
  await w.h.close();
});

test("engine: the test push names the person's workspace", async () => {
  const w = await world();
  assert.equal((await w.ana.post("/api/me/push/test", {})).status, 200);
  const t = w.fake.sent.at(-1)!.payload;
  assert.deepEqual({ title: t.title, body: t.body }, { title: "Northwind", body: "Test push\nPush works on this device." });
  await w.h.close();
});
