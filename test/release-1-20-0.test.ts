// SPDX-License-Identifier: FSL-1.1-MIT
// 1.20.0 (SPEC "Design update (2026-12-17)"): muting a board for yourself. Muted boards send that person nothing in the
// bell, email or Slack DMs except what is addressed to them (a decision waiting on them, an @mention, a reply); other
// people are unaffected; only people who can see a board can mute it or see it in their list. Also the "Not billed"
// plan box and the Crisp panel class on the app side.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { browser, harness, linkToken, setUp } from "./helpers.ts";
import type { H } from "./helpers.ts";
import { and, eq } from "drizzle-orm";
import { boardMutes, notifications } from "../src/server/db/schema.ts";
import { FakeSlack } from "../src/server/notify/slack.ts";
import { deliverPending } from "../src/server/notify/deliver.ts";
import { MUTE_KEEPS } from "../src/server/decisions.ts";

const MIN = 60e3;
const SLACK = { clientId: "cid", clientSecret: "csecret", signingSecret: "ssecret", tokenKey: Buffer.alloc(32, 3) };
type B = ReturnType<typeof browser>;

async function connectSlack(h: H, b: B) {
  const r = await h.app.request("/api/slack/install", { headers: { cookie: b.cookie } });
  const state = new URL(r.headers.get("location")!).searchParams.get("state")!;
  const cb = await h.app.request(`/api/slack/callback?code=good-code&state=${state}`, { headers: { cookie: `${b.cookie}; kumiban_slack_state=${state}` } });
  assert.equal(cb.status, 302);
}
async function world() {
  const fake = new FakeSlack();
  const h = await harness({ slack: SLACK }, undefined, fake);
  const { b: ana, workspaceId: ws, user } = await setUp(h);
  const board = (await ana.post(`/api/workspaces/${ws}/boards`, { name: "Payments v2", prefix: "PAY" })).json.board;
  const full = (await ana.get(`/api/boards/${board.id}`)).json;
  const card = (await ana.post(`/api/lists/${full.lists[0].id}/cards`, { title: "Migrate webhook retries" })).json.card;
  await ana.patch(`/api/cards/${card.id}`, { ownerId: user.id }); // comments on a card Ana owns reach her
  assert.equal((await ana.post(`/api/workspaces/${ws}/invitations`, { email: "marek@example.test", role: "member" })).status, 201);
  const marek = browser(h);
  assert.equal((await marek.post(`/api/invitations/${linkToken(h, "marek@example.test", "invite")}/accept`, { name: "Marek Novak", password: "a long passphrase" })).status, 200);
  await connectSlack(h, ana);
  const p0 = (await ana.get("/api/me/notifications")).json.prefs;
  await ana.put("/api/me/notifications", { ...p0, events: { ...p0.events, comment: { email: true, slack: true }, mention: { email: true, slack: true } } });
  const sweep = async () => { h.clock.advance(11 * MIN); await deliverPending({ db: h.db, env: h.env, mailer: h.mailer, slack: h.slack }, h.clock.now()); };
  return { h, fake, ana, marek, ws, user, board, card, sweep };
}
type W = Awaited<ReturnType<typeof world>>;
// the bell's rows (the bell's list groups comments per card, so count the rows themselves)
const bell = async (w: W) => w.h.db.select({ type: notifications.type, text: notifications.text }).from(notifications).where(and(eq(notifications.workspaceId, w.ws), eq(notifications.userId, w.user.id)));
const mails = (w: W, re: RegExp) => w.h.mailer.sent.filter((m) => m.to === "ana@example.test" && re.test(m.subject));
const dms = (w: W, re: RegExp) => w.fake.dms.filter((x) => re.test(x.msg.text));

test("mute: what is kept is what is addressed to you", () => {
  assert.deepEqual([...MUTE_KEEPS].sort(), ["ask", "mention", "reply", "unpicked"]);
});

test("a muted board sends nothing that isn't addressed to you, in the bell, email and Slack; unmuting brings it back", async () => {
  const w = await world();
  // before: a comment on Ana's card reaches all three channels
  await w.marek.post(`/api/cards/${w.card.id}/comments`, { body: "Retries look good." });
  await w.sweep();
  assert.equal((await bell(w)).filter((n) => n.type === "comment").length, 1);
  assert.equal(mails(w, /comment/i).length, 1);
  assert.equal(dms(w, /comment/i).length, 1);

  assert.deepEqual((await w.ana.put(`/api/boards/${w.board.id}/mute`)).json, { muted: true });
  assert.equal((await w.ana.get(`/api/boards/${w.board.id}`)).json.board.muted, true);
  assert.equal((await w.marek.get(`/api/boards/${w.board.id}`)).json.board.muted, false, "yours only");
  w.h.mailer.sent.length = 0; w.fake.dms.length = 0;

  // not addressed: a comment on her card, a card moved to her as owner, people added → nothing anywhere
  await w.marek.post(`/api/cards/${w.card.id}/comments`, { body: "Second pass done." });
  await w.sweep();
  assert.equal((await bell(w)).filter((n) => n.type === "comment").length, 1, "no new comment in the bell");
  assert.equal(mails(w, /comment/i).length, 0, "no email");
  assert.equal(dms(w, /comment/i).length, 0, "no Slack DM");

  // addressed: an @mention still comes, everywhere
  await w.marek.post(`/api/cards/${w.card.id}/comments`, { body: "@Ana can you check the dead-letter list?" });
  await w.sweep();
  assert.equal((await bell(w)).filter((n) => n.type === "mention").length, 1);
  assert.equal(mails(w, /mention/i).length, 1);
  assert.equal(dms(w, /mention/i).length, 1);

  // Marek's notifications from the same board are unaffected
  await w.ana.post(`/api/cards/${w.card.id}/comments`, { body: "@Marek thanks" });
  assert.ok(((await w.marek.get(`/api/workspaces/${w.ws}/notifications`)).json.notifications as { type: string }[]).some((n) => n.type === "mention"));

  // unmuted: comments come again
  assert.deepEqual((await w.ana.del(`/api/boards/${w.board.id}/mute`)).json, { muted: false });
  await w.marek.post(`/api/cards/${w.card.id}/comments`, { body: "Third pass done." });
  await w.sweep();
  assert.equal((await bell(w)).filter((n) => n.type === "comment").length, 2);
  assert.equal(mails(w, /comment/i).length, 1);
  await w.h.close();
});

test("a decision waiting on you still comes from a muted board", async () => {
  const w = await world();
  await w.ana.put(`/api/boards/${w.board.id}/mute`);
  const a = await w.marek.post(`/api/workspaces/${w.ws}/agents`, { name: "Claude Code · Marek", client: "claude_code" });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  await w.marek.put(`/api/cards/${w.card.id}/agents/${a.json.agent.id}`);
  const r = await w.h.app.request("/mcp", { method: "POST", headers: { authorization: `Bearer ${a.json.token}`, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ask_person", arguments: { card_id: w.card.ref, question: "Which retry strategy?", to: "Ana", options: [{ label: "Exponential" }, { label: "Fixed" }], wait_seconds: 0 } } }) });
  const res = (await r.json()).result;
  assert.ok(!res.isError, String(res.content?.[0]?.text));
  assert.equal((await bell(w)).filter((n) => n.type === "ask").length, 1, "the question reaches her");
  await w.h.close();
});

test("mute API: only people who can see the board; the list shows only boards you can still see", async () => {
  const w = await world();
  const priv = (await w.ana.post(`/api/workspaces/${w.ws}/boards`, { name: "Hiring", prefix: "HIR", visibility: "private" })).json.board;
  assert.ok((await w.marek.put(`/api/boards/${priv.id}/mute`)).status >= 400, "a board you can't see can't be muted");
  assert.ok((await w.marek.del(`/api/boards/${priv.id}/mute`)).status >= 400);
  assert.deepEqual((await w.marek.get(`/api/workspaces/${w.ws}/muted-boards`)).json.boards, []);
  // a stale mute row on a board Marek can't see stays out of his list
  const marekId = ((await w.marek.get("/api/me")).json.user as { id: string }).id;
  await w.h.db.insert(boardMutes).values({ boardId: priv.id, userId: marekId });
  await w.marek.put(`/api/boards/${w.board.id}/mute`);
  assert.deepEqual(((await w.marek.get(`/api/workspaces/${w.ws}/muted-boards`)).json.boards as { id: string }[]).map((b) => b.id), [w.board.id]);
  // someone outside the workspace
  const out = browser(w.h);
  assert.ok((await out.put(`/api/boards/${w.board.id}/mute`)).status >= 400);
  assert.ok((await out.get(`/api/workspaces/${w.ws}/muted-boards`)).status >= 400);
  await w.h.close();
});

/* ---------- web (source checks; no browser in tests) ---------- */
const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "..", f), "utf8");

test("billing: a never-billed workspace shows plan Not billed with why and when it stops, never a price", () => {
  const b = src("src/web/ui/billing.tsx");
  const nb = b.slice(b.indexOf("if (b.exempt) return ("), b.indexOf("const planBox"));
  assert.match(nb, /<b style=\{\{ fontSize: 16 \}\}>Not billed<\/b><span className="chip c-ok">No charge<\/span>/);
  assert.match(nb, /is never billed: its owner/);
  assert.match(nb, /This lasts while the owner’s verified email is at/);
  assert.ok(!nb.includes("money(") && !nb.includes("Upgrade"), "no price, nothing to upgrade");
  assert.match(b, /Due today, before tax/);
  assert.match(b, /<th>Amount, incl\. tax<\/th>/);
});

test("Crisp on a board background: the board gets hasbg and Crisp lists get the panel, not the 1.17.3 grey", () => {
  assert.match(src("src/web/ui/board.tsx"), /\$\{bg \|\| photo \? " hasbg" : ""\}/);
  const css = src("src/web/ui/board.css");
  assert.match(css, /:root\.th-crisp \.isboard\.hasbg \.colm:not\(\.addl\)\{background:color-mix\(in srgb,var\(--panel\) 94%,transparent\);box-shadow:0 0 0 1px var\(--line\)/);
  assert.ok(!/th-crisp \.isboard:is\(\.bgdark,\.bglight\) \.colm:not\(\.addl\)\{background:var\(--sunk\)/.test(css));
});
